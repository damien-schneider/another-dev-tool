use std::fs;
use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, Manager as _, State};

use crate::db::reviews_repo::{self, Review, Source, Thread};
use crate::db::{now_ms, Db};
use crate::error::{AppError, AppResult};
use crate::events;
use crate::explain::pull::PullContext;
use crate::git::changes::{self, ChangedFile, Commit, FileSide};
use crate::review::cleanup::{self, Sweep};
use crate::review::github::{Gh, GhError, InboxPull, Pull};
use crate::review::key::PrKey;
use crate::review::prepare::{self, Choice, Context};
use crate::review::{is_ready, Progress, Reviews, Snapshot};
use crate::state::AppState;

const MAX_FILES_PER_READ: usize = 100;

#[derive(Debug, Clone, Copy, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum GithubStatus {
    Ok,
    Missing,
    SignedOut,
    Offline,
    Failed,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Inbox {
    waiting: Vec<InboxPull>,
    mine: Vec<InboxPull>,
    recent: Vec<Review>,
    github: GithubStatus,
}

#[derive(Debug, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Range {
    All,
    SinceSeen,
    Commit { sha: String },
}

#[derive(Debug, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct FileRef {
    path: String,
    old_path: Option<String>,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileTexts {
    path: String,
    old: FileSide,
    new: FileSide,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Check {
    pull: Pull,
    head_changed: bool,
    /// `None` with a changed head: the old head is gone, so the branch was force-pushed.
    new_commits: Option<usize>,
    base_changed: bool,
    offline: bool,
}

#[derive(Debug, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Storage {
    bytes: u64,
    reviews: Vec<Review>,
    sources: Vec<Source>,
}

#[tauri::command(async)]
pub fn review_inbox(state: State<'_, AppState>) -> AppResult<Inbox> {
    let recent = state.db.with_conn(reviews_repo::recent)?;
    let (waiting, mine, github) = match Gh::find().and_then(|gh| gh.inbox()) {
        Ok(inbox) => (inbox.waiting, inbox.mine, GithubStatus::Ok),
        Err(error) => (Vec::new(), Vec::new(), github_status(&error)),
    };
    Ok(Inbox {
        waiting,
        mine,
        recent,
        github,
    })
}

fn github_status(error: &GhError) -> GithubStatus {
    match error {
        GhError::Missing => GithubStatus::Missing,
        GhError::SignedOut => GithubStatus::SignedOut,
        GhError::Offline => GithubStatus::Offline,
        GhError::NotFound | GhError::Failed(_) => GithubStatus::Failed,
    }
}

/// Asks GitHub first; offline, a review opened before shows its last known state.
#[tauri::command(async)]
pub fn review_open(app: AppHandle, state: State<'_, AppState>, key: PrKey) -> AppResult<Snapshot> {
    let key = key.validated()?;
    let checkout = key.checkout_dir(state.reviews.root());
    let now = now_ms();
    let existing = state.db.with_conn(|conn| reviews_repo::by_key(conn, &key))?;
    let offline = match Gh::find().and_then(|gh| gh.pull(&key)) {
        Ok(pull) => {
            state.db.with_tx(|tx| {
                let id = reviews_repo::upsert(tx, &key, &checkout.to_string_lossy(), now)?;
                reviews_repo::set_pull(tx, id, &pull, now)
            })?;
            false
        }
        Err(GhError::Offline)
            if existing
                .as_ref()
                .is_some_and(|review| !review.pull.head_ref_oid.is_empty()) =>
        {
            true
        }
        Err(error) => return Err(error.into()),
    };
    let review = state
        .db
        .with_conn(|conn| {
            let review = reviews_repo::by_key(conn, &key)?;
            if let Some(review) = &review {
                reviews_repo::touch(conn, review.id, now)?;
            }
            Ok(review)
        })?
        .ok_or_else(|| AppError::NotFound(key.to_string()))?;
    if !is_ready(&review) {
        start(&app, &state.reviews, review.id, None);
    }
    Ok(state.reviews.snapshot(review, offline))
}

fn start(app: &AppHandle, reviews: &Reviews, id: i64, choice: Option<Choice>) {
    let Some(cancel) = reviews.begin(id) else {
        return;
    };
    let app = app.clone();
    std::thread::spawn(move || {
        let state = app.state::<AppState>();
        let emit = |progress: &Progress| events::emit_review_progress(&app, progress);
        let context = Context {
            db: &state.db,
            reviews: &state.reviews,
            emit: &emit,
        };
        prepare::run(&context, id, choice, &cancel);
    });
}

