use std::collections::{BTreeMap, BTreeSet};
use std::path::Path;

use serde::Serialize;

use crate::error::{AppError, AppResult};
use crate::git;

/// Past this many entries the canvas would lay out more than it can draw.
pub const MAX_ENTRIES: usize = 50_000;

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AtlasFile {
    pub path: String,
    pub bytes: u64,
}

/// A directory too deep to list file by file, summed up instead.
#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct AtlasCollapsed {
    pub dir: String,
    pub files: u64,
    pub bytes: u64,
}

#[derive(Debug, Clone, Serialize, PartialEq, Eq)]
#[serde(rename_all = "camelCase")]
pub struct Atlas {
    pub files: Vec<AtlasFile>,
    pub collapsed: Vec<AtlasCollapsed>,
}

/// Every file of the project, so the app can draw one stable map of it.
pub fn atlas(project: &Path, cap: usize) -> AppResult<Atlas> {
    let mut files: Vec<AtlasFile> = git::project_files(project)
        .map_err(not_a_repository)?
        .into_iter()
        .map(|path| {
            let bytes = std::fs::symlink_metadata(project.join(&path))
                .map(|meta| meta.len())
                .unwrap_or(0);
            AtlasFile { path, bytes }
        })
        .collect();
    files.sort_by(|a, b| a.path.cmp(&b.path));
    Ok(fit(files, cap))
}

/// The map is drawn from git's file list, so a plain folder has none to draw.
fn not_a_repository(error: AppError) -> AppError {
    match error {
        AppError::Internal(message) if message.contains("not a git repository") => {
            AppError::NotFound(
                "This folder isn't a git repository, so there is no map of it.".into(),
            )
        }
        other => other,
    }
}

fn dir_depth(path: &str) -> usize {
    path.matches('/').count()
}

/// The directory at `depth` (1 is top level) that holds `path`.
fn ancestor(path: &str, depth: usize) -> &str {
    let end = path
        .match_indices('/')
        .nth(depth - 1)
        .map_or(path.len(), |(at, _)| at);
    &path[..end]
}

/// Collapses the deepest directories first until the atlas fits, keeping every top-level one.
fn fit(files: Vec<AtlasFile>, cap: usize) -> Atlas {
    let deepest = files
        .iter()
        .map(|file| dir_depth(&file.path))
        .max()
        .unwrap_or(0);
    if files.len() <= cap || deepest == 0 {
        return Atlas {
            files,
            collapsed: Vec::new(),
        };
    }
    let mut kept = deepest - 1;
    while kept > 0 && entries_keeping(&files, kept) > cap {
        kept -= 1;
    }
    collapse(files, kept)
}

fn entries_keeping(files: &[AtlasFile], kept: usize) -> usize {
    let mut dirs = BTreeSet::new();
    let mut shown = 0;
    for file in files {
        if dir_depth(&file.path) > kept {
            dirs.insert(ancestor(&file.path, kept + 1));
        } else {
            shown += 1;
        }
    }
    shown + dirs.len()
}

