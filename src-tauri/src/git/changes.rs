use std::collections::{HashMap, HashSet};
use std::path::Path;

use base64::Engine as _;
use serde::Serialize;

use super::review::{ok, ok_with_input, At};
use crate::error::AppResult;

const NO_OID: &str = "0000000000000000000000000000000000000000";
const SUBMODULE_MODE: &str = "160000";
const TEXT_LIMIT: u64 = 1024 * 1024;
const IMAGE_LIMIT: u64 = 5 * 1024 * 1024;
const BINARY_SNIFF: usize = 8000;

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub enum FileStatus {
    Added,
    Modified,
    Deleted,
    Renamed,
    Copied,
    TypeChanged,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct ChangedFile {
    pub path: String,
    pub old_path: Option<String>,
    pub status: FileStatus,
    pub additions: u32,
    pub deletions: u32,
    pub binary: bool,
    pub generated: bool,
    pub submodule: bool,
    pub old_mode: String,
    pub new_mode: String,
    /// The file's blob at the review's head; a new blob means its content changed.
    pub head_blob: Option<String>,
    pub viewed: bool,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Commit {
    pub sha: String,
    pub subject: String,
    pub author: String,
    pub date: String,
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(tag = "kind", rename_all = "camelCase", rename_all_fields = "camelCase")]
pub enum FileSide {
    Text { text: String },
    Image { media_type: String, base64: String },
    Binary { size: u64 },
    TooLarge { size: u64 },
    Absent,
    Submodule { oid: String },
}

pub fn changed_files(repo: &Path, from: &str, to: &str) -> AppResult<Vec<ChangedFile>> {
    let raw = ok(
        At::Repo(repo),
        &["diff", "--raw", "-z", "-M", "--no-abbrev", from, to],
    )?;
    let numstat = ok(
        At::Repo(repo),
        &["diff", "--numstat", "-z", "-M", "--no-ext-diff", "--no-textconv", from, to],
    )?;
    let mut files = parse_raw(&raw);
    let counts = parse_numstat(&numstat);
    let paths: Vec<&str> = files.iter().map(|file| file.path.as_str()).collect();
    let generated = generated(repo, to, &paths);
    for file in &mut files {
        if let Some(&(additions, deletions)) = counts.get(&file.path) {
            file.binary = additions.is_none();
            file.additions = additions.unwrap_or_default();
            file.deletions = deletions.unwrap_or_default();
        }
        file.generated = generated.contains(&file.path);
    }
    Ok(files)
}

fn parse_raw(out: &[u8]) -> Vec<ChangedFile> {
    let mut fields = out
        .split(|byte| *byte == 0)
        .map(|field| String::from_utf8_lossy(field).into_owned());
    let mut files = Vec::new();
    while let Some(meta) = fields.next() {
        let Some(meta) = meta.strip_prefix(':') else {
            continue;
        };
        let columns: Vec<&str> = meta.split(' ').collect();
        let [old_mode, new_mode, _, new_oid, status] = columns[..] else {
            break;
        };
        let letter = status.chars().next().unwrap_or('M');
        let Some(first) = fields.next() else { break };
        let (old_path, path) = if matches!(letter, 'R' | 'C') {
            let Some(path) = fields.next() else { break };
            (Some(first), path)
        } else {
            (None, first)
        };
        files.push(ChangedFile {
            path,
            old_path,
            status: match letter {
                'A' => FileStatus::Added,
                'D' => FileStatus::Deleted,
                'R' => FileStatus::Renamed,
                'C' => FileStatus::Copied,
                'T' => FileStatus::TypeChanged,
                _ => FileStatus::Modified,
            },
            additions: 0,
            deletions: 0,
            binary: false,
            generated: false,
            submodule: old_mode == SUBMODULE_MODE || new_mode == SUBMODULE_MODE,
            old_mode: old_mode.to_string(),
            new_mode: new_mode.to_string(),
            head_blob: (new_oid != NO_OID).then(|| new_oid.to_string()),
            viewed: false,
        });
    }
    files
}

/// Counts by new path; `None` marks a binary file.
fn parse_numstat(out: &[u8]) -> HashMap<String, (Option<u32>, Option<u32>)> {
    let mut fields = out
        .split(|byte| *byte == 0)
        .map(|field| String::from_utf8_lossy(field).into_owned());
    let mut counts = HashMap::new();
    while let Some(field) = fields.next() {
        let mut columns = field.splitn(3, '\t');
        let (Some(added), Some(deleted)) = (columns.next(), columns.next()) else {
            continue;
        };
        let path = match columns.next() {
            Some(path) if !path.is_empty() => path.to_string(),
            _ => {
                fields.next();
                let Some(path) = fields.next() else { break };
                path
            }
        };
        counts.insert(path, (added.parse().ok(), deleted.parse().ok()));
    }
    counts
}

/// Files the repository marks `linguist-generated`, read from the attributes at `rev`.
fn generated(repo: &Path, rev: &str, paths: &[&str]) -> HashSet<String> {
    if paths.is_empty() {
        return HashSet::new();
    }
    let input: Vec<u8> = paths
        .iter()
        .flat_map(|path| path.bytes().chain([0]))
        .collect();
    let source = format!("--source={rev}");
    let Ok(out) = ok_with_input(
        At::Repo(repo),
        &["check-attr", "-z", "--stdin", &source, "linguist-generated"],
        input,
    ) else {
        return HashSet::new();
    };
    let fields: Vec<String> = out
        .split(|byte| *byte == 0)
        .map(|field| String::from_utf8_lossy(field).into_owned())
        .collect();
    fields
        .chunks(3)
        .filter(|triple| matches!(triple, [_, _, value] if value == "set" || value == "true"))
        .map(|triple| triple[0].clone())
        .collect()
}

/// Blob ids of `paths` at `rev`, for paths that exist there.
pub fn blobs(repo: &Path, rev: &str, paths: &[&str]) -> AppResult<HashMap<String, String>> {
    Ok(entries(repo, rev, paths)?
        .into_iter()
        .filter(|(_, entry)| entry.kind == "blob")
        .map(|(path, entry)| (path, entry.oid))
        .collect())
}

pub fn commits(repo: &Path, from: &str, to: &str) -> AppResult<Vec<Commit>> {
    let range = format!("{from}..{to}");
    let out = ok(
        At::Repo(repo),
        &[
            "log",
            "--reverse",
            "--no-show-signature",
            "--format=%H%x1f%s%x1f%an%x1f%aI%x1e",
            &range,
        ],
    )?;
    Ok(String::from_utf8_lossy(&out)
        .split('\x1e')
        .filter_map(|record| {
            let mut fields = record.trim_start().split('\x1f');
            Some(Commit {
                sha: fields.next().filter(|sha| !sha.is_empty())?.to_string(),
                subject: fields.next()?.to_string(),
                author: fields.next()?.to_string(),
                date: fields.next()?.to_string(),
            })
        })
        .collect())
}

struct Entry {
    kind: String,
    oid: String,
    size: Option<u64>,
}

fn entries(repo: &Path, rev: &str, paths: &[&str]) -> AppResult<HashMap<String, Entry>> {
    if paths.is_empty() {
        return Ok(HashMap::new());
    }
    let mut args = vec!["ls-tree", "-l", "-z", rev, "--"];
    args.extend(paths);
    let out = ok(At::Repo(repo), &args)?;
    Ok(out
        .split(|byte| *byte == 0)
        .filter_map(|line| {
            let line = String::from_utf8_lossy(line);
            let (meta, path) = line.split_once('\t')?;
            let mut columns = meta.split_whitespace().skip(1);
            let kind = columns.next()?.to_string();
            let oid = columns.next()?.to_string();
            let size = columns.next().and_then(|size| size.parse().ok());
            Some((path.to_string(), Entry { kind, oid, size }))
        })
        .collect())
}

/// Each path as it is at `rev`, in the order asked.
pub fn read_sides(repo: &Path, rev: &str, paths: &[&str]) -> AppResult<Vec<FileSide>> {
    let found = entries(repo, rev, paths)?;
    let mut sides: Vec<Option<FileSide>> = Vec::with_capacity(paths.len());
    let mut wanted: Vec<(usize, &str)> = Vec::new();
    for (index, path) in paths.iter().enumerate() {
        sides.push(match found.get(*path) {
            None => Some(FileSide::Absent),
            Some(entry) if entry.kind == "commit" => Some(FileSide::Submodule {
                oid: entry.oid.clone(),
            }),
            Some(entry) => {
                let size = entry.size.unwrap_or_default();
                let limit = if image_type(path).is_some() {
                    IMAGE_LIMIT
                } else {
                    TEXT_LIMIT
                };
                if size > limit {
                    Some(FileSide::TooLarge { size })
                } else {
                    wanted.push((index, entry.oid.as_str()));
                    None
                }
            }
        });
    }
    let contents = read_blobs(repo, &wanted.iter().map(|(_, oid)| *oid).collect::<Vec<_>>())?;
    for ((index, _), bytes) in wanted.into_iter().zip(contents) {
        sides[index] = Some(side_of(paths[index], bytes));
    }
    Ok(sides
        .into_iter()
        .map(|side| side.unwrap_or(FileSide::Absent))
        .collect())
}

fn read_blobs(repo: &Path, oids: &[&str]) -> AppResult<Vec<Vec<u8>>> {
    if oids.is_empty() {
        return Ok(Vec::new());
    }
    let input = oids.join("\n").into_bytes();
    let out = ok_with_input(At::Repo(repo), &["cat-file", "--batch"], input)?;
    let mut blobs = Vec::with_capacity(oids.len());
    let mut rest = out.as_slice();
    while let Some(end) = rest.iter().position(|byte| *byte == b'\n') {
        let header = String::from_utf8_lossy(&rest[..end]).into_owned();
        rest = &rest[end + 1..];
        let size = header
            .rsplit(' ')
            .next()
            .and_then(|size| size.parse::<usize>().ok());
        match size {
            Some(size) if !header.ends_with("missing") && size <= rest.len() => {
                blobs.push(rest[..size].to_vec());
                rest = rest.get(size + 1..).unwrap_or_default();
            }
            _ => blobs.push(Vec::new()),
        }
    }
    Ok(blobs)
}

fn side_of(path: &str, bytes: Vec<u8>) -> FileSide {
    let size = bytes.len() as u64;
    if let Some(media_type) = image_type(path) {
        return FileSide::Image {
            media_type: media_type.to_string(),
            base64: base64::engine::general_purpose::STANDARD.encode(&bytes),
        };
    }
    if bytes[..bytes.len().min(BINARY_SNIFF)].contains(&0) {
        return FileSide::Binary { size };
    }
    match String::from_utf8(bytes) {
        Ok(text) => FileSide::Text { text },
        Err(_) => FileSide::Binary { size },
    }
}

fn image_type(path: &str) -> Option<&'static str> {
    let extension = Path::new(path)
        .extension()?
        .to_str()?
        .to_ascii_lowercase();
    Some(match extension.as_str() {
        "png" => "image/png",
        "jpg" | "jpeg" => "image/jpeg",
        "gif" => "image/gif",
        "webp" => "image/webp",
        "avif" => "image/avif",
        "bmp" => "image/bmp",
        "ico" => "image/x-icon",
        _ => return None,
    })
}