#[tauri::command]
pub fn review_choose_source(
    app: AppHandle,
    state: State<'_, AppState>,
    review_id: i64,
    source: Choice,
) -> AppResult<Snapshot> {
    let review = review(&state.db, review_id)?;
    start(&app, &state.reviews, review_id, Some(source));
    Ok(state.reviews.snapshot(review, false))
}

#[tauri::command]
pub fn review_cancel(state: State<'_, AppState>, review_id: i64) {
    state.reviews.cancel(review_id);
}

#[tauri::command]
pub fn review_get(state: State<'_, AppState>, review_id: i64) -> AppResult<Snapshot> {
    let review = review(&state.db, review_id)?;
    Ok(state.reviews.snapshot(review, false))
}

#[tauri::command(async)]
pub fn review_changes(
    state: State<'_, AppState>,
    review_id: i64,
    range: Range,
) -> AppResult<Vec<ChangedFile>> {
    let review = review(&state.db, review_id)?;
    let ready = Ready::of(&review)?;
    let (from, to) = ready.bounds(&review, range)?;
    let mut files = changes::changed_files(&ready.source, &from, &to)?;
    if to != ready.head {
        let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
        let heads = changes::blobs(&ready.source, &ready.head, &paths)?;
        for file in &mut files {
            file.head_blob = heads.get(&file.path).cloned();
        }
    }
    let viewed = state
        .db
        .with_conn(|conn| reviews_repo::viewed(conn, review_id))?;
    for file in &mut files {
        let blob = file.head_blob.as_deref().unwrap_or_default();
        file.viewed = viewed.get(&file.path).map(String::as_str) == Some(blob);
    }
    Ok(files)
}

#[tauri::command(async)]
pub fn review_files(
    state: State<'_, AppState>,
    review_id: i64,
    range: Range,
    files: Vec<FileRef>,
) -> AppResult<Vec<FileTexts>> {
    if files.len() > MAX_FILES_PER_READ {
        return Err(AppError::InvalidInput(format!(
            "read at most {MAX_FILES_PER_READ} files at once"
        )));
    }
    let review = review(&state.db, review_id)?;
    let ready = Ready::of(&review)?;
    let (from, to) = ready.bounds(&review, range)?;
    let old_paths: Vec<&str> = files
        .iter()
        .map(|file| file.old_path.as_deref().unwrap_or(&file.path))
        .collect();
    let new_paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
    let old = changes::read_sides(&ready.source, &from, &old_paths)?;
    let new = changes::read_sides(&ready.source, &to, &new_paths)?;
    Ok(files
        .into_iter()
        .zip(old.into_iter().zip(new))
        .map(|(file, (old, new))| FileTexts {
            path: file.path,
            old,
            new,
        })
        .collect())
}

#[tauri::command(async)]
pub fn review_commits(state: State<'_, AppState>, review_id: i64) -> AppResult<Vec<Commit>> {
    let review = review(&state.db, review_id)?;
    let ready = Ready::of(&review)?;
    changes::commits(&ready.source, &ready.merge_base, &ready.head)
}

#[tauri::command]
pub fn review_set_viewed(
    state: State<'_, AppState>,
    review_id: i64,
    path: String,
    blob: Option<String>,
) -> AppResult<()> {
    state.db.with_conn(|conn| {
        reviews_repo::set_viewed(conn, review_id, &path, blob.as_deref())
    })
}

#[tauri::command]
pub fn review_threads(state: State<'_, AppState>, review_id: i64) -> AppResult<Vec<Thread>> {
    let review = review(&state.db, review_id)?;
    state
        .db
        .with_conn(|conn| reviews_repo::threads(conn, &review.checkout_dir))
}

/// Stores what GitHub says now without moving the checkout; the window offers the update.
#[tauri::command(async)]
pub fn review_check(state: State<'_, AppState>, review_id: i64) -> AppResult<Check> {
    let review = review(&state.db, review_id)?;
    let (pull, commits) = match Gh::find().and_then(|gh| gh.pull_with_commits(&review.key)) {
        Ok(found) => found,
        Err(GhError::Offline) => {
            return Ok(Check {
                pull: review.pull,
                head_changed: false,
                new_commits: None,
                base_changed: false,
                offline: true,
            })
        }
        Err(error) => return Err(error.into()),
    };
    state
        .db
        .with_conn(|conn| reviews_repo::set_pull(conn, review_id, &pull, now_ms()))?;
    let head_changed = review
        .head_oid
        .as_deref()
        .is_some_and(|head| head != pull.head_ref_oid);
    let new_commits = review
        .head_oid
        .as_deref()
        .filter(|_| head_changed)
        .and_then(|head| commits.iter().position(|commit| commit == head))
        .map(|at| commits.len() - at - 1);
    let base_changed = review
        .base_ref
        .as_deref()
        .is_some_and(|base| base != pull.base_ref_name);
    Ok(Check {
        pull,
        head_changed,
        new_commits,
        base_changed,
        offline: false,
    })
}

