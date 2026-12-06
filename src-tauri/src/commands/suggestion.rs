use std::fs;
use std::io::Write as _;
use std::path::{Component, Path, PathBuf};

use tauri::{AppHandle, State};

use crate::acp;
use crate::ask::{Change, Proposal};
use crate::commands::files::record_write;
use crate::db::files_repo;
use crate::db::roots_repo::{self, Root};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events;
use crate::fsops;
use crate::paths::{canonicalize, ensure_listable, ensure_within_roots};
use crate::scanner::hash::hash_bytes;
use crate::state::AppState;
use crate::trash;

/// Saves one suggestion the agent drafted, of any kind, onto the library.
#[tauri::command(async)]
pub fn save_suggestion(
    app: AppHandle,
    state: State<'_, AppState>,
    proposal: Proposal,
) -> AppResult<()> {
    if let Some(id) = apply(&state.db, &proposal, trash::move_to_os_trash)? {
        events::emit_index_updated(&app, vec![id]);
    }
    Ok(())
}

/// The index id of a tracked file whose content changed; the watcher picks up
/// everything else.
pub(super) fn apply(
    db: &Db,
    proposal: &Proposal,
    move_to_trash: impl FnOnce(&Path) -> AppResult<()>,
) -> AppResult<Option<i64>> {
    let path = Path::new(&proposal.path);
    let roots = db.with_conn(roots_repo::list_enabled)?;
    match proposal.kind {
        Change::Edit => edit(db, path, &roots, proposal),
        Change::Create => {
            let target = free(path, &roots)?;
            fs::create_dir_all(target.parent().unwrap_or(&target))?;
            fs::OpenOptions::new()
                .write(true)
                .create_new(true)
                .open(&target)?
                .write_all(proposal.after.as_bytes())?;
            Ok(None)
        }
        Change::Move => {
            let to = proposal
                .to
                .as_deref()
                .ok_or_else(|| AppError::InvalidInput("a move needs a destination".into()))?;
            let from = movable(path, &roots)?;
            let to = free(Path::new(to), &roots)?;
            fs::create_dir_all(to.parent().unwrap_or(&to))?;
            fs::rename(from, to)?;
            Ok(None)
        }
        Change::Delete => {
            let target = movable(path, &roots)?;
            let unchanged = match &proposal.hash {
                Some(hash) => target.is_file() && hash_bytes(&fs::read(&target)?) == *hash,
                None => target.is_dir(),
            };
            if !unchanged {
                return Err(AppError::Conflict(proposal.path.clone()));
            }
            move_to_trash(&target)?;
            Ok(None)
        }
    }
}

fn edit(db: &Db, path: &Path, roots: &[Root], proposal: &Proposal) -> AppResult<Option<i64>> {
    ensure_listable(path, roots)?;
    let resolved = canonicalize(path)?;
    let (_, current) = fsops::read_text(&resolved)?;
    if proposal.hash.as_deref() != Some(hash_bytes(&current).as_str()) {
        return Err(AppError::Conflict(proposal.path.clone()));
    }
    fsops::atomic_write(&resolved, &proposal.after)?;
    let row = db.with_conn(|conn| files_repo::find_by_path(conn, &proposal.path))?;
    match row.filter(|row| row.deleted_at.is_none()) {
        Some(row) => record_write(db, &row, &resolved, &proposal.after).map(|_| Some(row.id)),
        None => Ok(None),
    }
}

/// Something inside a library folder, never the folder itself: the user picked it in Settings.
fn movable(path: &Path, roots: &[Root]) -> AppResult<PathBuf> {
    ensure_listable(path, roots)?;
    let resolved = canonicalize(path)?;
    let picked = roots
        .iter()
        .any(|root| Path::new(&root.path).canonicalize().ok().as_deref() == Some(&resolved));
    if picked {
        return Err(AppError::InvalidPath(path.display().to_string()));
    }
    Ok(path.to_path_buf())
}

/// A place nothing occupies yet, whose nearest existing folder lies in the library.
fn free(path: &Path, roots: &[Root]) -> AppResult<PathBuf> {
    let plain = path.is_absolute()
        && path
            .components()
            .all(|component| matches!(component, Component::RootDir | Component::Normal(_)));
    if !plain {
        return Err(AppError::InvalidPath(path.display().to_string()));
    }
    if fs::symlink_metadata(path).is_ok() {
        return Err(AppError::Conflict(path.display().to_string()));
    }
    ensure_within_roots(&acp::real(path), roots)?;
    Ok(path.to_path_buf())
}
