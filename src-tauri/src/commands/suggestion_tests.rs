use std::cell::RefCell;
use std::fs;
use std::path::{Path, PathBuf};

use super::suggestion::apply;
use crate::ask::{Change, Proposal};
use crate::db::roots_repo;
use crate::db::Db;
use crate::error::AppResult;
use crate::scanner::hash::hash_bytes;

struct Library {
    _dir: tempfile::TempDir,
    root: PathBuf,
    db: Db,
}

impl Library {
    fn file(&self, relative: &str, content: &str) -> PathBuf {
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path
    }

    fn outside(&self, name: &str) -> PathBuf {
        let path = self.root.parent().unwrap().join(name);
        fs::write(&path, "secret").unwrap();
        path
    }

    fn save(&self, proposal: &Proposal) -> AppResult<Option<i64>> {
        apply(&self.db, proposal, |_| {
            panic!("only a delete goes to the Trash")
        })
    }

    /// Records what went to the Trash and removes it, as the Trash would.
    fn delete(&self, proposal: &Proposal) -> (AppResult<Option<i64>>, Vec<PathBuf>) {
        let trashed = RefCell::new(Vec::new());
        let saved = apply(&self.db, proposal, |path| {
            trashed.borrow_mut().push(path.to_path_buf());
            if path.is_dir() {
                fs::remove_dir_all(path)?;
            } else {
                fs::remove_file(path)?;
            }
            Ok(())
        });
        (saved, trashed.into_inner())
    }
}

fn library() -> Library {
    let dir = tempfile::tempdir().unwrap();
    let root = dir.path().canonicalize().unwrap().join("Github");
    fs::create_dir(&root).unwrap();
    let db = Db::open_in_memory().unwrap();
    db.with_conn(|conn| roots_repo::insert(conn, &root.to_string_lossy(), 0))
        .unwrap();
    Library {
        _dir: dir,
        root,
        db,
    }
}

fn suggestion(kind: Change, path: &Path) -> Proposal {
    Proposal {
        kind,
        file_id: None,
        path: path.to_string_lossy().into_owned(),
        to: None,
        before: String::new(),
        after: String::new(),
        hash: None,
    }
}

fn edit(path: &Path, before: &str, after: &str) -> Proposal {
    Proposal {
        before: before.into(),
        after: after.into(),
        hash: Some(hash_bytes(before.as_bytes())),
        ..suggestion(Change::Edit, path)
    }
}

fn create(path: &Path, after: &str) -> Proposal {
    Proposal {
        after: after.into(),
        ..suggestion(Change::Create, path)
    }
}

fn moving(from: &Path, to: &Path) -> Proposal {
    Proposal {
        to: Some(to.to_string_lossy().into_owned()),
        ..suggestion(Change::Move, from)
    }
}

fn deleting(path: &Path) -> Proposal {
    let hash = path.is_file().then(|| hash_bytes(&fs::read(path).unwrap()));
    Proposal {
        hash,
        ..suggestion(Change::Delete, path)
    }
}

fn read(path: &Path) -> String {
    fs::read_to_string(path).unwrap()
}

#[test]
fn an_edit_lands_on_a_library_file_the_index_does_not_track() {
    let at = library();
    let smells = at.file("skills/code-quality/references/smells.md", "# Smells");

    let indexed = at.save(&edit(&smells, "# Smells", "# Smells\n- overflow"));

    assert_eq!(indexed.unwrap(), None);
    assert_eq!(read(&smells), "# Smells\n- overflow");
}

#[test]
fn an_edit_of_a_file_changed_since_or_outside_the_library_is_refused() {
    let at = library();
    let smells = at.file("smells.md", "# Smells, edited meanwhile");
    let outside = at.outside("secret.md");

    let stale = at.save(&edit(&smells, "# Smells", "# New"));
    let escaped = at.save(&edit(&outside, "secret", "# New"));

    assert_eq!(stale.unwrap_err().code(), "conflict");
    assert!(escaped.is_err());
    assert_eq!(read(&smells), "# Smells, edited meanwhile");
    assert_eq!(read(&outside), "secret");
}