#[tauri::command(async)]
pub fn review_update(state: State<'_, AppState>, review_id: i64) -> AppResult<Snapshot> {
    if state.explainer.running() {
        return Err(AppError::AgentBusy);
    }
    if state.reviews.is_preparing(review_id) {
        return Err(AppError::InvalidInput(
            "This review is still being prepared.".into(),
        ));
    }
    let review = review(&state.db, review_id)?;
    prepare::update(&state.db, &state.reviews, &review)?;
    Ok(state
        .reviews
        .snapshot(self::review(&state.db, review_id)?, false))
}

#[tauri::command(async)]
pub fn review_discard(state: State<'_, AppState>, review_id: i64) -> AppResult<()> {
    let review = review(&state.db, review_id)?;
    crate::git::review::discard(Path::new(&review.checkout_dir))?;
    state
        .db
        .with_conn(|conn| reviews_repo::set_held(conn, review_id, false))
}

#[tauri::command]
pub fn review_touch(state: State<'_, AppState>, review_id: i64) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| reviews_repo::touch(conn, review_id, now_ms()))
}

#[tauri::command(async)]
pub fn review_storage(state: State<'_, AppState>) -> AppResult<Storage> {
    let (reviews, sources) = state.db.with_conn(|conn| {
        Ok((reviews_repo::recent(conn)?, reviews_repo::sources(conn)?))
    })?;
    Ok(Storage {
        bytes: dir_size(state.reviews.root()),
        reviews,
        sources,
    })
}

#[tauri::command(async)]
pub fn review_delete_all(state: State<'_, AppState>) -> AppResult<()> {
    if state.explainer.running() {
        return Err(AppError::AgentBusy);
    }
    Sweep {
        db: &state.db,
        reviews: &state.reviews,
        claude_dir: cleanup::claude_dir(),
        answering: false,
    }
    .remove_all()
}

#[tauri::command]
pub fn review_forget_source(
    state: State<'_, AppState>,
    host: String,
    owner: String,
    repo: String,
) -> AppResult<()> {
    state
        .db
        .with_conn(|conn| reviews_repo::forget(conn, &host, &owner, &repo))
}

fn review(db: &Db, id: i64) -> AppResult<Review> {
    db.with_conn(|conn| reviews_repo::get(conn, id))?
        .ok_or_else(|| AppError::NotFound(format!("review {id}")))
}

/// A review whose commits are fetched and whose change has been read.
struct Ready {
    source: PathBuf,
    head: String,
    merge_base: String,
}

impl Ready {
    fn of(review: &Review) -> AppResult<Self> {
        match (&review.source_dir, &review.head_oid, &review.merge_base) {
            (Some(source), Some(head), Some(merge_base)) => Ok(Self {
                source: PathBuf::from(source),
                head: head.clone(),
                merge_base: merge_base.clone(),
            }),
            _ => Err(AppError::InvalidInput(
                "This review isn't ready yet.".into(),
            )),
        }
    }

    fn bounds(&self, review: &Review, range: Range) -> AppResult<(String, String)> {
        Ok(match range {
            Range::All => (self.merge_base.clone(), self.head.clone()),
            Range::SinceSeen => (
                review.seen_head_oid.clone().ok_or_else(|| {
                    AppError::InvalidInput("There is no earlier visit to compare with.".into())
                })?,
                self.head.clone(),
            ),
            Range::Commit { sha } => {
                if sha.len() < 7 || !sha.chars().all(|char| char.is_ascii_hexdigit()) {
                    return Err(AppError::InvalidInput(format!("{sha} is not a commit id")));
                }
                (format!("{sha}^"), sha)
            }
        })
    }
}

/// The pull request an Explain question about this review runs against.
pub(crate) fn pull_context(review: &Review) -> AppResult<PullContext> {
    let ready = Ready::of(review)?;
    Ok(PullContext {
        key: review.key.clone(),
        pull: review.pull.clone(),
        files: changes::changed_files(&ready.source, &ready.merge_base, &ready.head)?,
        head: ready.head,
        merge_base: ready.merge_base,
    })
}

fn dir_size(dir: &Path) -> u64 {
    let Ok(entries) = fs::read_dir(dir) else {
        return 0;
    };
    entries
        .flatten()
        .map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => dir_size(&entry.path()),
            Ok(kind) if kind.is_file() => entry.metadata().map_or(0, |meta| meta.len()),
            _ => 0,
        })
        .sum()
}
