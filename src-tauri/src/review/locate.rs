use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};

use super::github::Gh;
use super::key::PrKey;
use crate::git::review::common_dir;

const MAX_DEPTH: usize = 4;
const SKIPPED: [&str; 2] = ["node_modules", "target"];

/// Where a review's commits are fetched into, and from which remote or URL.
#[derive(Debug, Clone, PartialEq, Eq)]
pub struct Source {
    pub git_dir: PathBuf,
    pub remote: String,
}

#[derive(Debug, Clone, PartialEq, Eq)]
struct RemoteRepo {
    host: String,
    owner: String,
    repo: String,
}

struct Clone {
    git_dir: PathBuf,
    remotes: Vec<(String, String)>,
}

/// A clone of the pull request's repository under the library roots; failing that, a clone of a
/// fork of it, fetched from the base repository's URL.
pub fn find(roots: &[PathBuf], key: &PrKey, gh: Option<&Gh>) -> Option<Source> {
    let clones = clones_under(roots);
    let direct = clones.iter().find_map(|clone| {
        matching_remote(&clone.remotes, key).map(|remote| Source {
            git_dir: clone.git_dir.clone(),
            remote,
        })
    });
    direct.or_else(|| {
        let gh = gh?;
        clones.iter().find_map(|clone| {
            clone.remotes.iter().find_map(|(_, url)| {
                let fork = parse_remote_url(url)?;
                let candidate = fork.host.eq_ignore_ascii_case(&key.host)
                    && fork.repo.eq_ignore_ascii_case(&key.repo)
                    && !fork.owner.eq_ignore_ascii_case(&key.owner);
                let parent = candidate
                    .then(|| gh.fork_parent(&fork.host, &fork.owner, &fork.repo))
                    .flatten()?;
                parent
                    .eq_ignore_ascii_case(&format!("{}/{}", key.owner, key.repo))
                    .then(|| Source {
                        git_dir: clone.git_dir.clone(),
                        remote: url_like(url, key),
                    })
            })
        })
    })
}

/// A folder the user pointed at: fetched through its matching remote, else by URL.
pub fn source_in(dir: &Path, key: &PrKey) -> Option<Source> {
    let git_dir = usable_git_dir(dir)?;
    let remotes = remotes(&git_dir);
    let remote = matching_remote(&remotes, key).unwrap_or_else(|| {
        remotes
            .first()
            .map_or_else(|| key.https_url(), |(_, url)| url_like(url, key))
    });
    Some(Source { git_dir, remote })
}

/// Shallow clones are skipped: their history stops short of most merge bases.
pub fn usable_git_dir(dir: &Path) -> Option<PathBuf> {
    common_dir(dir).filter(|git_dir| !git_dir.join("shallow").exists())
}

fn clones_under(roots: &[PathBuf]) -> Vec<Clone> {
    let mut folders = Vec::new();
    for root in roots {
        walk(root, 0, &mut folders);
    }
    let mut seen = HashSet::new();
    folders
        .into_iter()
        .filter_map(|folder| usable_git_dir(&folder))
        .filter(|git_dir| seen.insert(git_dir.clone()))
        .map(|git_dir| Clone {
            remotes: remotes(&git_dir),
            git_dir,
        })
        .collect()
}

fn walk(dir: &Path, depth: usize, found: &mut Vec<PathBuf>) {
    if dir.join(".git").exists() {
        found.push(dir.to_path_buf());
    }
    if depth == MAX_DEPTH {
        return;
    }
    let Ok(entries) = fs::read_dir(dir) else {
        return;
    };
    let mut children: Vec<PathBuf> = entries
        .flatten()
        .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
        .filter(|entry| {
            let name = entry.file_name();
            let name = name.to_string_lossy();
            !name.starts_with('.') && !SKIPPED.contains(&name.as_ref())
        })
        .map(|entry| entry.path())
        .collect();
    children.sort();
    for child in children {
        walk(&child, depth + 1, found);
    }
}

/// `(name, url)` of each remote in the repository's own config.
fn remotes(git_dir: &Path) -> Vec<(String, String)> {
    let Ok(config) = fs::read_to_string(git_dir.join("config")) else {
        return Vec::new();
    };
    let mut remotes = Vec::new();
    let mut section: Option<String> = None;
    for line in config.lines().map(str::trim) {
        if line.starts_with('[') {
            section = line
                .strip_prefix("[remote \"")
                .and_then(|rest| rest.strip_suffix("\"]"))
                .map(str::to_string);
        } else if let (Some(name), Some((field, value))) = (&section, line.split_once('=')) {
            if field.trim().eq_ignore_ascii_case("url") {
                remotes.push((name.clone(), value.trim().to_string()));
            }
        }
    }
    remotes
}

