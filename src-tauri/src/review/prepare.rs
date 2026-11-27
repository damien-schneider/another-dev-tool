use std::path::Path;

use serde::Deserialize;

use super::cancel::Cancel;
use super::github::Gh;
use super::locate::{self, Source};
use super::{Progress, Reviews, Stage};
use crate::db::reviews_repo::{self, Prepared, Review, SourceKind};
use crate::db::{roots_repo, Db};
use crate::error::{AppError, AppResult};
use crate::git::{changes, review as git};

/// The user's answer to "No copy of this repository on this Mac".
#[derive(Debug, Clone, Deserialize)]
#[serde(tag = "kind", rename_all = "camelCase")]
pub enum Choice {
    Folder { path: String },
    Light,
}

pub struct Context<'a> {
    pub db: &'a Db,
    pub reviews: &'a Reviews,
    pub emit: &'a dyn Fn(&Progress),
}

enum Stop {
    NeedsSource(Option<u64>),
    Failed(AppError),
}

impl From<AppError> for Stop {
    fn from(error: AppError) -> Self {
        Self::Failed(error)
    }
}

enum Found {
    Source(Source),
    Download,
    Nothing,
}

/// Locates or downloads the repository, fetches the pull request into it, reads the change, and
/// checks the head out, reporting each step.
pub fn run(ctx: &Context<'_>, id: i64, choice: Option<Choice>, cancel: &Cancel) {
    let progress = match prepare(ctx, id, choice, cancel) {
        Ok(()) => Progress::at(id, Stage::Ready),
        Err(Stop::NeedsSource(size)) => Progress {
            size,
            ..Progress::at(id, Stage::NeedsSource)
        },
        Err(Stop::Failed(error)) => Progress {
            code: Some(if cancel.is_cancelled() {
                "cancelled".into()
            } else {
                error.code().into()
            }),
            message: Some(error.to_string()),
            ..Progress::at(id, Stage::Failed)
        },
    };
    step(ctx, &progress);
}

fn step(ctx: &Context<'_>, progress: &Progress) {
    ctx.reviews.report(progress);
    (ctx.emit)(progress);
}

fn prepare(ctx: &Context<'_>, id: i64, choice: Option<Choice>, cancel: &Cancel) -> Result<(), Stop> {
    let review = ctx
        .db
        .with_conn(|conn| reviews_repo::get(conn, id))?
        .ok_or_else(|| AppError::NotFound(format!("review {id}")))?;
    let gh = Gh::find().ok();
    step(ctx, &Progress::at(id, Stage::Locating));
    let source = match locate_source(ctx, &review, choice, gh.as_ref())? {
        Found::Source(source) => source,
        Found::Download => {
            step(ctx, &Progress::at(id, Stage::Downloading));
            download(ctx, &review, gh.as_ref(), cancel)?
        }
        Found::Nothing => {
            return Err(Stop::NeedsSource(
                gh.and_then(|gh| gh.repo_size(&review.key)),
            ))
        }
    };

    let lock = ctx.reviews.repo_lock(&source.git_dir);
    let _guard = lock
        .lock()
        .map_err(|_| AppError::internal("repository lock poisoned"))?;
    step(ctx, &Progress::at(id, Stage::Fetching));
    let (head, merge_base) = fetch(&review, &source, cancel)?;

    step(ctx, &Progress::at(id, Stage::Reading));
    changes::changed_files(&source.git_dir, &merge_base, &head)?;
    cancel.check()?;
    let git_dir = source.git_dir.to_string_lossy();
    ctx.db.with_conn(|conn| {
        reviews_repo::set_prepared(
            conn,
            id,
            &Prepared {
                source_dir: &git_dir,
                head: &head,
                base: &review.pull.base_ref_oid,
                base_ref: &review.pull.base_ref_name,
                merge_base: &merge_base,
            },
        )
    })?;

    step(ctx, &Progress::at(id, Stage::CheckingOut));
    check_out(ctx.db, &review, &source.git_dir, &head, cancel)?;
    Ok(())
}

fn locate_source(
    ctx: &Context<'_>,
    review: &Review,
    choice: Option<Choice>,
    gh: Option<&Gh>,
) -> AppResult<Found> {
    let key = &review.key;
    let light = key.light_dir(ctx.reviews.root());
    let light_found = || {
        locate::source_in(&light, key).map_or(Found::Download, Found::Source)
    };
    match choice {
        Some(Choice::Folder { path }) => {
            let source = locate::source_in(Path::new(&path), key).ok_or_else(|| {
                AppError::InvalidPath(format!(
                    "{path} isn't a full git clone, so the pull request can't be fetched into it."
                ))
            })?;
            remember(ctx.db, review, &source.git_dir.to_string_lossy(), SourceKind::Folder)?;
            return Ok(Found::Source(source));
        }
        Some(Choice::Light) => {
            remember(ctx.db, review, &light.to_string_lossy(), SourceKind::Light)?;
            return Ok(light_found());
        }
        None => {}
    }
    if let Some(source) = review
        .source_dir
        .as_deref()
        .and_then(|dir| locate::source_in(Path::new(dir), key))
    {
        return Ok(Found::Source(source));
    }
    match ctx.db.with_conn(|conn| reviews_repo::source(conn, key))? {
        Some(row) if row.kind == SourceKind::Light => return Ok(light_found()),
        Some(row) => {
            if let Some(source) = locate::source_in(Path::new(&row.dir), key) {
                return Ok(Found::Source(source));
            }
        }
        None => {}
    }
    let roots: Vec<_> = ctx
        .db
        .with_conn(roots_repo::list_enabled)?
        .into_iter()
        .map(|root| root.path.into())
        .collect();
    Ok(match locate::find(&roots, key, gh) {
        Some(source) => {
            remember(ctx.db, review, &source.git_dir.to_string_lossy(), SourceKind::Folder)?;
            Found::Source(source)
        }
        None => Found::Nothing,
    })
}

