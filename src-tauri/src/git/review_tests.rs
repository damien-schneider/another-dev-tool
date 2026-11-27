use std::fs;
use std::os::unix::fs::PermissionsExt as _;
use std::path::{Path, PathBuf};
use std::process::Command;

use tempfile::{tempdir, TempDir};

use super::changes::{self, FileSide, FileStatus};
use super::review as git;
use super::test_repo::git_ok;
use crate::review::cancel::Cancel;

fn git_out(repo: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .unwrap();
    assert!(output.status.success(), "git {args:?} failed");
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

fn commit(repo: &Path, file: &str, text: &[u8], message: &str) {
    if let Some(parent) = repo.join(file).parent() {
        fs::create_dir_all(parent).unwrap();
    }
    fs::write(repo.join(file), text).unwrap();
    git_ok(repo, &["add", file]);
    git_ok(repo, &["commit", "-q", "-m", message]);
}

/// A bare "GitHub" holding PR #7: `feature-b`, stacked on `feature-a`, which moved on after
/// `feature-b` branched off. The user's clone has only `main`.
struct Fixture {
    _dir: TempDir,
    clone: PathBuf,
    git_dir: PathBuf,
    checkout: PathBuf,
    base: String,
    head: String,
}

fn fixture() -> Fixture {
    let dir = tempdir().unwrap();
    let work = dir.path().join("work");
    let github = dir.path().join("github.git");
    let clone = dir.path().join("clone");
    fs::create_dir(&work).unwrap();
    git_ok(&work, &["init", "-q", "-b", "main"]);
    commit(&work, "README.md", b"shop\n", "start");
    git_ok(&work, &["switch", "-q", "-c", "feature-a"]);
    commit(&work, "a.txt", b"from a\n", "a");
    git_ok(&work, &["switch", "-q", "-c", "feature-b"]);
    commit(&work, "b.txt", b"from b\n", "b");
    let head = git_out(&work, &["rev-parse", "HEAD"]);
    git_ok(&work, &["switch", "-q", "feature-a"]);
    commit(&work, "a2.txt", b"a moved on\n", "a again");
    let base = git_out(&work, &["rev-parse", "HEAD"]);
    git_ok(&work, &["switch", "-q", "main"]);

    let (work_path, github_path, clone_path) = (
        work.to_str().unwrap(),
        github.to_str().unwrap(),
        clone.to_str().unwrap(),
    );
    git_ok(dir.path(), &["clone", "-q", "--bare", work_path, github_path]);
    git_ok(&github, &["update-ref", "refs/pull/7/head", &head]);
    git_ok(&github, &["config", "uploadpack.allowAnySHA1InWant", "true"]);
    git_ok(
        dir.path(),
        &["clone", "-q", "--single-branch", "-b", "main", github_path, clone_path],
    );
    Fixture {
        git_dir: git::common_dir(&clone).unwrap(),
        checkout: dir.path().join("reviews/pr-7"),
        clone,
        base,
        head,
        _dir: dir,
    }
}

fn fetch(fixture: &Fixture) -> String {
    git::fetch_pull(
        &fixture.git_dir,
        "origin",
        7,
        &fixture.head,
        &fixture.base,
        &Cancel::default(),
    )
    .unwrap()
}

#[test]
fn fetching_a_pull_request_leaves_the_users_branch_index_fetch_head_and_hooks_alone() {
    let fixture = fixture();
    fs::write(fixture.clone.join("README.md"), "staged edit\n").unwrap();
    git_ok(&fixture.clone, &["add", "README.md"]);
    let marker = fixture.clone.join("hook-ran");
    let hook = fixture.git_dir.join("hooks/reference-transaction");
    fs::create_dir_all(hook.parent().unwrap()).unwrap();
    fs::write(&hook, format!("#!/bin/sh\ntouch '{}'\n", marker.display())).unwrap();
    fs::set_permissions(&hook, fs::Permissions::from_mode(0o755)).unwrap();
    git_ok(&fixture.clone, &["update-ref", "refs/hook-check", "HEAD"]);
    assert!(marker.exists(), "the hook must run for plain git");
    fs::remove_file(&marker).unwrap();

    let head = fetch(&fixture);
    git::add_worktree(&fixture.git_dir, &fixture.checkout, &head, &Cancel::default()).unwrap();

    assert_eq!(head, fixture.head);
    assert_eq!(
        git_out(&fixture.clone, &["symbolic-ref", "--short", "HEAD"]),
        "main"
    );
    assert_eq!(
        git_out(&fixture.clone, &["diff", "--cached", "--name-only"]),
        "README.md"
    );
    assert_eq!(
        git_out(&fixture.clone, &["for-each-ref", "--format=%(refname)", "refs/heads"]),
        "refs/heads/main"
    );
    assert!(!fixture.git_dir.join("FETCH_HEAD").exists());
    assert!(!marker.exists());
}

#[test]
fn a_stacked_pull_request_shows_only_its_own_changes() {
    let fixture = fixture();
    let head = fetch(&fixture);

    let merge_base = git::merge_base(&fixture.git_dir, &fixture.base, &head).unwrap();
    let files = changes::changed_files(&fixture.git_dir, &merge_base, &head).unwrap();

    let changed: Vec<_> = files
        .iter()
        .map(|file| (file.path.as_str(), file.status))
        .collect();
    assert_eq!(changed, [("b.txt", FileStatus::Added)]);
}

#[test]
fn the_checkout_is_detached_so_the_user_can_still_check_out_the_branch() {
    let fixture = fixture();
    let head = fetch(&fixture);

    git::add_worktree(&fixture.git_dir, &fixture.checkout, &head, &Cancel::default()).unwrap();
    git_ok(&fixture.clone, &["fetch", "-q", "origin", "feature-b:feature-b"]);
    git_ok(&fixture.clone, &["switch", "-q", "feature-b"]);

    assert_eq!(git_out(&fixture.checkout, &["rev-parse", "HEAD"]), head);
    assert!(fixture.checkout.join("b.txt").is_file());
}

/// A change with a rename, a binary, a deletion, an addition, a generated file and an image.
fn history() -> (TempDir, PathBuf) {
    let dir = tempdir().unwrap();
    let repo = dir.path();
    git_ok(repo, &["init", "-q", "-b", "main"]);
    fs::write(repo.join(".gitattributes"), "dist/** linguist-generated\n").unwrap();
    let notes: String = (1..=10).map(|n| format!("line {n}\n")).collect();
    fs::write(repo.join("notes.md"), &notes).unwrap();
    fs::write(repo.join("logo.bin"), [0u8, 1, 2, 255]).unwrap();
    fs::write(repo.join("old.txt"), "going away\n").unwrap();
    fs::create_dir(repo.join("dist")).unwrap();
    fs::write(repo.join("dist/app.js"), "built();\n").unwrap();
    git_ok(repo, &["add", "."]);
    git_ok(repo, &["commit", "-q", "-m", "start"]);
    git_ok(repo, &["tag", "from"]);

    git_ok(repo, &["mv", "notes.md", "guide.md"]);
    fs::write(repo.join("guide.md"), notes.replace("line 5", "line five")).unwrap();
    fs::write(repo.join("logo.bin"), [0u8, 3, 4, 255]).unwrap();
    fs::remove_file(repo.join("old.txt")).unwrap();
    fs::write(repo.join("new.txt"), "hello\n").unwrap();
    fs::write(repo.join("dist/app.js"), "built(again);\n").unwrap();
    fs::write(repo.join("pic.png"), b"\x89PNG\r\n\x1a\nfake").unwrap();
    git_ok(repo, &["add", "-A"]);
    git_ok(repo, &["commit", "-q", "-m", "change"]);
    let git_dir = repo.join(".git");
    (dir, git_dir)
}

#[test]
fn changed_files_name_renames_binaries_and_generated_files() {
    let (_dir, git_dir) = history();

    let files = changes::changed_files(&git_dir, "from", "HEAD").unwrap();

    let file = |path: &str| files.iter().find(|file| file.path == path).unwrap();
    let guide = file("guide.md");
    assert_eq!(guide.status, FileStatus::Renamed);
    assert_eq!(guide.old_path.as_deref(), Some("notes.md"));
    assert_eq!((guide.additions, guide.deletions), (1, 1));
    assert!(file("logo.bin").binary);
    assert_eq!(file("old.txt").status, FileStatus::Deleted);
    assert_eq!(file("new.txt").status, FileStatus::Added);
    assert!(file("dist/app.js").generated);
    assert!(!file("new.txt").generated);
}

#[test]
fn each_side_reads_as_text_an_image_binary_or_absent() {
    let (_dir, git_dir) = history();

    let sides =
        changes::read_sides(&git_dir, "HEAD", &["new.txt", "pic.png", "logo.bin", "old.txt"])
            .unwrap();

    assert_eq!(
        sides[0],
        FileSide::Text {
            text: "hello\n".into()
        }
    );
    assert!(matches!(&sides[1], FileSide::Image { media_type, .. } if media_type == "image/png"));
    assert_eq!(sides[2], FileSide::Binary { size: 4 });
    assert_eq!(sides[3], FileSide::Absent);
}
