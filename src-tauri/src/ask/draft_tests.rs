use std::fs;
use std::path::{Path, PathBuf};

use super::*;
use crate::scanner::hash::hash_bytes;

struct Library {
    _root: tempfile::TempDir,
    root: PathBuf,
    session: Session,
}

impl Library {
    fn file(&self, relative: &str, content: &str) -> PathBuf {
        let path = self.root.join(relative);
        fs::create_dir_all(path.parent().unwrap()).unwrap();
        fs::write(&path, content).unwrap();
        path
    }

    fn draft(&self, real: &Path, content: &str) {
        let draft = self.session.draft_of(real);
        fs::create_dir_all(draft.parent().unwrap()).unwrap();
        fs::write(draft, content).unwrap();
    }

    fn list(&self, lines: &str) {
        fs::write(self.session.changes(), lines).unwrap();
    }

    fn turn(
        &self,
        editable: Vec<Editable>,
        pending: Vec<Proposal>,
        act: impl FnOnce(),
    ) -> Vec<Proposal> {
        let runtime = AgentRuntime::default();
        runtime
            .claim(&self.session, editable, vec![self.root.clone()], pending)
            .unwrap();
        act();
        runtime.finish().proposals
    }
}

fn library() -> Library {
    let root = tempfile::tempdir().unwrap();
    let library = root.path().canonicalize().unwrap().join("Github");
    fs::create_dir(&library).unwrap();
    let session = Session::open(root.path().join("scratch")).unwrap();
    Library {
        _root: root,
        root: library,
        session,
    }
}

fn holds(folder: &Path, name: &str) -> bool {
    fs::read_dir(folder).unwrap().flatten().any(|entry| {
        entry.file_name() == name || (entry.path().is_dir() && holds(&entry.path(), name))
    })
}

fn text(path: &Path) -> String {
    path.to_string_lossy().into_owned()
}

fn shown(proposals: &[Proposal]) -> Vec<(Change, String, Option<String>)> {
    proposals
        .iter()
        .map(|proposal| (proposal.kind, proposal.path.clone(), proposal.to.clone()))
        .collect()
}

#[test]
fn a_library_file_written_to_its_draft_is_proposed_against_the_real_file_once() {
    let at = library();
    let smells = at.file("skills/code-quality/smells.md", "# Smells");

    let first = at.turn(vec![], vec![], || at.draft(&smells, "# Smells\n- overflow"));
    let next = at.turn(vec![], vec![], || {});

    assert_eq!(
        first,
        [Proposal {
            kind: Change::Edit,
            file_id: None,
            path: text(&smells),
            to: None,
            before: "# Smells".into(),
            after: "# Smells\n- overflow".into(),
            hash: Some(hash_bytes(b"# Smells")),
        }]
    );
    assert!(next.is_empty());
}

#[test]
fn a_file_drafted_where_none_exists_is_proposed_as_new_but_only_inside_the_library() {
    let at = library();
    let outside = at.root.parent().unwrap().join("elsewhere/new.md");
    let created = at.root.join("skills/code-quality/references/css.md");

    let proposals = at.turn(vec![], vec![], || {
        at.draft(&created, "# CSS");
        at.draft(&outside, "# Outside");
    });

    assert_eq!(
        proposals,
        [Proposal {
            kind: Change::Create,
            file_id: None,
            path: text(&created),
            to: None,
            before: String::new(),
            after: "# CSS".into(),
            hash: None,
        }]
    );
}

