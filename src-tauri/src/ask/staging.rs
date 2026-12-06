use std::fs;
use std::path::{Component, Path, PathBuf};

use serde::{Deserialize, Serialize};

use crate::error::AppResult;
use crate::scanner::hash::hash_bytes;

const MIRROR: &str = "library";
const CHANGES: &str = "changes.txt";

/// A library file the agent may change this turn, and the text its copy starts from.
#[derive(Debug, Clone)]
pub struct Editable {
    pub file_id: i64,
    pub path: PathBuf,
    pub content: String,
    pub open: bool,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "lowercase")]
pub enum Change {
    Edit,
    Create,
    Move,
    Delete,
}

/// A change the agent drafted, waiting for the user to save or dismiss it.
#[derive(Debug, Clone, PartialEq, Eq, Serialize, Deserialize)]
#[serde(rename_all = "camelCase")]
pub struct Proposal {
    pub kind: Change,
    /// None for a library file the index does not track, like a skill's reference.
    pub file_id: Option<i64>,
    pub path: String,
    /// Where a move lands.
    pub to: Option<String>,
    pub before: String,
    pub after: String,
    /// What the real file must still hash to for the change to land on it.
    pub hash: Option<String>,
}

impl Proposal {
    pub(super) fn edit(file_id: Option<i64>, path: &Path, before: String, after: String) -> Self {
        Self {
            kind: Change::Edit,
            file_id,
            path: path.to_string_lossy().into_owned(),
            to: None,
            hash: Some(hash_bytes(before.as_bytes())),
            before,
            after,
        }
    }
}

pub(super) struct Staged {
    pub(super) file: Editable,
    pub(super) copy: PathBuf,
}

impl Staged {
    pub(super) fn proposal(self) -> Option<Proposal> {
        let after = fs::read_to_string(&self.copy).ok()?;
        (after != self.file.content).then(|| {
            Proposal::edit(
                Some(self.file.file_id),
                &self.file.path,
                self.file.content,
                after,
            )
        })
    }
}

/// Folder must outlive restarts: agents file sessions by working directory, resuming needs the same one.
#[derive(Clone)]
pub struct Session {
    dir: PathBuf,
}

impl Session {
    pub fn open(dir: PathBuf) -> AppResult<Self> {
        fs::create_dir_all(&dir)?;
        Ok(Self { dir })
    }

    pub fn dir(&self) -> &Path {
        &self.dir
    }

    /// The agent's draft of the library: each file at its real path, under this folder.
    pub fn mirror(&self) -> PathBuf {
        self.dir.join(MIRROR)
    }

    /// Moves and deletes, one per line: a draft folder cannot say "this file is gone".
    pub fn changes(&self) -> PathBuf {
        self.dir.join(CHANGES)
    }

    pub fn draft_of(&self, path: &Path) -> PathBuf {
        self.mirror().join(path.strip_prefix("/").unwrap_or(path))
    }

    pub fn copy_of(&self, file: &Editable) -> PathBuf {
        self.draft_of(&file.path)
    }

    /// Starts from a clean draft, then lays back what the user has not settled
    /// yet: a leftover file would look like a change nobody asked for.
    pub(super) fn stage(
        &self,
        editable: Vec<Editable>,
        pending: &[Proposal],
    ) -> AppResult<Vec<Staged>> {
        self.clear()?;
        let pending: Vec<&Proposal> = pending
            .iter()
            .filter(|proposal| plain(Path::new(&proposal.path)))
            .collect();
        let drafted = |path: &Path| {
            pending.iter().find(|proposal| {
                matches!(proposal.kind, Change::Edit | Change::Create)
                    && Path::new(&proposal.path) == path
            })
        };
        let staged = editable
            .into_iter()
            .map(|file| {
                let copy = self.copy_of(&file);
                let content = drafted(&file.path).map_or(&file.content, |draft| &draft.after);
                write(&copy, content)?;
                Ok(Staged { file, copy })
            })
            .collect::<AppResult<Vec<_>>>()?;
        let mut lines = Vec::new();
        for proposal in pending {
            match (proposal.kind, &proposal.to) {
                (Change::Edit | Change::Create, _) => {
                    let draft = self.draft_of(Path::new(&proposal.path));
                    if !staged.iter().any(|staged| staged.copy == draft) {
                        write(&draft, &proposal.after)?;
                    }
                }
                (Change::Move, Some(to)) => lines.push(format!("move {} -> {to}", proposal.path)),
                (Change::Delete, _) => lines.push(format!("delete {}", proposal.path)),
                (Change::Move, None) => {}
            }
        }
        if !lines.is_empty() {
            fs::write(self.changes(), lines.join("\n") + "\n")?;
        }
        Ok(staged)
    }

    /// Numbered folders are where copies lived before the draft mirrored real paths.
    fn clear(&self) -> AppResult<()> {
        for entry in fs::read_dir(&self.dir)? {
            let entry = entry?;
            let name = entry.file_name();
            let name = name.to_str().unwrap_or_default();
            if name == CHANGES {
                fs::remove_file(entry.path())?;
            } else if (name == MIRROR || name.parse::<i64>().is_ok()) && entry.file_type()?.is_dir()
            {
                fs::remove_dir_all(entry.path())?;
            }
        }
        Ok(())
    }
}

/// Absolute and without `..`: anything else could name a place outside the folder it is joined to.
pub(super) fn plain(path: &Path) -> bool {
    path.is_absolute()
        && path
            .components()
            .all(|component| matches!(component, Component::RootDir | Component::Normal(_)))
}

fn write(path: &Path, content: &str) -> AppResult<()> {
    if let Some(folder) = path.parent() {
        fs::create_dir_all(folder)?;
    }
    fs::write(path, content)?;
    Ok(())
}
