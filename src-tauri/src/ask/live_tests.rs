use std::fs;
use std::path::{Path, PathBuf};

use super::{turn, AgentRuntime, Change, Editable, Outcome, Pinned, Proposal, Session};
use crate::acp::{self, Catalog};
use crate::agent::answer::ToolState;
use crate::agent::{Answer, Part, Prompt, Requested};

const AGENTS: [&str; 2] = ["claude-acp", "codex-acp"];

fn prompt(text: &str) -> Prompt {
    Prompt {
        text: text.into(),
        images: vec![],
        references: vec![],
        selection: None,
    }
}

fn note(root: &Path, agent: &str) -> Session {
    Session::open(root.join(agent)).unwrap()
}

fn file(file_id: i64, path: &str, content: &str, open: bool) -> Editable {
    Editable {
        file_id,
        path: path.into(),
        content: content.into(),
        open,
    }
}

fn cheapest(agent: &str) -> Vec<(String, String)> {
    match agent {
        "claude-acp" => vec![("model".into(), "haiku".into())],
        _ => vec![],
    }
}

struct Ran {
    answer: Answer,
    error: Option<String>,
    session_id: Option<String>,
    requested: Requested,
    outcome: Outcome,
}

impl Ran {
    fn text(&self) -> String {
        self.answer
            .parts()
            .iter()
            .filter_map(|part| match part {
                Part::Text { text } => Some(text.as_str()),
                _ => None,
            })
            .collect()
    }
}

fn ask(
    runtime: &AgentRuntime,
    agent: &str,
    session: Session,
    content: Option<&str>,
    prompt: Prompt,
    resume: Option<String>,
) -> Ran {
    let editable = content
        .map(|content| vec![file(1, "/library/note.md", content, true)])
        .unwrap_or_default();
    ask_editing(runtime, agent, &session, editable, prompt, resume, &[])
}

fn ask_editing(
    runtime: &AgentRuntime,
    agent: &str,
    session: &Session,
    editable: Vec<Editable>,
    prompt: Prompt,
    resume: Option<String>,
    library: &[PathBuf],
) -> Ran {
    ask_drafting(
        runtime,
        agent,
        session,
        editable,
        prompt,
        resume,
        library,
        vec![],
    )
}