fn matching_remote(remotes: &[(String, String)], key: &PrKey) -> Option<String> {
    remotes.iter().find_map(|(name, url)| {
        let remote = parse_remote_url(url)?;
        key.same_repo(&remote.host, &remote.owner, &remote.repo)
            .then(|| name.clone())
    })
}

/// `https://host/o/r(.git)`, `ssh://git@host:22/o/r.git`, `git@host:o/r.git` and the like.
fn parse_remote_url(url: &str) -> Option<RemoteRepo> {
    let (authority, path) = match url.split_once("://") {
        Some((_, rest)) => rest.split_once('/')?,
        None => url.split_once(':')?,
    };
    let host = authority.rsplit('@').next()?.split(':').next()?;
    let mut segments = path
        .trim_end_matches('/')
        .trim_end_matches(".git")
        .rsplit('/')
        .filter(|segment| !segment.is_empty());
    let repo = segments.next()?;
    let owner = segments.next()?;
    (!host.is_empty()).then(|| RemoteRepo {
        host: host.to_ascii_lowercase(),
        owner: owner.to_string(),
        repo: repo.to_string(),
    })
}

/// The base repository's URL in the same form as a fork's remote, so the same credentials apply.
fn url_like(fork_url: &str, key: &PrKey) -> String {
    let path = format!("{}/{}.git", key.owner, key.repo);
    match fork_url.split_once("://") {
        Some(("ssh", rest)) => match rest.split_once('/') {
            Some((authority, _)) => format!("ssh://{authority}/{path}"),
            None => key.https_url(),
        },
        Some(_) => key.https_url(),
        None => match fork_url.split_once(':') {
            Some((login, _)) => format!("{login}:{path}"),
            None => key.https_url(),
        },
    }
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::git::test_repo::git_ok;

    fn key() -> PrKey {
        PrKey {
            host: "github.com".into(),
            owner: "facebook".into(),
            repo: "react".into(),
            number: 1,
        }
    }

    fn clone_with_remote(parent: &Path, name: &str, url: &str) -> PathBuf {
        let dir = parent.join(name);
        fs::create_dir_all(&dir).unwrap();
        git_ok(&dir, &["init", "-q"]);
        git_ok(&dir, &["remote", "add", "origin", url]);
        dir
    }

    #[test]
    fn a_clone_is_found_by_any_remote_url_shape() {
        for url in [
            "https://github.com/facebook/react.git",
            "https://github.com/Facebook/React",
            "https://someone@github.com/facebook/react/",
            "git@github.com:facebook/react.git",
            "ssh://git@github.com:22/facebook/react.git",
        ] {
            let root = tempfile::tempdir().unwrap();
            clone_with_remote(root.path(), "react", url);

            let found = find(&[root.path().to_path_buf()], &key(), None);

            assert_eq!(found.map(|source| source.remote), Some("origin".into()), "{url}");
        }
    }

    #[test]
    fn a_linked_worktree_resolves_to_its_repository() {
        let root = tempfile::tempdir().unwrap();
        let main = clone_with_remote(&root.path().join("hidden"), "react", "https://example.com/x/y");
        git_ok(&main, &["commit", "-q", "--allow-empty", "-m", "one"]);
        let linked = root.path().join("react-feature");
        git_ok(&main, &["worktree", "add", "-q", linked.to_str().unwrap()]);

        let source = source_in(&linked, &key()).unwrap();

        assert_eq!(source.git_dir, main.join(".git").canonicalize().unwrap());
        assert_eq!(source.remote, "https://github.com/facebook/react.git");
    }

    #[test]
    fn a_shallow_clone_is_not_used() {
        let root = tempfile::tempdir().unwrap();
        let shallow = clone_with_remote(root.path(), "react", "git@github.com:facebook/react.git");
        fs::write(shallow.join(".git/shallow"), "").unwrap();

        assert_eq!(find(&[root.path().to_path_buf()], &key(), None), None);
    }

    #[test]
    fn a_fork_is_fetched_from_the_base_in_the_same_url_form() {
        assert_eq!(
            url_like("git@github.com:me/react.git", &key()),
            "git@github.com:facebook/react.git"
        );
        assert_eq!(
            url_like("https://github.com/me/react", &key()),
            "https://github.com/facebook/react.git"
        );
    }
}
