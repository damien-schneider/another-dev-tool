use std::fmt;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::{AppError, AppResult};

const LIGHT_COPY_DIR: &str = ".repo";

/// One pull request on one GitHub host; GitHub Enterprise hosts work the same way.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
pub struct PrKey {
    pub host: String,
    pub owner: String,
    pub repo: String,
    pub number: u32,
}

impl PrKey {
    /// The key names folders and `gh` arguments, so anything outside GitHub's charset is refused.
    pub fn validated(self) -> AppResult<Self> {
        let valid = is_host(&self.host)
            && is_name(&self.owner)
            && is_name(&self.repo)
            && self.number > 0;
        if valid {
            Ok(self)
        } else {
            Err(AppError::InvalidInput(format!(
                "{self} is not a pull request link"
            )))
        }
    }

    pub fn same_repo(&self, host: &str, owner: &str, repo: &str) -> bool {
        self.host.eq_ignore_ascii_case(host)
            && self.owner.eq_ignore_ascii_case(owner)
            && self.repo.eq_ignore_ascii_case(repo)
    }

    /// `HOST/OWNER/REPO`, the form `gh --repo` takes.
    pub fn gh_repo(&self) -> String {
        format!("{}/{}/{}", self.host, self.owner, self.repo)
    }

    pub fn https_url(&self) -> String {
        format!("https://{}/{}/{}.git", self.host, self.owner, self.repo)
    }

    pub fn repo_dir(&self, root: &Path) -> PathBuf {
        root.join(self.host.to_ascii_lowercase())
            .join(self.owner.to_ascii_lowercase())
            .join(self.repo.to_ascii_lowercase())
    }

    pub fn checkout_dir(&self, root: &Path) -> PathBuf {
        self.repo_dir(root).join(format!("pr-{}", self.number))
    }

    pub fn light_dir(&self, root: &Path) -> PathBuf {
        self.repo_dir(root).join(LIGHT_COPY_DIR)
    }
}

impl fmt::Display for PrKey {
    fn fmt(&self, f: &mut fmt::Formatter<'_>) -> fmt::Result {
        write!(f, "{}/{}#{}", self.owner, self.repo, self.number)
    }
}

pub fn is_light_dir(dir: &Path) -> bool {
    dir.file_name().is_some_and(|name| name == LIGHT_COPY_DIR)
}

fn is_name(name: &str) -> bool {
    !name.is_empty()
        && name.len() <= 100
        && name != "."
        && name != ".."
        && !name.starts_with('-')
        && name
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '_' | '.'))
}

fn is_host(host: &str) -> bool {
    !host.is_empty()
        && host.len() <= 253
        && !host.starts_with(['-', '.'])
        && !host.contains("..")
        && host
            .chars()
            .all(|c| c.is_ascii_alphanumeric() || matches!(c, '-' | '.'))
}

#[cfg(test)]
mod tests {
    use super::*;

    fn key(host: &str, owner: &str, repo: &str, number: u32) -> PrKey {
        PrKey {
            host: host.into(),
            owner: owner.into(),
            repo: repo.into(),
            number,
        }
    }

    #[test]
    fn a_key_that_could_escape_the_reviews_folder_is_refused() {
        for bad in [
            key("github.com", "..", "react", 1),
            key("github.com", "facebook", "re/act", 1),
            key("../etc", "facebook", "react", 1),
            key("github.com", "-x", "react", 1),
            key("github.com", "facebook", "react", 0),
        ] {
            assert_eq!(bad.validated().unwrap_err().code(), "invalid_input");
        }
    }

    #[test]
    fn the_checkout_folder_is_the_same_whatever_the_case_of_the_link() {
        let root = Path::new("/reviews");

        let upper = key("GitHub.com", "Facebook", "React", 7).checkout_dir(root);
        let lower = key("github.com", "facebook", "react", 7).checkout_dir(root);

        assert_eq!(upper, lower);
        assert_eq!(lower, Path::new("/reviews/github.com/facebook/react/pr-7"));
    }
}
