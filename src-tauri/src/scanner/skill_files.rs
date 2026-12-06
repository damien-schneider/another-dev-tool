use std::collections::HashMap;
use std::fs::File;
use std::io::Read;
use std::path::{Path, PathBuf};
use std::sync::Mutex;

use super::targets::{classify, FileKind};

const SKILL_FILE: &str = "SKILL.md";
/// Past this a file is data the editor has no business opening.
const MAX_BYTES: u64 = 1024 * 1024;
const SNIFF_BYTES: u64 = 8 * 1024;

/// The kind a walk of `root` gives `path`. Unlike `classify` it reads the disk: a
/// skill file is any text file below a folder holding SKILL.md, short of the root
/// itself, whose every file would otherwise belong to a SKILL.md left at its top.
pub fn kind_at(root: &Path, path: &Path) -> Option<FileKind> {
    kind_with(root, path, holds_skill)
}

/// `kind_at` for a whole walk: each folder is asked about its SKILL.md once.
#[derive(Default)]
pub struct SkillFolders {
    known: Mutex<HashMap<PathBuf, bool>>,
}

impl SkillFolders {
    pub fn kind(&self, root: &Path, path: &Path) -> Option<FileKind> {
        kind_with(root, path, |dir| self.holds(dir))
    }

    fn holds(&self, dir: &Path) -> bool {
        if let Some(known) = self
            .known
            .lock()
            .ok()
            .and_then(|known| known.get(dir).copied())
        {
            return known;
        }
        let holds = holds_skill(dir);
        if let Ok(mut known) = self.known.lock() {
            known.insert(dir.to_path_buf(), holds);
        }
        holds
    }
}

fn kind_with(root: &Path, path: &Path, holds: impl Fn(&Path) -> bool) -> Option<FileKind> {
    if let Some(kind) = classify(path) {
        return Some(kind);
    }
    if path.file_name()?.to_str()?.starts_with('.') {
        return None;
    }
    let in_skill = path
        .ancestors()
        .skip(1)
        .take_while(|dir| *dir != root && dir.starts_with(root))
        .any(holds);
    (in_skill && is_text(path)).then_some(FileKind::SkillFile)
}

fn holds_skill(dir: &Path) -> bool {
    dir.join(SKILL_FILE).is_file()
}

fn is_text(path: &Path) -> bool {
    let Ok(metadata) = std::fs::metadata(path) else {
        return false;
    };
    if !metadata.is_file() || metadata.len() > MAX_BYTES {
        return false;
    }
    let mut head = Vec::new();
    let Ok(file) = File::open(path) else {
        return false;
    };
    if file.take(SNIFF_BYTES).read_to_end(&mut head).is_err() || head.contains(&0) {
        return false;
    }
    is_utf8_prefix(&head)
}

/// The sniffed head may end mid-character.
fn is_utf8_prefix(bytes: &[u8]) -> bool {
    match std::str::from_utf8(bytes) {
        Ok(_) => true,
        Err(error) => error.error_len().is_none(),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn write(path: &Path, bytes: &[u8]) {
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(path, bytes).unwrap();
    }

    fn root() -> (tempfile::TempDir, PathBuf) {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path().canonicalize().unwrap();
        write(&root.join("skills/ux/SKILL.md"), b"---\nname: ux\n---\n");
        (dir, root)
    }

    #[test]
    fn every_text_file_in_a_skill_folder_belongs_to_the_skill_at_any_depth() {
        let (_dir, root) = root();
        let reference = root.join("skills/ux/references/ui.md");
        let script = root.join("skills/ux/scripts/deep/check.sh");
        write(&reference, b"# ui");
        write(&script, b"#!/bin/sh\n");

        assert_eq!(kind_at(&root, &reference), Some(FileKind::SkillFile));
        assert_eq!(kind_at(&root, &script), Some(FileKind::SkillFile));
        assert_eq!(
            kind_at(&root, &root.join("skills/ux/SKILL.md")),
            Some(FileKind::Skill)
        );
    }

    #[test]
    fn binary_hidden_oversized_and_outside_files_are_not_skill_files() {
        let (_dir, root) = root();
        let image = root.join("skills/ux/assets/logo.png");
        let hidden = root.join("skills/ux/.DS_Store");
        let huge = root.join("skills/ux/data.json");
        let beside = root.join("skills/README.md");
        write(&image, b"\x89PNG\r\n\x1a\n\0\0\0\rIHDR");
        write(&hidden, b"plain");
        write(&huge, &vec![b'a'; MAX_BYTES as usize + 1]);
        write(&beside, b"# not in a skill");

        for path in [&image, &hidden, &huge, &beside] {
            assert_eq!(kind_at(&root, path), None, "{}", path.display());
        }
    }

    #[test]
    fn a_skill_md_at_the_top_of_a_root_claims_none_of_its_files() {
        let (_dir, root) = root();
        write(&root.join("SKILL.md"), b"# root skill");
        let file = root.join("notes.md");
        write(&file, b"# notes");

        assert_eq!(kind_at(&root, &file), None);
    }

    #[test]
    fn text_cut_mid_character_by_the_sniff_is_still_text() {
        let (_dir, root) = root();
        let file = root.join("skills/ux/accents.md");
        let mut text = vec![b'a'; SNIFF_BYTES as usize - 1];
        text.extend("é".as_bytes());
        write(&file, &text);

        assert_eq!(kind_at(&root, &file), Some(FileKind::SkillFile));
    }

    #[test]
    fn a_walk_asks_each_folder_once_and_answers_like_kind_at() {
        let (_dir, root) = root();
        let file = root.join("skills/ux/references/ui.md");
        write(&file, b"# ui");
        let folders = SkillFolders::default();

        assert_eq!(folders.kind(&root, &file), kind_at(&root, &file));
        assert_eq!(folders.known.lock().unwrap().len(), 2);
        assert_eq!(folders.kind(&root, &file), Some(FileKind::SkillFile));
        assert_eq!(folders.known.lock().unwrap().len(), 2);
    }
}