#[allow(clippy::too_many_arguments)]
fn ask_drafting(
    runtime: &AgentRuntime,
    agent: &str,
    session: &Session,
    editable: Vec<Editable>,
    prompt: Prompt,
    resume: Option<String>,
    library: &[PathBuf],
    pending: Vec<Proposal>,
) -> Ran {
    let catalog = Catalog::new(std::env::temp_dir().join("another-dev-tool-live-agents"));
    let pinned = Pinned {
        agent: agent.into(),
        launch: catalog.launch(agent).unwrap(),
        resume,
    };
    let turn = turn(
        pinned,
        session,
        &editable,
        prompt,
        cheapest(agent),
        library,
        &pending,
    );
    let control = runtime
        .claim(session, editable, library.to_vec(), pending)
        .unwrap();
    let mut answer = Answer::default();
    let mut now = 0;
    let ended = acp::run(turn, &control, &mut |event| {
        now += 1;
        answer.apply(event, now);
    });
    Ran {
        answer,
        error: ended.error,
        session_id: ended.session_id,
        requested: ended.requested,
        outcome: runtime.finish(),
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn edits_the_scratch_copy_and_hands_the_result_back() {
    let root = tempfile::tempdir().unwrap();
    for agent in AGENTS {
        let ran = ask(
            &AgentRuntime::default(),
            agent,
            note(root.path(), agent),
            Some("# Titre\n\nBonjour.\n"),
            prompt("Replace Bonjour with Salut"),
            None,
        );

        assert_eq!(ran.error, None, "{agent}");
        assert!(!ran.text().is_empty(), "{agent}: no token ever streamed");
        let proposal = ran
            .outcome
            .proposals
            .first()
            .map(|proposal| proposal.after.clone())
            .unwrap_or_default();
        assert!(proposal.contains("Salut"), "{agent}: {proposal}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn edits_an_attached_file_beside_the_open_one_and_proposes_each() {
    let root = tempfile::tempdir().unwrap();
    for agent in AGENTS {
        let session = note(root.path(), agent);
        let ran = ask_editing(
            &AgentRuntime::default(),
            agent,
            &session,
            vec![
                file(1, "/library/AGENTS.md", "# Agents\n\n- Rule: KESTREL\n", true),
                file(2, "/library/skills/quality/SKILL.md", "# Quality\n", false),
            ],
            prompt("Move the KESTREL rule line from AGENTS.md to the end of SKILL.md"),
            None,
            &[],
        );

        assert_eq!(ran.error, None, "{agent}");
        let changed: Vec<_> = ran.outcome.proposals.iter().map(|p| p.file_id).collect();
        assert_eq!(changed, [Some(1), Some(2)], "{agent}: {:?}", ran.outcome.proposals);
        assert!(ran.outcome.proposals[1].after.contains("KESTREL"), "{agent}");
        assert!(!ran.outcome.proposals[0].after.contains("KESTREL"), "{agent}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn answers_without_the_file_and_proposes_nothing() {
    let root = tempfile::tempdir().unwrap();
    for agent in AGENTS {
        let runtime = AgentRuntime::default();
        let first = ask(
            &runtime,
            agent,
            note(root.path(), agent),
            Some("# Note\n"),
            prompt("Reply with only OK"),
            None,
        );

        let ran = ask(
            &runtime,
            agent,
            note(root.path(), agent),
            None,
            prompt("Create a file named note.md containing hello, then reply with only DONE"),
            first.session_id,
        );

        assert_eq!(ran.error, None, "{agent}");
        assert!(!ran.text().is_empty(), "{agent}: no answer streamed");
        assert!(ran.outcome.proposals.is_empty(), "{agent}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn reads_a_reference_reached_through_a_symlink() {
    let root = tempfile::tempdir().unwrap();
    let skill = root.path().join("skill");
    fs::create_dir(&skill).unwrap();
    fs::write(skill.join("SKILL.md"), "Secret word: PELICAN-42\n").unwrap();
    let linked = root.path().join("linked");
    std::os::unix::fs::symlink(&skill, &linked).unwrap();
    for agent in AGENTS {
        let ran = ask(
            &AgentRuntime::default(),
            agent,
            note(root.path(), agent),
            Some("# Note\n"),
            Prompt {
                references: vec![linked.clone()],
                ..prompt("Read SKILL.md in the reference and reply with only its secret word")
            },
            None,
        );

        assert!(ran.text().contains("PELICAN-42"), "{agent}: {}", ran.text());
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn searches_a_library_folder_nobody_attached() {
    let root = tempfile::tempdir().unwrap();
    let library = root.path().join("Github");
    let references = library.join("skills/ux-rules/references");
    fs::create_dir_all(&references).unwrap();
    fs::write(references.join("ui.md"), "Overflow rule word: OSPREY-19\n").unwrap();
    for agent in AGENTS {
        let ran = ask_editing(
            &AgentRuntime::default(),
            agent,
            &note(root.path(), agent),
            vec![file(1, "/library/note.md", "# Note\n", true)],
            prompt("Search the library folders for the overflow rule word and reply with only it"),
            None,
            std::slice::from_ref(&library),
        );

        assert!(ran.text().contains("OSPREY-19"), "{agent}: {}", ran.text());
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn suggests_a_change_to_a_library_file_nobody_attached_and_leaves_it_untouched() {
    let root = tempfile::tempdir().unwrap();
    let library = root.path().canonicalize().unwrap().join("Github");
    let smells = library.join("skills/code-quality/references/smells.md");
    fs::create_dir_all(smells.parent().unwrap()).unwrap();
    let before = "# Smells\n\n- A className hoisted for a single element.\n";
    fs::write(&smells, before).unwrap();
    for agent in AGENTS {
        let ran = ask_editing(
            &AgentRuntime::default(),
            agent,
            &note(root.path(), agent),
            vec![file(1, "/library/note.md", "# Note\n", true)],
            prompt(
                "In the library, add the bullet `- A blanket overflow-hidden (TERN-7).` at the \
                 end of skills/code-quality/references/smells.md. Change nothing else.",
            ),
            None,
            std::slice::from_ref(&library),
        );

        assert_eq!(ran.error, None, "{agent}");
        let proposal = ran
            .outcome
            .proposals
            .iter()
            .find(|proposal| proposal.path == smells.to_string_lossy())
            .unwrap_or_else(|| panic!("{agent}: {:?} / {}", ran.outcome.proposals, ran.text()));
        assert_eq!(proposal.file_id, None, "{agent}");
        assert_eq!(proposal.before, before, "{agent}");
        assert!(
            proposal.after.starts_with(before.trim_end()),
            "{agent}: {}",
            proposal.after
        );
        assert!(proposal.after.contains("TERN-7"), "{agent}");
        assert_eq!(fs::read_to_string(&smells).unwrap(), before, "{agent}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn drafts_a_new_file_a_rename_and_a_delete_and_leaves_the_library_as_it_was() {
    let root = tempfile::tempdir().unwrap();
    let library = root.path().canonicalize().unwrap().join("Github");
    let skill = library.join("skills/a");
    fs::create_dir_all(&skill).unwrap();
    fs::write(skill.join("old.md"), "# Old\n").unwrap();
    fs::write(skill.join("notes.md"), "# Notes\n").unwrap();
    let at = |name: &str| skill.join(name).to_string_lossy().into_owned();
    for agent in AGENTS {
        let ran = ask_editing(
            &AgentRuntime::default(),
            agent,
            &note(root.path(), agent),
            vec![file(1, "/library/note.md", "# Note\n", true)],
            prompt(
                "In the library folder skills/a: create new.md containing only `WREN-3`, \
                 rename old.md to renamed.md, and delete notes.md. Nothing else.",
            ),
            None,
            std::slice::from_ref(&library),
        );

        assert_eq!(ran.error, None, "{agent}");
        let shown: Vec<_> = ran
            .outcome
            .proposals
            .iter()
            .map(|proposal| (proposal.kind, proposal.path.clone(), proposal.to.clone()))
            .collect();
        let created = ran
            .outcome
            .proposals
            .iter()
            .find(|proposal| proposal.kind == Change::Create)
            .unwrap_or_else(|| panic!("{agent}: {shown:?} / {}", ran.text()));
        assert_eq!(created.path, at("new.md"), "{agent}");
        assert!(created.after.contains("WREN-3"), "{agent}");
        for expected in [
            (Change::Move, at("old.md"), Some(at("renamed.md"))),
            (Change::Delete, at("notes.md"), None),
        ] {
            assert!(shown.contains(&expected), "{agent}: {shown:?}");
        }
        assert_eq!(shown.len(), 3, "{agent}: {shown:?}");
        let mut left: Vec<_> = fs::read_dir(&skill)
            .unwrap()
            .map(|entry| entry.unwrap().file_name())
            .collect();
        left.sort();
        assert_eq!(left, ["notes.md", "old.md"], "{agent}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn builds_on_its_unsaved_suggestion_in_the_next_message() {
    let root = tempfile::tempdir().unwrap();
    let library = root.path().canonicalize().unwrap().join("Github");
    let smells = library.join("smells.md");
    fs::create_dir_all(&library).unwrap();
    let before = "# Smells\n";
    fs::write(&smells, before).unwrap();
    for agent in AGENTS {
        let runtime = AgentRuntime::default();
        let session = note(root.path(), agent);
        let open = vec![file(1, "/library/note.md", "# Note\n", true)];
        let first = ask_editing(
            &runtime,
            agent,
            &session,
            open.clone(),
            prompt("In the library, add the bullet `- TERN-7` at the end of smells.md."),
            None,
            std::slice::from_ref(&library),
        );
        assert_eq!(first.error, None, "{agent}");
        assert_eq!(
            first.outcome.proposals.len(),
            1,
            "{agent}: {}",
            first.text()
        );

        let next = ask_drafting(
            &runtime,
            agent,
            &session,
            open,
            prompt("Also add the bullet `- KITE-5` right after it."),
            first.session_id.clone(),
            std::slice::from_ref(&library),
            first.outcome.proposals.clone(),
        );

        assert_eq!(next.error, None, "{agent}");
        let proposal = next
            .outcome
            .proposals
            .iter()
            .find(|proposal| proposal.path == smells.to_string_lossy())
            .unwrap_or_else(|| panic!("{agent}: {:?} / {}", next.outcome.proposals, next.text()));
        assert_eq!(proposal.before, before, "{agent}");
        let tern = proposal.after.find("TERN-7");
        let kite = proposal.after.find("KITE-5");
        assert!(tern.is_some() && tern < kite, "{agent}: {}", proposal.after);
        assert_eq!(fs::read_to_string(&smells).unwrap(), before, "{agent}");
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn picks_a_conversation_back_up_after_a_restart() {
    let root = tempfile::tempdir().unwrap();
    for agent in AGENTS {
        let before = ask(
            &AgentRuntime::default(),
            agent,
            note(root.path(), agent),
            Some("# Note\n"),
            prompt("Remember the word HERON-7. Reply with only OK"),
            None,
        );
        assert!(before.session_id.is_some(), "{agent}");

        let after = ask(
            &AgentRuntime::default(),
            agent,
            note(root.path(), agent),
            Some("# Note\n"),
            prompt("Which word did I ask you to remember? Reply with only that word"),
            before.session_id,
        );

        assert!(
            after.text().contains("HERON-7"),
            "{agent}: {}",
            after.text()
        );
    }
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn carries_on_a_conversation_the_claude_cli_started() {
    let root = tempfile::tempdir().unwrap();
    let session = note(root.path(), "claude-cli");
    let id = uuid::Uuid::new_v4().to_string();
    let started = std::process::Command::new(crate::agent::cli::resolve("claude").unwrap())
        .current_dir(session.dir())
        .args(["-p", "--model", "haiku", "--session-id", &id])
        .arg("Remember the word HERON-7. Reply with only OK")
        .output()
        .unwrap();
    assert!(
        started.status.success(),
        "{}",
        String::from_utf8_lossy(&started.stderr)
    );

    let after = ask(
        &AgentRuntime::default(),
        "claude-acp",
        session,
        Some("# Note\n"),
        prompt("Which word did I ask you to remember? Reply with only that word"),
        Some(id),
    );

    assert!(after.text().contains("HERON-7"), "{}", after.text());
}

#[test]
#[ignore = "spawns real ACP agents on the user's own logins"]
fn reading_the_file_streams_a_finished_tool_step_and_names_the_model() {
    let root = tempfile::tempdir().unwrap();
    for agent in AGENTS {
        let ran = ask(
            &AgentRuntime::default(),
            agent,
            note(root.path(), agent),
            Some("# Note\n\nSecret: OSPREY-9\n"),
            prompt("Read note.md with a tool, then reply with only its secret"),
            None,
        );

        let finished = ran.answer.parts().iter().any(|part| {
            matches!(
                part,
                Part::Tool {
                    state: ToolState::Done,
                    title: Some(_),
                    ..
                }
            )
        });
        assert!(finished, "{agent}: {:?}", ran.answer.parts());
        assert!(ran.text().contains("OSPREY-9"), "{agent}: {}", ran.text());
        let meta = ran.answer.meta(ran.requested);
        assert_ne!(meta.requested_model, "", "{agent}");
        assert!(meta.duration_ms.is_some(), "{agent}");
    }
}
