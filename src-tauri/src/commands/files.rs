use std::path::{Path, PathBuf};

use serde::{Deserialize, Serialize};
use tauri::{AppHandle, State};

use crate::db::files_repo::{self, DuplicateGroup, FileFilter, FileRow};
use crate::db::links_repo::{self, FileLinks};
use crate::db::roots_repo::{self, Root};
use crate::db::Db;
use crate::error::{AppError, AppResult};
use crate::events;
use crate::fsops::{self, FolderEntry};
use crate::managed_by::{managed_by, ManagedBy};
use crate::paths::{canonicalize, ensure_listable, ensure_openable};
use crate::scanner::hash::hash_bytes;
use crate::scanner::refs;
use crate::scanner::store::store_content;
use crate::scanner::targets::FileKind;
use crate::state::AppState;
use crate::trash::{self, TrashResult};

#[derive(Debug, Clone, Default, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct ListFilesArgs {
    pub kinds: Option<Vec<FileKind>>,
    pub root_id: Option<i64>,
    pub search: Option<String>,
    pub include_deleted: Option<bool>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct FileContent {
    pub file_id: i64,
    pub path: String,
    pub content: String,
    pub hash: String,
    pub mtime_ms: i64,
    pub is_symlink: bool,
    pub symlink_target: Option<String>,
    pub managed_by: Option<ManagedBy>,
}

#[derive(Debug, Clone, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct WriteResult {
    pub file_id: i64,
    pub hash: String,
    pub mtime_ms: i64,
    pub size: i64,
}

/// The row's path is re-resolved and re-checked on every call: the index may be
/// stale and a command must never touch a file the user has not rooted.
pub(crate) fn resolve(state: &AppState, file_id: i64) -> AppResult<(FileRow, PathBuf)> {
    state.db.with_conn(|conn| {
        let row = files_repo::require(conn, file_id)?;
        let roots = roots_repo::list_enabled(conn)?;
        let resolved = canonicalize(Path::new(&row.path))?;
        ensure_openable(Path::new(&row.path), &resolved, &roots)?;
        Ok((row, resolved))
    })
}

#[tauri::command(async)]
pub fn list_files(
    state: State<'_, AppState>,
    args: Option<ListFilesArgs>,
) -> AppResult<Vec<FileRow>> {
    let args = args.unwrap_or_default();
    let filter = FileFilter {
        kinds: args.kinds,
        root_id: args.root_id,
        search: args.search,
        include_deleted: args.include_deleted.unwrap_or(false),
    };
    state.db.with_conn(|conn| files_repo::list(conn, &filter))
}

#[tauri::command(async)]
pub fn read_file(state: State<'_, AppState>, file_id: i64) -> AppResult<FileContent> {
    let (row, path) = resolve(&state, file_id)?;
    let (content, bytes) = fsops::read_text(&path)?;
    let stat = fsops::stat(&path)?;

    Ok(FileContent {
        file_id: row.id,
        path: row.path,
        content,
        hash: hash_bytes(&bytes),
        mtime_ms: stat.mtime_ms(),
        is_symlink: row.is_symlink,
        symlink_target: row.symlink_target,
        managed_by: managed_by(&path, dirs::home_dir().as_deref()),
    })
}

#[tauri::command(async)]
pub fn write_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_id: i64,
    content: String,
    expected_hash: String,
) -> AppResult<WriteResult> {
    let (row, path) = resolve(&state, file_id)?;

    let (_, current_bytes) = fsops::read_text(&path)?;
    if hash_bytes(&current_bytes) != expected_hash {
        return Err(AppError::Conflict(row.rel_path));
    }

    fsops::atomic_write(&path, &content)?;
    let written = record_write(&state.db, &row, &path, &content)?;
    events::emit_index_updated(&app, vec![row.id]);
    Ok(written)
}

pub(crate) fn record_write(
    db: &Db,
    row: &FileRow,
    path: &Path,
    content: &str,
) -> AppResult<WriteResult> {
    let stat = fsops::stat(path)?;
    let hash = hash_bytes(content.as_bytes());
    db.with_tx(|tx| {
        files_repo::touch_after_write(tx, row.id, stat.size, stat.mtime_ns, &hash)?;
        store_content(tx, row.id, &hash, &refs::read_content(row.kind, content))
    })?;
    Ok(WriteResult {
        file_id: row.id,
        hash,
        mtime_ms: stat.mtime_ms(),
        size: stat.size,
    })
}

