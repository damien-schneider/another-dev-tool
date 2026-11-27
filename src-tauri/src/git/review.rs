use std::io::Write as _;
use std::path::{Path, PathBuf};
use std::process::{Command, Output, Stdio};

use crate::error::{AppError, AppResult};
use crate::review::cancel::Cancel;

/// Fetching and checking out inside someone's clone must not run their hooks, kick off a gc,
/// smudge LFS files, or hang on a stalled network.
const GUARDS: [&str; 12] = [
    "-c",
    "gc.auto=0",
    "-c",
    "maintenance.auto=false",
    "-c",
    "core.hooksPath=/dev/null",
    "-c",
    "core.fsmonitor=false",
    "-c",
    "http.lowSpeedLimit=1000",
    "-c",
    "http.lowSpeedTime=30",
];

#[derive(Debug, Clone, Copy)]
pub enum At<'a> {
    /// A git directory: a clone's `.git`, its common dir, or a bare light copy.
    Repo(&'a Path),
    Checkout(&'a Path),
}

fn command(at: At<'_>) -> Command {
    let mut command = Command::new("git");
    command
        .env("LC_ALL", "C")
        .env("GIT_TERMINAL_PROMPT", "0")
        .env("GIT_LFS_SKIP_SMUDGE", "1")
        .args(["--no-optional-locks", "-c", "core.quotepath=off"])
        .args(GUARDS);
    match at {
        At::Repo(dir) => command.arg("--git-dir").arg(dir),
        At::Checkout(dir) => command.arg("-C").arg(dir),
    };
    command
}

fn output(at: At<'_>, args: &[&str]) -> AppResult<Output> {
    command(at)
        .args(args)
        .output()
        .map_err(|err| AppError::internal(format!("git could not run: {err}")))
}

fn checked(output: Output) -> AppResult<Vec<u8>> {
    if output.status.success() {
        Ok(output.stdout)
    } else {
        Err(AppError::internal(
            String::from_utf8_lossy(&output.stderr).trim(),
        ))
    }
}

pub(super) fn ok(at: At<'_>, args: &[&str]) -> AppResult<Vec<u8>> {
    checked(output(at, args)?)
}

fn ok_cancellable(at: At<'_>, args: &[&str], cancel: &Cancel) -> AppResult<Vec<u8>> {
    checked(cancel.output(command(at).args(args))?)
}

pub(super) fn ok_with_input(at: At<'_>, args: &[&str], input: Vec<u8>) -> AppResult<Vec<u8>> {
    let mut child = command(at)
        .args(args)
        .stdin(Stdio::piped())
        .stdout(Stdio::piped())
        .stderr(Stdio::piped())
        .spawn()?;
    let mut stdin = child
        .stdin
        .take()
        .ok_or_else(|| AppError::internal("git stdin was not captured"))?;
    let writer = std::thread::spawn(move || stdin.write_all(&input));
    let output = child.wait_with_output()?;
    let _ = writer.join();
    checked(output)
}

fn text(bytes: Vec<u8>) -> String {
    String::from_utf8_lossy(&bytes).trim().to_string()
}

pub fn pr_ref(number: u32, side: &str) -> String {
    format!("refs/adt/pr/{number}/{side}")
}

pub fn commit_of(repo: &Path, rev: &str) -> Option<String> {
    let found = output(
        At::Repo(repo),
        &["rev-parse", "--verify", "--quiet", &format!("{rev}^{{commit}}")],
    )
    .ok()
    .filter(|output| output.status.success())?;
    Some(text(found.stdout))
}

/// The git directory that owns `dir`: its `.git`, the common dir of a linked worktree, or `dir`
/// itself when it is a bare repository.
pub fn common_dir(dir: &Path) -> Option<PathBuf> {
    let dot_git = dir.join(".git");
    let git_dir = if dot_git.is_dir() {
        dot_git
    } else if dot_git.is_file() {
        let pointer = std::fs::read_to_string(&dot_git).ok()?;
        dir.join(pointer.strip_prefix("gitdir:")?.trim())
    } else if dir.join("HEAD").is_file() && dir.join("objects").is_dir() {
        dir.to_path_buf()
    } else {
        return None;
    };
    let common = match std::fs::read_to_string(git_dir.join("commondir")) {
        Ok(relative) => git_dir.join(relative.trim()),
        Err(_) => git_dir,
    };
    common.canonicalize().ok()
}

/// Brings the PR head and its base commit into the repository under `refs/adt/pr/N/`, leaving
/// branches, `FETCH_HEAD` and tags alone. Commits already present are not fetched again.
pub fn fetch_pull(
    repo: &Path,
    remote: &str,
    number: u32,
    head_oid: &str,
    base_oid: &str,
    cancel: &Cancel,
) -> AppResult<String> {
    let head_ref = pr_ref(number, "head");
    let base_ref = pr_ref(number, "base");
    let mut refspecs = Vec::new();
    if commit_of(repo, &head_ref).as_deref() != Some(head_oid) {
        refspecs.push(format!("+refs/pull/{number}/head:{head_ref}"));
    }
    if commit_of(repo, base_oid).is_some() {
        ok(At::Repo(repo), &["update-ref", &base_ref, base_oid])?;
    } else {
        refspecs.push(format!("+{base_oid}:{base_ref}"));
    }
    if !refspecs.is_empty() {
        let mut args = vec![
            "fetch",
            "--no-write-fetch-head",
            "--no-tags",
            "--no-recurse-submodules",
            "--quiet",
            remote,
        ];
        args.extend(refspecs.iter().map(String::as_str));
        ok_cancellable(At::Repo(repo), &args, cancel)?;
    }
    commit_of(repo, &head_ref)
        .ok_or_else(|| AppError::internal("The pull request's commits didn't arrive."))
}

pub fn merge_base(repo: &Path, base: &str, head: &str) -> AppResult<String> {
    ok(At::Repo(repo), &["merge-base", base, head])
        .map(text)
        .map_err(|_| AppError::internal("This pull request shares no history with its base."))
}

pub fn add_worktree(repo: &Path, checkout: &Path, head: &str, cancel: &Cancel) -> AppResult<()> {
    ok(At::Repo(repo), &["worktree", "prune"])?;
    if let Some(parent) = checkout.parent() {
        std::fs::create_dir_all(parent)?;
    }
    let target = checkout.to_string_lossy();
    ok_cancellable(
        At::Repo(repo),
        &["worktree", "add", "--detach", "--quiet", &target, head],
        cancel,
    )
    .map(|_| ())
}

pub fn move_head(checkout: &Path, head: &str, cancel: &Cancel) -> AppResult<()> {
    ok_cancellable(
        At::Checkout(checkout),
        &["checkout", "--detach", "--quiet", head],
        cancel,
    )
    .map(|_| ())
}

/// Edits to tracked files; new untracked files go with the checkout.
pub fn is_dirty(checkout: &Path) -> AppResult<bool> {
    ok(
        At::Checkout(checkout),
        &["status", "--porcelain", "--untracked-files=no"],
    )
    .map(|status| !status.is_empty())
}

pub fn discard(checkout: &Path) -> AppResult<()> {
    ok(At::Checkout(checkout), &["reset", "--hard", "--quiet"]).map(|_| ())
}

/// Unregisters the checkout from its repository and deletes the folder, whichever still exists.
pub fn remove_worktree(checkout: &Path, source: Option<&Path>) -> AppResult<()> {
    let repo = common_dir(checkout)
        .filter(|_| checkout.join(".git").is_file())
        .or_else(|| source.filter(|dir| dir.is_dir()).map(Path::to_path_buf));
    if checkout.exists() {
        let target = checkout.to_string_lossy();
        let removed = repo.as_deref().is_some_and(|repo| {
            output(
                At::Repo(repo),
                &["worktree", "remove", "--force", "--force", &target],
            )
            .is_ok_and(|output| output.status.success())
        });
        if !removed && checkout.exists() {
            std::fs::remove_dir_all(checkout)?;
        }
    }
    if let Some(repo) = repo {
        let _ = output(At::Repo(&repo), &["worktree", "prune"]);
    }
    Ok(())
}

pub fn drop_refs(repo: &Path, number: u32) -> AppResult<()> {
    let prefix = format!("refs/adt/pr/{number}/");
    let listed = ok(
        At::Repo(repo),
        &["for-each-ref", "--format=%(refname)", &prefix],
    )?;
    for name in text(listed).lines().filter(|name| !name.is_empty()) {
        ok(At::Repo(repo), &["update-ref", "-d", name])?;
    }
    Ok(())
}

/// Lets the light copy fetch file contents later, private repositories included, with the
/// credentials `gh` already holds.
pub fn use_gh_credentials(repo: &Path, gh: &Path) -> AppResult<()> {
    let helper = format!("!'{}' auth git-credential", gh.display());
    ok(
        At::Repo(repo),
        &["config", "--local", "--replace-all", "credential.helper", ""],
    )?;
    ok(
        At::Repo(repo),
        &["config", "--local", "--add", "credential.helper", &helper],
    )
    .map(|_| ())
}
