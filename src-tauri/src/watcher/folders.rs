use std::collections::BTreeSet;
use std::path::{Path, PathBuf};
use std::sync::atomic::AtomicBool;
use std::sync::Mutex;

use notify::event::ModifyKind;
use notify::{Event, EventKind};

use crate::db::roots_repo::Root;
use crate::db::{files_repo, Db};
use crate::error::AppResult;
use crate::scanner::placement::owning_root;
use crate::scanner::skill_files::kind_at;
use crate::scanner::walk::walk_under;

const SKILL_FILE: &str = "SKILL.md";

/// The paths the index has to look at. A folder created, renamed, moved or deleted
/// is reported by its own path only, never by the files it holds; a SKILL.md coming
/// or going changes what every file beside it is.
pub fn touched<'a>(
    db: &Db,
    roots: &[Root],
    events: impl IntoIterator<Item = &'a Event>,
) -> AppResult<BTreeSet<PathBuf>> {
    let mut paths = BTreeSet::new();
    for event in events {
        let structural = matches!(
            event.kind,
            EventKind::Create(_) | EventKind::Remove(_) | EventKind::Modify(ModifyKind::Name(_))
        );
        for path in &event.paths {
            let root = root_of(roots, path);
            if kind_at(root, path).is_some() {
                paths.insert(path.clone());
            } else if structural {
                paths.extend(held_by(db, root, path)?);
            }
            let skill_folder = path
                .parent()
                .filter(|_| structural && path.file_name().is_some_and(|name| name == SKILL_FILE));
            if let Some(folder) = skill_folder {
                paths.extend(held_by(db, root, folder)?);
                paths.extend(indexed_under(db, folder)?);
            }
        }
    }
    Ok(paths)
}

fn root_of<'a>(roots: &'a [Root], path: &'a Path) -> &'a Path {
    owning_root(roots, path).map_or(path, |root| Path::new(&root.path))
}

/// What a folder holds now, or what the index still has under it once it is gone.
fn held_by(db: &Db, root: &Path, folder: &Path) -> AppResult<Vec<PathBuf>> {
    if folder.is_dir() {
        let found = Mutex::new(Vec::new());
        walk_under(root, folder, &AtomicBool::new(false), |entry| {
            if let Ok(mut found) = found.lock() {
                found.push(entry.path);
            }
        });
        return Ok(found.into_inner().unwrap_or_default());
    }
    if folder.exists() {
        return Ok(Vec::new());
    }
    indexed_under(db, folder)
}

fn indexed_under(db: &Db, folder: &Path) -> AppResult<Vec<PathBuf>> {
    db.with_conn(|conn| {
        files_repo::live_ids_at_or_under(conn, &folder.to_string_lossy())?
            .into_iter()
            .map(|id| files_repo::require(conn, id).map(|row| PathBuf::from(row.path)))
            .collect()
    })
}

#[cfg(test)]
mod tests {
    use std::fs;
    use std::path::Path;

    use notify::event::{CreateKind, MetadataKind, ModifyKind, RemoveKind, RenameMode};
    use notify::EventKind;

    use super::*;
    use crate::db::files_repo::{self, FileFilter};
    use crate::db::roots_repo::{self, Root};
    use crate::watcher::reindex;

