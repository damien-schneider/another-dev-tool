use std::fs;
use std::path::{Path, PathBuf};

use super::staging::{plain, Change, Proposal, Session, Staged};
use crate::acp;
use crate::scanner::hash::hash_bytes;

/// Everything the draft holds that differs from the library. A change carried
/// over from an earlier turn keeps the base it was first shown against, so a
/// file edited on disk since is caught when saved instead of silently reverted.
pub(super) fn review(
    session: &Session,
    staged: Vec<Staged>,
    library: &[PathBuf],
    pending: &[Proposal],
) -> Vec<Proposal> {
    let library: Vec<PathBuf> = library
        .iter()
        .filter_map(|root| root.canonicalize().ok())
        .collect();
    let copies: Vec<PathBuf> = staged.iter().map(|staged| staged.copy.clone()).collect();
    let open = staged
        .iter()
        .find(|staged| staged.file.open)
        .map(|staged| staged.file.path.to_string_lossy().into_owned());
    let mut proposals: Vec<Proposal> = staged.into_iter().filter_map(Staged::proposal).collect();
    proposals.extend(drafted(session, &library, &copies));
    proposals.extend(listed(session, &library));
    proposals
        .into_iter()
        .filter_map(|proposal| carried(proposal, pending, open.as_deref()))
        .collect()
}

fn carried(mut proposal: Proposal, pending: &[Proposal], open: Option<&str>) -> Option<Proposal> {
    let earlier = pending.iter().find(|earlier| {
        earlier.kind == Change::Edit
            && proposal.kind == Change::Edit
            && earlier.path == proposal.path
            && open != Some(proposal.path.as_str())
    });
    if let Some(earlier) = earlier {
        proposal.before.clone_from(&earlier.before);
        proposal.hash.clone_from(&earlier.hash);
    }
    (proposal.kind != Change::Edit || proposal.after != proposal.before).then_some(proposal)
}

fn drafted(session: &Session, library: &[PathBuf], copies: &[PathBuf]) -> Vec<Proposal> {
    let mirror = session.mirror();
    files_under(&mirror)
        .into_iter()
        .filter(|draft| !copies.contains(draft))
        .filter_map(|draft| {
            let real = Path::new("/").join(draft.strip_prefix(&mirror).ok()?);
            if !inside(&real, library) {
                return None;
            }
            let after = fs::read_to_string(&draft).ok()?;
            match fs::symlink_metadata(&real) {
                Err(_) => Some(Proposal {
                    kind: Change::Create,
                    file_id: None,
                    path: real.to_string_lossy().into_owned(),
                    to: None,
                    before: String::new(),
                    after,
                    hash: None,
                }),
                Ok(_) if real.is_file() => {
                    let before = fs::read_to_string(&real).ok()?;
                    (after != before).then(|| Proposal::edit(None, &real, before, after))
                }
                Ok(_) => None,
            }
        })
        .collect()
}

fn listed(session: &Session, library: &[PathBuf]) -> Vec<Proposal> {
    let Ok(text) = fs::read_to_string(session.changes()) else {
        return Vec::new();
    };
    let mut proposals: Vec<Proposal> = Vec::new();
    for line in text.lines().map(str::trim) {
        let proposal = if let Some(rest) = line.strip_prefix("move ") {
            rest.split_once(" -> ")
                .and_then(|(from, to)| moved(Path::new(from.trim()), Path::new(to.trim()), library))
        } else if let Some(path) = line.strip_prefix("delete ") {
            deleted(Path::new(path.trim()), library)
        } else {
            None
        };
        if let Some(proposal) = proposal.filter(|proposal| !proposals.contains(proposal)) {
            proposals.push(proposal);
        }
    }
    proposals
}

fn moved(from: &Path, to: &Path, library: &[PathBuf]) -> Option<Proposal> {
    let fits = existing(from, library)
        && plain(to)
        && fs::symlink_metadata(to).is_err()
        && inside(to, library);
    fits.then(|| Proposal {
        kind: Change::Move,
        file_id: None,
        path: from.to_string_lossy().into_owned(),
        to: Some(to.to_string_lossy().into_owned()),
        before: String::new(),
        after: String::new(),
        hash: None,
    })
}

/// A file shows what goes and must still hold it when the delete is saved;
/// a folder goes whole, as the Trash takes it.
fn deleted(path: &Path, library: &[PathBuf]) -> Option<Proposal> {
    if !existing(path, library) {
        return None;
    }
    let (before, hash) = if path.is_file() {
        let bytes = fs::read(path).ok()?;
        (
            String::from_utf8(bytes.clone()).unwrap_or_default(),
            Some(hash_bytes(&bytes)),
        )
    } else {
        (String::new(), None)
    };
    Some(Proposal {
        kind: Change::Delete,
        file_id: None,
        path: path.to_string_lossy().into_owned(),
        to: None,
        before,
        after: String::new(),
        hash,
    })
}

/// A library folder itself is never moved or deleted: the user picked it in Settings.
fn existing(path: &Path, library: &[PathBuf]) -> bool {
    plain(path)
        && fs::symlink_metadata(path).is_ok()
        && inside(path, library)
        && !library.contains(&acp::real(path))
}

fn inside(path: &Path, library: &[PathBuf]) -> bool {
    plain(path) && {
        let resolved = acp::real(path);
        library.iter().any(|root| resolved.starts_with(root))
    }
}

/// Symlinks are skipped: a draft has to be a file the agent wrote here.
fn files_under(folder: &Path) -> Vec<PathBuf> {
    let Ok(entries) = fs::read_dir(folder) else {
        return Vec::new();
    };
    let mut files: Vec<PathBuf> = entries
        .flatten()
        .flat_map(|entry| match entry.file_type() {
            Ok(kind) if kind.is_dir() => files_under(&entry.path()),
            Ok(kind) if kind.is_file() => vec![entry.path()],
            _ => Vec::new(),
        })
        .collect();
    files.sort();
    files
}