#[test]
fn listed_moves_and_deletes_become_suggestions_a_file_delete_showing_what_goes() {
    let at = library();
    let old = at.file("skills/a/references/old.md", "# Old");
    let gone = at.file("skills/a/notes.md", "# Notes");
    at.file("skills/b/SKILL.md", "# B");
    let renamed = at.root.join("skills/a/references/new.md");

    let proposals = at.turn(vec![], vec![], || {
        at.list(&format!(
            "move {old} -> {renamed}\nmove {b} -> {c}\ndelete {gone}\ndelete {b2}\n",
            old = old.display(),
            renamed = renamed.display(),
            b = at.root.join("skills/b").display(),
            c = at.root.join("skills/c").display(),
            gone = gone.display(),
            b2 = at.root.join("skills/b").display(),
        ));
    });

    assert_eq!(
        shown(&proposals),
        [
            (Change::Move, text(&old), Some(text(&renamed))),
            (
                Change::Move,
                text(&at.root.join("skills/b")),
                Some(text(&at.root.join("skills/c")))
            ),
            (Change::Delete, text(&gone), None),
            (Change::Delete, text(&at.root.join("skills/b")), None),
        ]
    );
    assert_eq!(proposals[2].before, "# Notes");
    assert_eq!(proposals[2].hash, Some(hash_bytes(b"# Notes")));
    assert_eq!(proposals[3].hash, None);
}

#[test]
fn a_move_or_delete_that_could_not_land_inside_the_library_is_left_out() {
    let at = library();
    let a = at.file("a.md", "# A");
    let b = at.file("b.md", "# B");
    let outside = at.root.parent().unwrap().join("secret.md");
    fs::write(&outside, "secret").unwrap();

    let proposals = at.turn(vec![], vec![], || {
        at.list(&format!(
            "move {a} -> {b}\nmove {missing} -> {c}\nmove {a} -> {out}\ndelete {outside}\n\
delete {root}\ndelete {climbing}\nrename {a} -> {c}\ndelete {a}\ndelete {a}\n",
            a = a.display(),
            b = b.display(),
            c = at.root.join("c.md").display(),
            missing = at.root.join("missing.md").display(),
            out = at.root.parent().unwrap().join("out.md").display(),
            outside = outside.display(),
            root = at.root.display(),
            climbing = at.root.join("x/../../secret.md").display(),
        ));
    });

    assert_eq!(shown(&proposals), [(Change::Delete, text(&a), None)]);
}

#[test]
fn an_unsaved_suggestion_comes_back_next_turn_against_the_base_it_was_first_shown_on() {
    let at = library();
    let skill = at.file("skills/a/SKILL.md", "# A");
    let moved = at.file("skills/a/old.md", "# Old");
    let first = at.turn(vec![], vec![], || {
        at.draft(&skill, "# A, sharper");
        at.draft(&at.root.join("skills/a/new.md"), "# New");
        at.list(&format!(
            "move {} -> {}\n",
            moved.display(),
            at.root.join("skills/a/renamed.md").display()
        ));
    });
    fs::write(&skill, "# A, edited by hand meanwhile").unwrap();

    let next = at.turn(vec![], first.clone(), || {});

    assert_eq!(next, first);
}

#[test]
fn an_earlier_edit_the_agent_takes_back_is_no_longer_suggested() {
    let at = library();
    let skill = at.file("skills/a/SKILL.md", "# A");
    let first = at.turn(vec![], vec![], || at.draft(&skill, "# A, sharper"));

    let next = at.turn(vec![], first, || at.draft(&skill, "# A"));

    assert!(next.is_empty());
}

#[test]
fn a_listed_draft_starts_from_its_unsaved_suggestion_and_a_climbing_path_is_never_written() {
    let at = library();
    let skill = at.file("skills/a/SKILL.md", "# A");
    let listed = Editable {
        file_id: 4,
        path: skill.clone(),
        content: "# A".into(),
        open: false,
    };
    let first = at.turn(vec![listed.clone()], vec![], || {
        at.draft(&skill, "# A, sharper");
    });
    let climbing = Proposal {
        path: format!("{}/../../escaped.md", at.root.display()),
        kind: Change::Create,
        ..first[0].clone()
    };

    let mut seen = String::new();
    at.turn(
        vec![listed.clone()],
        [first, vec![climbing]].concat(),
        || {
            seen = fs::read_to_string(at.session.copy_of(&listed)).unwrap();
        },
    );

    assert_eq!(seen, "# A, sharper");
    assert!(!holds(at._root.path(), "escaped.md"));
}