    fn setup() -> (Db, tempfile::TempDir, PathBuf, Vec<Root>) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        let db = Db::open_in_memory().unwrap();
        db.with_conn(|conn| roots_repo::insert(conn, &root.to_string_lossy(), 0))
            .unwrap();
        let roots = db.with_conn(roots_repo::list).unwrap();
        (db, dir, root, roots)
    }

    fn skill(at: &Path) -> PathBuf {
        let path = at.join("SKILL.md");
        fs::create_dir_all(at).unwrap();
        fs::write(&path, "---\nname: a\n---\n").unwrap();
        path
    }

    fn on(kind: EventKind, path: &Path) -> Event {
        Event::new(kind).add_path(path.to_path_buf())
    }

    fn settle(db: &Db, roots: &[Root], events: &[Event]) {
        let paths = touched(db, roots, events).unwrap();
        reindex(db, roots, &paths).unwrap();
    }

    fn indexed(db: &Db) -> Vec<String> {
        db.with_conn(|conn| files_repo::list(conn, &FileFilter::default()))
            .unwrap()
            .into_iter()
            .map(|row| row.path)
            .collect()
    }

    #[test]
    fn a_renamed_skill_folder_moves_its_skill_in_the_index() {
        let (db, _dir, root, roots) = setup();
        let before = root.join("skills/a");
        skill(&before);
        settle(
            &db,
            &roots,
            &[on(EventKind::Create(CreateKind::Folder), &before)],
        );
        let after = root.join("skills/renamed");

        fs::rename(&before, &after).unwrap();
        let renamed = EventKind::Modify(ModifyKind::Name(RenameMode::Any));
        settle(&db, &roots, &[on(renamed, &before), on(renamed, &after)]);

        let at = after.join("SKILL.md").to_string_lossy().into_owned();
        assert_eq!(indexed(&db), [at]);
    }

    #[test]
    fn a_trashed_folder_takes_what_it_held_out_of_the_index() {
        let (db, _dir, root, roots) = setup();
        let folder = root.join("skills/a");
        skill(&folder);
        settle(
            &db,
            &roots,
            &[on(EventKind::Create(CreateKind::Folder), &folder)],
        );
        assert_eq!(indexed(&db).len(), 1);

        fs::remove_dir_all(&folder).unwrap();
        settle(
            &db,
            &roots,
            &[on(EventKind::Remove(RemoveKind::Folder), &folder)],
        );

        assert!(indexed(&db).is_empty());
    }

    #[test]
    fn a_folder_whose_metadata_changed_is_not_walked() {
        let (db, _dir, root, roots) = setup();
        let folder = root.join("skills/a");
        skill(&folder);

        let changed = EventKind::Modify(ModifyKind::Metadata(MetadataKind::Any));
        let paths = touched(&db, &roots, &[on(changed, &folder)]).unwrap();

        assert!(paths.is_empty());
    }

    fn kinds(db: &Db, root: &Path) -> Vec<(String, String)> {
        db.with_conn(|conn| files_repo::list(conn, &FileFilter::default()))
            .unwrap()
            .into_iter()
            .map(|row| {
                let path = Path::new(&row.path).strip_prefix(root).unwrap();
                (
                    path.to_string_lossy().into_owned(),
                    row.kind.as_str().to_string(),
                )
            })
            .collect()
    }

    #[test]
    fn a_file_written_into_a_skill_folder_joins_the_index_and_leaves_when_deleted() {
        let (db, _dir, root, roots) = setup();
        let folder = root.join("skills/a");
        let skill_md = skill(&folder);
        settle(
            &db,
            &roots,
            &[on(EventKind::Create(CreateKind::File), &skill_md)],
        );
        let reference = folder.join("references/ui.md");
        fs::create_dir_all(reference.parent().unwrap()).unwrap();

        fs::write(&reference, "# ui").unwrap();
        settle(
            &db,
            &roots,
            &[on(EventKind::Create(CreateKind::File), &reference)],
        );

        assert_eq!(
            kinds(&db, &root),
            [
                ("skills/a/SKILL.md".to_string(), "skill".to_string()),
                (
                    "skills/a/references/ui.md".to_string(),
                    "skill-file".to_string()
                ),
            ]
        );

        fs::remove_file(&reference).unwrap();
        settle(
            &db,
            &roots,
            &[on(EventKind::Remove(RemoveKind::File), &reference)],
        );

        assert_eq!(indexed(&db), [skill_md.to_string_lossy().into_owned()]);
    }

    #[test]
    fn a_skill_md_coming_or_going_brings_or_takes_its_folder_files() {
        let (db, _dir, root, roots) = setup();
        let folder = root.join("skills/a");
        fs::create_dir_all(folder.join("references")).unwrap();
        fs::write(folder.join("references/ui.md"), "# ui").unwrap();

        let skill_md = skill(&folder);
        settle(
            &db,
            &roots,
            &[on(EventKind::Create(CreateKind::File), &skill_md)],
        );

        assert_eq!(indexed(&db).len(), 2);

        fs::remove_file(&skill_md).unwrap();
        settle(
            &db,
            &roots,
            &[on(EventKind::Remove(RemoveKind::File), &skill_md)],
        );

        assert!(indexed(&db).is_empty());
    }
}