#[test]
fn a_new_file_is_created_with_its_folders_inside_the_library() {
    let at = library();
    let created = at.root.join("skills/code-quality/references/css.md");

    at.save(&create(&created, "# CSS")).unwrap();

    assert_eq!(read(&created), "# CSS");
}

#[test]
fn a_new_file_never_replaces_one_already_there_nor_lands_outside_the_library() {
    let at = library();
    let taken = at.file("taken.md", "# Mine");
    let outside = at.root.parent().unwrap().join("new.md");
    let climbing = at.root.join("x/../../climbed.md");

    let replaced = at.save(&create(&taken, "# Agent's"));
    let escaped = at.save(&create(&outside, "# New"));
    let climbed = at.save(&create(&climbing, "# New"));

    assert!(replaced.is_err() && escaped.is_err() && climbed.is_err());
    assert_eq!(read(&taken), "# Mine");
    assert!(!outside.exists());
    assert!(!at.root.parent().unwrap().join("climbed.md").exists());
}

#[test]
fn a_file_or_folder_moves_to_a_free_place_inside_the_library() {
    let at = library();
    let old = at.file("skills/a/references/old.md", "# Old");
    at.file("skills/b/SKILL.md", "# B");
    let renamed = at.root.join("skills/a/references/new.md");
    let regrouped = at.root.join("archive/skills/c");

    at.save(&moving(&old, &renamed)).unwrap();
    at.save(&moving(&at.root.join("skills/b"), &regrouped))
        .unwrap();

    assert!(!old.exists());
    assert_eq!(read(&renamed), "# Old");
    assert_eq!(read(&regrouped.join("SKILL.md")), "# B");
}

#[test]
fn a_move_onto_a_taken_place_out_of_the_library_or_of_a_library_folder_is_refused() {
    let at = library();
    let a = at.file("a.md", "# A");
    let b = at.file("b.md", "# B");
    let outside = at.outside("secret.md");

    let onto = at.save(&moving(&a, &b));
    let out = at.save(&moving(&a, &at.root.parent().unwrap().join("out.md")));
    let inward = at.save(&moving(&outside, &at.root.join("secret.md")));
    let whole = at.save(&moving(&at.root, &at.root.join("nested")));
    let nowhere = at.save(&suggestion(Change::Move, &a));

    for refused in [onto, out, inward, whole, nowhere] {
        assert!(refused.is_err());
    }
    assert_eq!(
        (read(&a), read(&b), read(&outside)),
        ("# A".into(), "# B".into(), "secret".into())
    );
    assert!(at.root.is_dir());
}

#[test]
fn a_delete_sends_exactly_that_file_or_folder_to_the_trash() {
    let at = library();
    let skill = at.file("skills/a/SKILL.md", "# A");
    let notes = at.file("skills/b/notes.md", "# Notes");

    let (file, trashed_file) = at.delete(&deleting(&skill));
    let folder_path = at.root.join("skills/b");
    let (folder, trashed_folder) = at.delete(&deleting(&folder_path));

    file.unwrap();
    folder.unwrap();
    assert_eq!(trashed_file, std::slice::from_ref(&skill));
    assert_eq!(trashed_folder, [folder_path]);
    assert!(at.root.join("skills/a").is_dir());
    assert!(!notes.exists());
}

#[test]
fn a_delete_of_a_changed_file_a_library_folder_or_anything_outside_is_refused() {
    let at = library();
    let skill = at.file("skills/a/SKILL.md", "# A");
    let stale = deleting(&skill);
    fs::write(&skill, "# A, edited meanwhile").unwrap();
    let outside = at.outside("secret.md");
    let became_file = Proposal {
        hash: None,
        ..suggestion(Change::Delete, &skill)
    };

    let refused = [
        at.delete(&stale),
        at.delete(&deleting(&at.root)),
        at.delete(&deleting(&outside)),
        at.delete(&became_file),
    ];

    for (saved, trashed) in refused {
        assert!(saved.is_err());
        assert!(trashed.is_empty());
    }
    assert_eq!(read(&skill), "# A, edited meanwhile");
    assert!(outside.exists());
}
