use std::collections::HashSet;
use std::fs;
use std::path::{Path, PathBuf};
use std::time::{Duration, Instant};

use tauri::{AppHandle, Manager as _};

use super::key::is_light_dir;
use super::Reviews;
use crate::db::reviews_repo::{self, Review};
use crate::db::{now_ms, Db};
use crate::error::AppResult;
use crate::git::review as git;
use crate::state::AppState;

/// A review is deleted a day after it was last seen.
pub const TTL_MS: i64 = 24 * 60 * 60 * 1000;
const EVERY: Duration = Duration::from_secs(60 * 60);
const CANCEL_WAIT: Duration = Duration::from_secs(5);

pub struct Sweep<'a> {
    pub db: &'a Db,
    pub reviews: &'a Reviews,
    /// Claude Code's config folder, where every conversation leaves a session file.
    pub claude_dir: Option<PathBuf>,
    /// An answer is streaming, maybe inside a review's checkout.
    pub answering: bool,
}

/// Sweeps at launch, then hourly.
pub fn start(app: &AppHandle) {
    let app = app.clone();
    let spawned = std::thread::Builder::new()
        .name("review-cleanup".into())
        .spawn(move || loop {
            let state = app.state::<AppState>();
            let sweep = Sweep {
                db: &state.db,
                reviews: &state.reviews,
                claude_dir: claude_dir(),
                answering: state.explainer.running(),
            };
            if let Err(error) = sweep.run(now_ms()) {
                log::warn!("review cleanup failed: {error}");
            }
            std::thread::sleep(EVERY);
        });
    if let Err(error) = spawned {
        log::error!("could not start the review cleanup: {error}");
    }
}

pub fn claude_dir() -> Option<PathBuf> {
    std::env::var_os("CLAUDE_CONFIG_DIR")
        .map(PathBuf::from)
        .or_else(|| dirs::home_dir().map(|home| home.join(".claude")))
}

impl Sweep<'_> {
    pub fn run(&self, now: i64) -> AppResult<()> {
        if !self.answering {
            let due = self
                .db
                .with_conn(|conn| reviews_repo::due(conn, now - TTL_MS))?;
            for review in due.iter().filter(|review| !self.reviews.is_preparing(review.id)) {
                if let Err(error) = self.remove(review, false) {
                    log::warn!("could not delete the review of {}: {error}", review.key);
                }
            }
        }
        if !self.reviews.any_preparing() {
            self.remove_leftovers()?;
        }
        Ok(())
    }

    /// Settings → "Delete all reviews": edits in checkouts go too.
    pub fn remove_all(&self) -> AppResult<()> {
        self.reviews.cancel_all();
        let started = Instant::now();
        while self.reviews.any_preparing() && started.elapsed() < CANCEL_WAIT {
            std::thread::sleep(Duration::from_millis(50));
        }
        for review in self.db.with_conn(reviews_repo::recent)? {
            self.remove(&review, true)?;
        }
        self.remove_leftovers()
    }

    /// Deletes the checkout, its refs, its row, its conversations and their session files.
    /// A checkout with edits is held instead, unless `discard_edits`; returns whether it went.
    pub fn remove(&self, review: &Review, discard_edits: bool) -> AppResult<bool> {
        let checkout = Path::new(&review.checkout_dir);
        let edited = checkout.join(".git").exists() && git::is_dirty(checkout).unwrap_or(false);
        if edited && !discard_edits {
            self.db
                .with_conn(|conn| reviews_repo::set_held(conn, review.id, true))?;
            return Ok(false);
        }
        let source = review
            .source_dir
            .as_deref()
            .map(Path::new)
            .filter(|dir| dir.is_dir());
        {
            let lock = source.map(|dir| self.reviews.repo_lock(dir));
            let _guard = lock.as_ref().map(|lock| lock.lock());
            git::remove_worktree(checkout, source)?;
            if let Some(source) = source {
                if let Err(error) = git::drop_refs(source, review.key.number) {
                    log::warn!("could not drop the refs of {}: {error}", review.key);
                }
            }
        }
        let conversations = self
            .db
            .with_tx(|tx| reviews_repo::delete(tx, review.id))?;
        self.reviews.forget_job(review.id);
        if let Some(claude_dir) = &self.claude_dir {
            for conversation in &conversations {
                delete_session(claude_dir, conversation);
            }
        }
        Ok(true)
    }

    /// Checkouts without a review and light copies no review reads from.
    fn remove_leftovers(&self) -> AppResult<()> {
        let reviews = self.db.with_conn(reviews_repo::recent)?;
        let checkouts: HashSet<PathBuf> = reviews
            .iter()
            .map(|review| PathBuf::from(&review.checkout_dir))
            .collect();
        let sources: HashSet<PathBuf> = reviews
            .iter()
            .filter_map(|review| review.source_dir.as_deref())
            .filter_map(|dir| Path::new(dir).canonicalize().ok())
            .collect();
        for repo_dir in children(self.reviews.root())
            .iter()
            .flat_map(|host| children(host))
            .flat_map(|owner| children(&owner))
        {
            for entry in children(&repo_dir) {
                let used = if is_light_dir(&entry) {
                    entry
                        .canonicalize()
                        .is_ok_and(|dir| sources.contains(&dir))
                } else {
                    checkouts.contains(&entry)
                };
                if used {
                    continue;
                }
                if is_light_dir(&entry) {
                    fs::remove_dir_all(&entry)?;
                } else {
                    git::remove_worktree(&entry, None)?;
                }
            }
            for dir in repo_dir.ancestors().take(3) {
                if fs::remove_dir(dir).is_err() {
                    break;
                }
            }
        }
        Ok(())
    }
}

fn children(dir: &Path) -> Vec<PathBuf> {
    fs::read_dir(dir)
        .map(|entries| {
            entries
                .flatten()
                .filter(|entry| entry.file_type().is_ok_and(|kind| kind.is_dir()))
                .map(|entry| entry.path())
                .collect()
        })
        .unwrap_or_default()
}

/// Claude Code keeps `projects/<project>/<session>.jsonl`, plus a folder for some sessions.
fn delete_session(claude_dir: &Path, conversation: &str) {
    if uuid::Uuid::parse_str(conversation).is_err() {
        return;
    }
    for project in children(&claude_dir.join("projects")) {
        let file = fs::remove_file(project.join(format!("{conversation}.jsonl"))).is_ok();
        let folder = fs::remove_dir_all(project.join(conversation)).is_ok();
        if file || folder {
            let _ = fs::remove_dir(&project);
        }
    }
}
