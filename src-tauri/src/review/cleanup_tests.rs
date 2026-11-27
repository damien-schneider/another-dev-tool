use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;

use tempfile::{tempdir, TempDir};

use super::cancel::Cancel;
use super::cleanup::{Sweep, TTL_MS};
use super::key::PrKey;
use super::Reviews;
use crate::db::reviews_repo::{self, Prepared, Review};
use crate::db::{explain_repo, Db};
use crate::git::review as git;
use crate::git::test_repo::git_ok;

fn git_out(repo: &Path, args: &[&str]) -> String {
    let output = Command::new("git")
        .arg("-C")
        .arg(repo)
        .args(args)
        .output()
        .unwrap();
    String::from_utf8(output.stdout).unwrap().trim().to_string()
}

struct Setup {
    dir: TempDir,
    db: Db,
    reviews: Reviews,
    clone: PathBuf,
    git_dir: PathBuf,
}

fn setup() -> Setup {
    let dir = tempdir().unwrap();
    let clone = dir.path().join("clone");
    fs::create_dir(&clone).unwrap();
    git_ok(&clone, &["init", "-q", "-b", "main"]);
    fs::write(clone.join("README.md"), "shop\n").unwrap();
    git_ok(&clone, &["add", "README.md"]);
    git_ok(&clone, &["commit", "-q", "-m", "start"]);
    Setup {
        db: Db::open_in_memory().unwrap(),
        reviews: Reviews::new(dir.path().join("reviews")),
        git_dir: git::common_dir(&clone).unwrap(),
        clone,
        dir,
    }
}

fn key(repo: &str, number: u32) -> PrKey {
    PrKey {
        host: "github.com".into(),
        owner: "acme".into(),
        repo: repo.into(),
        number,
    }
}

impl Setup {
    fn sweep(&self, answering: bool) -> Sweep<'_> {
        Sweep {
            db: &self.db,
            reviews: &self.reviews,
            claude_dir: Some(self.dir.path().join("claude")),
            answering,
        }
    }

    /// A prepared review of `key`, last opened at `opened_at`, checked out from `source`.
    fn review(&self, key: &PrKey, source: &Path, opened_at: i64) -> Review {
        let checkout = key.checkout_dir(self.reviews.root());
        let head = git_out(source, &["rev-parse", "HEAD"]);
        git_ok(source, &["update-ref", &git::pr_ref(key.number, "head"), &head]);
        git::add_worktree(source, &checkout, &head, &Cancel::default()).unwrap();
        let source = source.to_string_lossy();
        self.db
            .with_conn(|conn| {
                let id = reviews_repo::upsert(conn, key, &checkout.to_string_lossy(), opened_at)?;
                reviews_repo::set_prepared(
                    conn,
                    id,
                    &Prepared {
                        source_dir: &source,
                        head: &head,
                        base: &head,
                        base_ref: "main",
                        merge_base: &head,
                    },
                )?;
                reviews_repo::get(conn, id)
            })
            .unwrap()
            .unwrap()
    }

    fn row(&self, id: i64) -> Option<Review> {
        self.db.with_conn(|conn| reviews_repo::get(conn, id)).unwrap()
    }
}

#[test]
fn a_review_is_deleted_a_day_after_it_was_last_seen() {
    let setup = setup();
    let review = setup.review(&key("shop", 7), &setup.git_dir, 0);
    let conversation = uuid::Uuid::new_v4().to_string();
    setup
        .db
        .with_conn(|conn| explain_repo::insert(conn, &conversation, &review.checkout_dir, "Why?", 0))
        .unwrap();
    let projects = setup.dir.path().join("claude/projects");
    let session_dir = projects.join("-reviews-pr-7");
    fs::create_dir_all(&session_dir).unwrap();
    fs::write(session_dir.join(format!("{conversation}.jsonl")), "{}").unwrap();
    let unrelated = projects.join("-code-shop/other.jsonl");
    fs::create_dir_all(unrelated.parent().unwrap()).unwrap();
    fs::write(&unrelated, "{}").unwrap();

    setup.sweep(false).run(TTL_MS + 1).unwrap();

    assert!(!Path::new(&review.checkout_dir).exists());
    assert!(!git_out(&setup.clone, &["worktree", "list"]).contains("pr-7"));
    assert_eq!(
        git_out(&setup.clone, &["for-each-ref", "refs/adt"]),
        ""
    );
    assert!(setup.row(review.id).is_none());
    let left = setup
        .db
        .with_conn(|conn| explain_repo::get(conn, &conversation))
        .unwrap();
    assert!(left.is_none());
    assert!(!session_dir.exists());
    assert!(unrelated.exists());
}

#[test]
fn a_review_seen_recently_or_answering_is_kept() {
    let setup = setup();
    let review = setup.review(&key("shop", 7), &setup.git_dir, 1_000);

    setup.sweep(false).run(1_000 + TTL_MS - 1).unwrap();
    setup.sweep(true).run(1_000 + TTL_MS + 1).unwrap();

    assert!(Path::new(&review.checkout_dir).join("README.md").is_file());
    assert!(setup.row(review.id).is_some());
}

#[test]
fn a_checkout_with_edits_is_held_not_deleted() {
    let setup = setup();
    let review = setup.review(&key("shop", 7), &setup.git_dir, 0);
    let edited = Path::new(&review.checkout_dir).join("README.md");
    fs::write(&edited, "the agent was here\n").unwrap();

    setup.sweep(false).run(TTL_MS + 1).unwrap();

    assert_eq!(fs::read_to_string(&edited).unwrap(), "the agent was here\n");
    assert!(setup.row(review.id).is_some_and(|review| review.held));
}

#[test]
fn a_light_copy_goes_when_no_review_uses_it() {
    let setup = setup();
    let unused = key("lib", 1).light_dir(setup.reviews.root());
    let used = key("app", 2).light_dir(setup.reviews.root());
    for copy in [&unused, &used] {
        git_ok(
            setup.dir.path(),
            &[
                "clone",
                "-q",
                "--bare",
                setup.clone.to_str().unwrap(),
                copy.to_str().unwrap(),
            ],
        );
    }
    let review = setup.review(&key("app", 2), &used, 0);

    setup.sweep(false).run(1).unwrap();

    assert!(!unused.exists());
    assert!(!unused.parent().unwrap().exists());
    assert!(used.is_dir());
    assert!(Path::new(&review.checkout_dir).is_dir());
}

#[test]
fn a_leftover_folder_without_a_review_is_removed() {
    let setup = setup();
    let orphan = key("shop", 9).checkout_dir(setup.reviews.root());
    let head = git_out(&setup.clone, &["rev-parse", "HEAD"]);
    git::add_worktree(&setup.git_dir, &orphan, &head, &Cancel::default()).unwrap();

    setup.sweep(false).run(1).unwrap();

    assert!(!orphan.exists());
    assert!(!git_out(&setup.clone, &["worktree", "list"]).contains("pr-9"));
}