/// Off the main thread: moving a whole skill directory to the Trash is blocking I/O.
#[tauri::command(async)]
pub fn trash_file(
    app: AppHandle,
    state: State<'_, AppState>,
    file_id: i64,
) -> AppResult<TrashResult> {
    let trashed = trash::trash_indexed(&state.db, file_id, trash::move_to_os_trash)?;
    events::emit_index_updated(&app, trashed.file_ids);
    Ok(trashed.result)
}

#[tauri::command(async)]
pub fn list_file_links(state: State<'_, AppState>, file_id: i64) -> AppResult<FileLinks> {
    state
        .db
        .with_conn(|conn| links_repo::links_of(conn, file_id))
}

#[tauri::command(async)]
pub fn list_duplicates(state: State<'_, AppState>) -> AppResult<Vec<DuplicateGroup>> {
    state.db.with_conn(files_repo::duplicates)
}

/// One level only: a recursive listing would read whole repositories.
#[tauri::command(async)]
pub fn list_folder(state: State<'_, AppState>, path: String) -> AppResult<Vec<FolderEntry>> {
    let folder = Path::new(&path);
    let roots = state.db.with_conn(roots_repo::list_enabled)?;
    ensure_listable(folder, &roots)?;
    fsops::list_dir(folder)
}

/// Skills whose folder holds more than their SKILL.md: references, scripts, assets.
#[tauri::command(async)]
pub fn list_skills_holding_more(state: State<'_, AppState>) -> AppResult<Vec<i64>> {
    let filter = FileFilter {
        kinds: Some(vec![FileKind::Skill]),
        ..FileFilter::default()
    };
    let (skills, roots) = state.db.with_conn(|conn| {
        Ok((
            files_repo::list(conn, &filter)?,
            roots_repo::list_enabled(conn)?,
        ))
    })?;
    Ok(holding_more(&skills, &roots))
}

fn holding_more(skills: &[FileRow], roots: &[Root]) -> Vec<i64> {
    skills
        .iter()
        .filter(|skill| {
            let Some(folder) = Path::new(&skill.path).parent() else {
                return false;
            };
            // a SKILL.md sitting in a root has the whole root for a folder
            !roots.iter().any(|root| Path::new(&root.path) == folder)
                && fsops::list_dir(folder)
                    .is_ok_and(|entries| entries.iter().any(|entry| entry.name != "SKILL.md"))
        })
        .map(|skill| skill.id)
        .collect()
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn skill(id: i64, path: &Path) -> FileRow {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, "---\nname: s\n---\n").unwrap();
        FileRow {
            id,
            root_id: 1,
            path: path.to_string_lossy().into_owned(),
            rel_path: String::new(),
            kind: FileKind::Skill,
            name: None,
            description: None,
            project_dir: None,
            repository_dir: None,
            size: 0,
            mtime_ns: 0,
            hash: String::new(),
            is_symlink: false,
            symlink_target: None,
            first_seen_at: 0,
            last_seen_scan_id: None,
            deleted_at: None,
            aliases: Vec::new(),
        }
    }

    fn root(path: &Path) -> Root {
        Root {
            id: 1,
            path: path.to_string_lossy().into_owned(),
            enabled: true,
            added_at: 0,
        }
    }

    #[test]
    fn only_skills_whose_folder_holds_more_than_their_skill_file_are_named() {
        let dir = tempfile::tempdir().unwrap();
        let library = dir.path().canonicalize().unwrap();
        let bundled = skill(1, &library.join("skills/ux-rules/SKILL.md"));
        fs::create_dir_all(library.join("skills/ux-rules/references")).unwrap();
        let alone = skill(2, &library.join("skills/notion/SKILL.md"));
        fs::write(library.join("skills/notion/.DS_Store"), "").unwrap();
        let in_root = skill(3, &library.join("SKILL.md"));
        fs::write(library.join("README.md"), "").unwrap();

        let named = holding_more(&[bundled, alone, in_root], &[root(&library)]);

        assert_eq!(named, [1]);
    }
}