fn remember(db: &Db, review: &Review, dir: &str, kind: SourceKind) -> AppResult<()> {
    db.with_conn(|conn| reviews_repo::remember(conn, &review.key, dir, kind))
}

fn download(
    ctx: &Context<'_>,
    review: &Review,
    gh: Option<&Gh>,
    cancel: &Cancel,
) -> AppResult<Source> {
    let gh = gh.ok_or(AppError::GhMissing)?;
    let dir = review.key.light_dir(ctx.reviews.root());
    if dir.exists() {
        std::fs::remove_dir_all(&dir)?;
    }
    if let Some(parent) = dir.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let copied = gh
        .light_copy(&review.key, &dir, cancel)
        .map_err(AppError::from)
        .and_then(|()| git::use_gh_credentials(&dir, gh.binary()));
    if let Err(error) = copied {
        let _ = std::fs::remove_dir_all(&dir);
        return Err(error);
    }
    locate::source_in(&dir, &review.key)
        .ok_or_else(|| AppError::internal("The light copy finished but can't be read."))
}

/// The head as fetched and its merge base with the base commit GitHub named.
fn fetch(review: &Review, source: &Source, cancel: &Cancel) -> AppResult<(String, String)> {
    let pull = &review.pull;
    if pull.head_ref_oid.is_empty() || pull.base_ref_oid.is_empty() {
        return Err(AppError::internal(
            "GitHub didn't say which commits this pull request is made of.",
        ));
    }
    let head = git::fetch_pull(
        &source.git_dir,
        &source.remote,
        review.key.number,
        &pull.head_ref_oid,
        &pull.base_ref_oid,
        cancel,
    )
    .map_err(|error| match error {
        AppError::Internal(message) if message.contains(&pull.base_ref_oid) => AppError::NotFound(
            "This pull request's base commit is gone from GitHub, so its changes can't be read."
                .into(),
        ),
        other => other,
    })?;
    let merge_base = git::merge_base(&source.git_dir, &pull.base_ref_oid, &head)?;
    Ok((head, merge_base))
}

/// Never overwrites edits: a checkout with changes is held for the user to discard.
fn check_out(
    db: &Db,
    review: &Review,
    git_dir: &Path,
    head: &str,
    cancel: &Cancel,
) -> AppResult<()> {
    let checkout = Path::new(&review.checkout_dir);
    if checkout.exists() {
        let ours = checkout.join(".git").is_file()
            && git::common_dir(checkout).as_deref() == Some(git_dir);
        if ours {
            refuse_edits(db, review)?;
            return git::move_head(checkout, head, cancel);
        }
        git::remove_worktree(checkout, None)?;
    }
    git::add_worktree(git_dir, checkout, head, cancel).inspect_err(|_| {
        let _ = git::remove_worktree(checkout, Some(git_dir));
    })
}

fn refuse_edits(db: &Db, review: &Review) -> AppResult<()> {
    if git::is_dirty(Path::new(&review.checkout_dir))? {
        db.with_conn(|conn| reviews_repo::set_held(conn, review.id, true))?;
        return Err(AppError::Conflict(review.checkout_dir.clone()));
    }
    Ok(())
}

/// Moves a ready review to the head GitHub last reported; the old head becomes "your last visit".
pub fn update(db: &Db, reviews: &Reviews, review: &Review) -> AppResult<()> {
    let source = review
        .source_dir
        .as_deref()
        .and_then(|dir| locate::source_in(Path::new(dir), &review.key))
        .ok_or_else(|| {
            AppError::NotFound(
                "This review's copy of the repository is gone. Open the review again to prepare it."
                    .into(),
            )
        })?;
    refuse_edits(db, review)?;
    let lock = reviews.repo_lock(&source.git_dir);
    let _guard = lock
        .lock()
        .map_err(|_| AppError::internal("repository lock poisoned"))?;
    let cancel = Cancel::default();
    let (head, merge_base) = fetch(review, &source, &cancel)?;
    git::move_head(Path::new(&review.checkout_dir), &head, &cancel)?;
    let git_dir = source.git_dir.to_string_lossy();
    db.with_tx(|tx| {
        reviews_repo::set_prepared(
            tx,
            review.id,
            &Prepared {
                source_dir: &git_dir,
                head: &head,
                base: &review.pull.base_ref_oid,
                base_ref: &review.pull.base_ref_name,
                merge_base: &merge_base,
            },
        )?;
        match review.head_oid.as_deref() {
            Some(old) if old != head => reviews_repo::set_seen(tx, review.id, old),
            _ => Ok(()),
        }
    })
}