/// Files nested deeper than `kept` directories fold into their directory at depth `kept + 1`.
fn collapse(files: Vec<AtlasFile>, kept: usize) -> Atlas {
    let mut shown = Vec::new();
    let mut folded: BTreeMap<String, (u64, u64)> = BTreeMap::new();
    for file in files {
        if dir_depth(&file.path) > kept {
            let sum = folded
                .entry(ancestor(&file.path, kept + 1).to_string())
                .or_default();
            sum.0 += 1;
            sum.1 += file.bytes;
        } else {
            shown.push(file);
        }
    }
    Atlas {
        files: shown,
        collapsed: folded
            .into_iter()
            .map(|(dir, (files, bytes))| AtlasCollapsed { dir, files, bytes })
            .collect(),
    }
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;
    use crate::git::test_repo::git_ok;

    fn write(root: &Path, path: &str, text: &str) {
        let target = root.join(path);
        fs::create_dir_all(target.parent().unwrap()).unwrap();
        fs::write(target, text).unwrap();
    }

    fn paths(atlas: &Atlas) -> Vec<&str> {
        atlas.files.iter().map(|file| file.path.as_str()).collect()
    }

    fn repo(files: &[&str]) -> tempfile::TempDir {
        let dir = tempfile::tempdir().unwrap();
        git_ok(dir.path(), &["init", "-q"]);
        for path in files {
            write(dir.path(), path, "x");
        }
        dir
    }

    #[test]
    fn says_a_plain_folder_has_no_map() {
        let dir = tempfile::tempdir().unwrap();
        write(dir.path(), "notes.md", "x");

        let error = atlas(dir.path(), MAX_ENTRIES).unwrap_err();

        assert!(matches!(error, AppError::NotFound(_)), "{error:?}");
    }

    #[test]
    fn lists_tracked_and_untracked_files_sorted_with_their_sizes() {
        let dir = tempfile::tempdir().unwrap();
        let root = dir.path();
        git_ok(root, &["init", "-q"]);
        write(root, "src/main.rs", "fn main() {}\n");
        write(root, "README.md", "hi");
        git_ok(root, &["add", "."]);
        git_ok(root, &["commit", "-q", "-m", "init"]);
        write(root, "notes/todo.md", "later");

        let found = atlas(root, MAX_ENTRIES).unwrap();

        assert_eq!(
            found.files,
            vec![
                AtlasFile {
                    path: "README.md".into(),
                    bytes: 2
                },
                AtlasFile {
                    path: "notes/todo.md".into(),
                    bytes: 5
                },
                AtlasFile {
                    path: "src/main.rs".into(),
                    bytes: 13
                },
            ]
        );
        assert!(found.collapsed.is_empty());
    }

    #[test]
    fn leaves_out_ignored_files() {
        let dir = repo(&["src/lib.rs", "target/debug/app"]);
        write(dir.path(), ".gitignore", "target/\n");

        let found = atlas(dir.path(), MAX_ENTRIES).unwrap();

        assert_eq!(paths(&found), vec![".gitignore", "src/lib.rs"]);
    }

    #[test]
    fn works_before_the_first_commit() {
        let dir = repo(&["a.txt"]);

        assert_eq!(
            paths(&atlas(dir.path(), MAX_ENTRIES).unwrap()),
            vec!["a.txt"]
        );
    }

    #[test]
    fn keeps_paths_with_spaces_and_unicode() {
        let dir = repo(&["docs/read me.md", "docs/café/menu.md"]);

        let found = atlas(dir.path(), MAX_ENTRIES).unwrap();

        assert_eq!(paths(&found), vec!["docs/café/menu.md", "docs/read me.md"]);
    }

    #[test]
    fn folds_the_deepest_directories_first_until_the_atlas_fits() {
        let dir = repo(&[
            "a/b/c/1.txt",
            "a/b/c/2.txt",
            "a/b/3.txt",
            "a/4.txt",
            "top.txt",
            "z/y/5.txt",
        ]);

        let found = atlas(dir.path(), 4).unwrap();

        assert_eq!(paths(&found), vec!["a/4.txt", "top.txt"]);
        assert_eq!(
            found.collapsed,
            vec![
                AtlasCollapsed {
                    dir: "a/b".into(),
                    files: 3,
                    bytes: 3
                },
                AtlasCollapsed {
                    dir: "z/y".into(),
                    files: 1,
                    bytes: 1
                },
            ]
        );
    }

    #[test]
    fn never_folds_past_the_top_level_directories() {
        let dir = repo(&["a/b/1.txt", "a/2.txt", "top.txt", "z/3.txt"]);

        let found = atlas(dir.path(), 1).unwrap();

        assert_eq!(paths(&found), vec!["top.txt"]);
        let dirs: Vec<&str> = found.collapsed.iter().map(|c| c.dir.as_str()).collect();
        assert_eq!(dirs, vec!["a", "z"]);
    }

    /// The real command on this checkout. Run it with
    /// `cargo test -- --ignored atlas_on_this_repo --nocapture`.
    #[test]
    #[ignore = "reads the working tree of this repository"]
    fn atlas_on_this_repo() {
        let root = Path::new(env!("CARGO_MANIFEST_DIR")).parent().unwrap();
        let started = std::time::Instant::now();

        let found =
            crate::commands::explain::explain_atlas(root.to_string_lossy().into_owned()).unwrap();

        let took = started.elapsed();
        let bytes: u64 = found.files.iter().map(|file| file.bytes).sum();
        println!(
            "atlas: {} files, {} collapsed, {bytes} bytes in {took:?}",
            found.files.len(),
            found.collapsed.len()
        );
        assert!(found
            .files
            .iter()
            .any(|file| file.path == "src-tauri/src/explain/atlas.rs"));
        assert!(found
            .files
            .windows(2)
            .all(|pair| pair[0].path < pair[1].path));
    }
}
