pub mod cancel;
pub mod cleanup;
#[cfg(test)]
mod cleanup_tests;
pub mod github;
pub mod key;
pub mod locate;
pub mod prepare;

use std::collections::HashMap;
use std::path::{Path, PathBuf};
use std::sync::{Arc, Mutex};

use serde::Serialize;

use crate::db::reviews_repo::Review;
use cancel::Cancel;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum Stage {
    /// Nothing running and the checkout isn't ready: the next open prepares it.
    Idle,
    Locating,
    Downloading,
    Fetching,
    Reading,
    CheckingOut,
    Ready,
    NeedsSource,
    Failed,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Progress {
    pub review_id: i64,
    pub stage: Stage,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub message: Option<String>,
    #[serde(skip_serializing_if = "Option::is_none")]
    pub code: Option<String>,
    /// Bytes GitHub reports for the repository, offered with the light-copy choice.
    #[serde(skip_serializing_if = "Option::is_none")]
    pub size: Option<u64>,
}

impl Progress {
    pub fn at(review_id: i64, stage: Stage) -> Self {
        Self {
            review_id,
            stage,
            message: None,
            code: None,
            size: None,
        }
    }
}

/// A review as the window sees it: the stored row plus where its preparation stands.
#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Snapshot {
    #[serde(flatten)]
    pub review: Review,
    pub progress: Progress,
    /// GitHub couldn't be reached, so the pull request is as of `checkedAt`.
    pub offline: bool,
}

struct Job {
    progress: Progress,
    /// `None` once the job stopped short of ready; the next open starts it again.
    cancel: Option<Cancel>,
}

/// Where checkouts live, which preparations run, and one lock per repository so a fetch, an
/// update and a cleanup never touch the same clone at once.
pub struct Reviews {
    root: PathBuf,
    jobs: Mutex<HashMap<i64, Job>>,
    repo_locks: Mutex<HashMap<PathBuf, Arc<Mutex<()>>>>,
}

impl Reviews {
    pub fn new(root: PathBuf) -> Self {
        Self {
            root,
            jobs: Mutex::default(),
            repo_locks: Mutex::default(),
        }
    }

    pub fn root(&self) -> &Path {
        &self.root
    }

    pub fn snapshot(&self, review: Review, offline: bool) -> Snapshot {
        let progress = self.progress(review.id).unwrap_or_else(|| {
            Progress::at(
                review.id,
                if is_ready(&review) {
                    Stage::Ready
                } else {
                    Stage::Idle
                },
            )
        });
        Snapshot {
            review,
            progress,
            offline,
        }
    }

    fn progress(&self, id: i64) -> Option<Progress> {
        let jobs = self.jobs.lock().ok()?;
        jobs.get(&id).map(|job| job.progress.clone())
    }

    pub fn is_preparing(&self, id: i64) -> bool {
        self.jobs
            .lock()
            .is_ok_and(|jobs| jobs.get(&id).is_some_and(|job| job.cancel.is_some()))
    }

    pub fn any_preparing(&self) -> bool {
        self.jobs
            .lock()
            .is_ok_and(|jobs| jobs.values().any(|job| job.cancel.is_some()))
    }

    /// Claims the review for one preparation; `None` while another one runs.
    pub fn begin(&self, id: i64) -> Option<Cancel> {
        let mut jobs = self.jobs.lock().ok()?;
        if jobs.get(&id).is_some_and(|job| job.cancel.is_some()) {
            return None;
        }
        let cancel = Cancel::default();
        jobs.insert(
            id,
            Job {
                progress: Progress::at(id, Stage::Locating),
                cancel: Some(cancel.clone()),
            },
        );
        Some(cancel)
    }

    /// Records where the preparation stands; a ready review needs no job anymore.
    pub fn report(&self, progress: &Progress) {
        let Ok(mut jobs) = self.jobs.lock() else {
            return;
        };
        match progress.stage {
            Stage::Ready => {
                jobs.remove(&progress.review_id);
            }
            Stage::Failed | Stage::NeedsSource | Stage::Idle => {
                jobs.insert(
                    progress.review_id,
                    Job {
                        progress: progress.clone(),
                        cancel: None,
                    },
                );
            }
            _ => {
                if let Some(job) = jobs.get_mut(&progress.review_id) {
                    job.progress = progress.clone();
                }
            }
        }
    }

    pub fn cancel(&self, id: i64) {
        if let Ok(jobs) = self.jobs.lock() {
            if let Some(cancel) = jobs.get(&id).and_then(|job| job.cancel.as_ref()) {
                cancel.cancel();
            }
        }
    }

    pub fn cancel_all(&self) {
        if let Ok(jobs) = self.jobs.lock() {
            for cancel in jobs.values().filter_map(|job| job.cancel.as_ref()) {
                cancel.cancel();
            }
        }
    }

    pub fn forget_job(&self, id: i64) {
        if let Ok(mut jobs) = self.jobs.lock() {
            jobs.remove(&id);
        }
    }

    pub fn repo_lock(&self, git_dir: &Path) -> Arc<Mutex<()>> {
        let mut locks = self
            .repo_locks
            .lock()
            .unwrap_or_else(std::sync::PoisonError::into_inner);
        locks.entry(git_dir.to_path_buf()).or_default().clone()
    }
}

/// The checkout exists and its repository is still there to read the diff from.
pub fn is_ready(review: &Review) -> bool {
    review.head_oid.is_some()
        && review.merge_base.is_some()
        && Path::new(&review.checkout_dir).join(".git").exists()
        && review
            .source_dir
            .as_deref()
            .is_some_and(|dir| Path::new(dir).is_dir())
}
