use std::path::{Path, PathBuf};
use std::process::Command;

use serde::de::DeserializeOwned;
use serde::{Deserialize, Serialize};

use super::cancel::Cancel;
use super::key::PrKey;
use crate::agent::cli;
use crate::error::AppError;

const GH: &str = "gh";
const PULL_FIELDS: &str = "number,title,body,author,state,isDraft,baseRefName,baseRefOid,headRefName,headRefOid,url,updatedAt";
const INBOX_FIELDS: &str = "number,title,repository,author,updatedAt,isDraft,url";
const INBOX_LIMIT: &str = "30";

/// What GitHub said about the pull request the last time it was asked.
#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase", default)]
pub struct Pull {
    pub number: u32,
    pub title: String,
    pub body: String,
    pub author: Author,
    pub state: String,
    pub is_draft: bool,
    pub base_ref_name: String,
    pub base_ref_oid: String,
    pub head_ref_name: String,
    pub head_ref_oid: String,
    pub url: String,
    pub updated_at: String,
}

#[derive(Debug, Clone, Default, PartialEq, Serialize, Deserialize)]
#[serde(default)]
pub struct Author {
    pub login: String,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct InboxPull {
    pub key: PrKey,
    pub title: String,
    pub author: String,
    pub updated_at: String,
    pub is_draft: bool,
}

#[derive(Debug, Default)]
pub struct Inbox {
    pub waiting: Vec<InboxPull>,
    pub mine: Vec<InboxPull>,
}

#[derive(Debug, Clone, PartialEq, Eq)]
pub enum GhError {
    Missing,
    SignedOut,
    NotFound,
    Offline,
    Failed(String),
}

impl From<GhError> for AppError {
    fn from(error: GhError) -> Self {
        match error {
            GhError::Missing => Self::GhMissing,
            GhError::SignedOut => Self::GhSignedOut,
            GhError::NotFound => Self::NotFound(
                "GitHub couldn't find that pull request, or your account can't see it.".into(),
            ),
            GhError::Offline => {
                Self::internal("GitHub can't be reached. Check your connection and try again.")
            }
            GhError::Failed(message) => Self::Internal(message),
        }
    }
}

/// Reads stderr the way a person would: what went wrong, and so what to do about it.
pub fn classify(stderr: &str) -> GhError {
    let lower = stderr.to_ascii_lowercase();
    let any = |needles: &[&str]| needles.iter().any(|needle| lower.contains(needle));
    if any(&["gh auth login", "not logged in", "authentication required", "http 401", "bad credentials"]) {
        GhError::SignedOut
    } else if any(&["could not resolve to a", "http 404", "no pull requests found"]) {
        GhError::NotFound
    } else if any(&[
        "error connecting to",
        "no such host",
        "could not resolve host",
        "network is unreachable",
        "connection refused",
        "i/o timeout",
        "tls handshake timeout",
    ]) {
        GhError::Offline
    } else {
        let message = stderr.trim();
        GhError::Failed(if message.is_empty() {
            "The GitHub CLI failed without saying why.".into()
        } else {
            message.to_string()
        })
    }
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct Found {
    number: u32,
    title: String,
    repository: FoundRepository,
    author: Author,
    updated_at: String,
    is_draft: bool,
    url: String,
}

#[derive(Deserialize)]
#[serde(rename_all = "camelCase")]
struct FoundRepository {
    name_with_owner: String,
}

#[derive(Deserialize)]
struct Checked {
    #[serde(flatten)]
    pull: Pull,
    #[serde(default)]
    commits: Vec<CommitOid>,
}

#[derive(Deserialize)]
struct CommitOid {
    oid: String,
}

pub struct Gh {
    binary: PathBuf,
}

impl Gh {
    pub fn find() -> Result<Self, GhError> {
        cli::resolve(GH)
            .map(|binary| Self { binary })
            .ok_or(GhError::Missing)
    }

    pub fn binary(&self) -> &Path {
        &self.binary
    }

    fn command(&self) -> Command {
        let mut command = Command::new(&self.binary);
        command
            .env("PATH", cli::child_path(&self.binary))
            .env("GH_PROMPT_DISABLED", "1")
            .env("GH_NO_UPDATE_NOTIFIER", "1")
            .env("NO_COLOR", "1")
            // Overrides NO_COLOR in gh: inherited from a terminal, it colours the JSON we parse.
            .env_remove("CLICOLOR_FORCE")
            .env("GIT_TERMINAL_PROMPT", "0");
        command
    }

    fn run(&self, args: &[&str], cancel: &Cancel) -> Result<Vec<u8>, GhError> {
        let output = cancel
            .output(self.command().args(args))
            .map_err(|error| GhError::Failed(error.to_string()))?;
        if output.status.success() {
            Ok(output.stdout)
        } else {
            Err(classify(&String::from_utf8_lossy(&output.stderr)))
        }
    }

    fn json<T: DeserializeOwned>(&self, args: &[&str]) -> Result<T, GhError> {
        let stdout = self.run(args, &Cancel::default())?;
        serde_json::from_slice(&stdout)
            .map_err(|error| GhError::Failed(format!("gh answered in an unexpected shape: {error}")))
    }

    pub fn pull(&self, key: &PrKey) -> Result<Pull, GhError> {
        self.view(key, PULL_FIELDS).map(|checked| checked.pull)
    }

    /// The pull request with its commit ids, oldest first, to tell new commits from a force-push.
    pub fn pull_with_commits(&self, key: &PrKey) -> Result<(Pull, Vec<String>), GhError> {
        let checked = self.view(key, &format!("{PULL_FIELDS},commits"))?;
        let commits = checked.commits.into_iter().map(|commit| commit.oid).collect();
        Ok((checked.pull, commits))
    }

    fn view(&self, key: &PrKey, fields: &str) -> Result<Checked, GhError> {
        self.json(&[
            "pr",
            "view",
            &key.number.to_string(),
            &format!("--repo={}", key.gh_repo()),
            &format!("--json={fields}"),
        ])
    }

    /// Both searches run at once; each is a round trip to GitHub.
    pub fn inbox(&self) -> Result<Inbox, GhError> {
        let (waiting, mine) = std::thread::scope(|scope| {
            let waiting = scope.spawn(|| self.search("--review-requested=@me"));
            let mine = self.search("--author=@me");
            (waiting.join(), mine)
        });
        let waiting = waiting.unwrap_or(Err(GhError::Failed("the inbox search stopped".into())))?;
        Ok(Inbox {
            waiting,
            mine: mine?,
        })
    }

    fn search(&self, who: &str) -> Result<Vec<InboxPull>, GhError> {
        let found: Vec<Found> = self.json(&[
            "search",
            "prs",
            who,
            "--state=open",
            &format!("--json={INBOX_FIELDS}"),
            &format!("--limit={INBOX_LIMIT}"),
        ])?;
        Ok(found.into_iter().filter_map(inbox_pull).collect())
    }

    /// `owner/repo` this repository was forked from, if it is a fork.
    pub fn fork_parent(&self, host: &str, owner: &str, repo: &str) -> Option<String> {
        let stdout = self
            .run(
                &[
                    "api",
                    &format!("--hostname={host}"),
                    &format!("repos/{owner}/{repo}"),
                    "--jq=.parent.full_name // empty",
                ],
                &Cancel::default(),
            )
            .ok()?;
        let parent = String::from_utf8_lossy(&stdout).trim().to_string();
        (!parent.is_empty()).then_some(parent)
    }

    /// Bytes GitHub reports for the whole repository; a light copy needs less.
    pub fn repo_size(&self, key: &PrKey) -> Option<u64> {
        let stdout = self
            .run(
                &[
                    "api",
                    &format!("--hostname={}", key.host),
                    &format!("repos/{}/{}", key.owner, key.repo),
                    "--jq=.size",
                ],
                &Cancel::default(),
            )
            .ok()?;
        let kilobytes: u64 = String::from_utf8_lossy(&stdout).trim().parse().ok()?;
        Some(kilobytes * 1024)
    }

    /// A bare clone without file contents: history and trees now, blobs when something reads them.
    pub fn light_copy(&self, key: &PrKey, dir: &Path, cancel: &Cancel) -> Result<(), GhError> {
        let target = dir.to_string_lossy();
        self.run(
            &[
                "repo",
                "clone",
                &key.gh_repo(),
                &target,
                "--",
                "--filter=blob:none",
                "--bare",
                "--quiet",
            ],
            cancel,
        )
        .map(|_| ())
    }
}

fn inbox_pull(found: Found) -> Option<InboxPull> {
    let host = found.url.strip_prefix("https://")?.split('/').next()?.to_string();
    let (owner, repo) = found.repository.name_with_owner.split_once('/')?;
    Some(InboxPull {
        key: PrKey {
            host,
            owner: owner.to_string(),
            repo: repo.to_string(),
            number: found.number,
        },
        title: found.title,
        author: found.author.login,
        updated_at: found.updated_at,
        is_draft: found.is_draft,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn gh_errors_name_what_to_do() {
        let signed_out = "To get started with GitHub CLI, please run:  gh auth login\n";
        let missing_pull =
            "GraphQL: Could not resolve to a PullRequest with the number of 99999. (repository.pullRequest)";
        let offline = "error connecting to api.github.com\ncheck your internet connection";

        assert_eq!(AppError::from(classify(signed_out)).code(), "gh_signed_out");
        assert_eq!(AppError::from(classify(missing_pull)).code(), "not_found");
        assert!(AppError::from(classify(offline))
            .to_string()
            .contains("Check your connection"));
        assert_eq!(AppError::from(GhError::Missing).code(), "gh_missing");
    }

    #[test]
    fn gh_never_inherits_forced_colours() {
        let gh = Gh {
            binary: PathBuf::from("gh"),
        };
        let command = gh.command();

        let forced: Vec<_> = command
            .get_envs()
            .filter(|(name, _)| *name == "CLICOLOR_FORCE")
            .collect();

        assert_eq!(forced, [(std::ffi::OsStr::new("CLICOLOR_FORCE"), None)]);
    }

    #[test]
    fn a_search_hit_becomes_a_key_on_its_own_host() {
        let found: Vec<Found> = serde_json::from_str(
            r#"[{"number":7,"title":"Fix cart","repository":{"name":"shop","nameWithOwner":"acme/shop"},
                "author":{"login":"ana"},"updatedAt":"2025-01-01T00:00:00Z","isDraft":false,
                "url":"https://git.acme.dev/acme/shop/pull/7"}]"#,
        )
        .unwrap();

        let pulls: Vec<_> = found.into_iter().filter_map(inbox_pull).collect();

        assert_eq!(pulls[0].key.gh_repo(), "git.acme.dev/acme/shop");
        assert_eq!(pulls[0].key.number, 7);
    }
}
