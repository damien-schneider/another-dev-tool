use std::path::PathBuf;

use serde_json::json;

use super::staging::{Change, Editable, Proposal, Session};
use super::Pinned;
use crate::acp::{self, Scope, Turn};
use crate::agent::{prompt_blocks, Prompt};

const INSTRUCTIONS: &str = "You work in an isolated scratch directory. Nothing you do there \
reaches the user's files: every change you make is a draft the user reviews and saves one change \
at a time. You may read and search this directory, the read-only references and the library \
folders a request lists; anything else is blocked, so search inside those rather than around \
them. Answer in one or two sentences — the user reads the suggestions, not your prose.";

const NOTHING_EDITABLE: &str = "No file is editable for this request: answer from the \
conversation and the read-only references.";

/// One request, confined to the scratch folder: the agent drafts changes
/// there and reads the references and the library, nothing else.
pub fn turn(
    pinned: Pinned,
    session: &Session,
    editable: &[Editable],
    mut prompt: Prompt,
    picks: Vec<(String, String)>,
    library: &[PathBuf],
    pending: &[Proposal],
) -> Turn {
    let references = acp::real_paths(std::mem::take(&mut prompt.references));
    let library = acp::real_paths(library.to_vec());
    let readable = [references.as_slice(), library.as_slice()].concat();
    let drafts = !(editable.is_empty() && library.is_empty());
    let setup = acp::setup(&pinned.agent, drafts, &readable);
    let writable = if drafts {
        vec![session.mirror(), session.changes()]
    } else {
        Vec::new()
    };
    let mut config = picks;
    config.extend(setup.mode_pick());
    let mut blocks = prompt_blocks(&Prompt {
        references,
        ..prompt
    });
    let mut preamble: Vec<String> = editable_block(session, editable)
        .into_iter()
        .chain(library_block(session, &library))
        .chain(pending_block(pending))
        .collect();
    if preamble.is_empty() {
        preamble.push(NOTHING_EDITABLE.to_string());
    }
    blocks.splice(
        0..0,
        preamble
            .into_iter()
            .map(|text| json!({ "type": "text", "text": text })),
    );
    Turn {
        launch: pinned.launch,
        dir: session.dir().to_path_buf(),
        resume: pinned.resume,
        instructions: INSTRUCTIONS.to_string(),
        scope: Scope::new(session.dir(), &writable, &readable),
        prompt: blocks,
        config,
        meta: setup.meta,
    }
}

/// The agent cannot copy a file itself, so a draft sits where the app can map
/// it back to the original; a moved or deleted file has no draft to show it.
fn library_block(session: &Session, library: &[PathBuf]) -> Option<String> {
    let first = library.first()?;
    let listed: Vec<_> = library.iter().map(|path| path.to_string_lossy()).collect();
    Some(format!(
        "Library folders you may read and search:\n{listed}\n\n\
Your draft of the library is {mirror}: a file's draft is that folder followed by its absolute \
path, so {first}/skill/SKILL.md is drafted at {mirror}{first}/skill/SKILL.md.\n\
- To change a file, edit its draft. If it has none yet, read the real file, then write the \
whole changed file at its draft path; the user sees only the difference.\n\
- To create a file, write it at its draft path.\n\
- To move, rename or delete a file or folder, add a line to {changes}: `move <from> -> <to>` or \
`delete <path>`, with real absolute paths. Keep drafting a moved file at its current path.",
        listed = listed.join("\n"),
        mirror = session.mirror().display(),
        changes = session.changes().display(),
        first = first.display(),
    ))
}

fn editable_block(session: &Session, editable: &[Editable]) -> Option<String> {
    if editable.is_empty() {
        return None;
    }
    let listed: Vec<String> = editable
        .iter()
        .map(|file| {
            let open = if file.open {
                " (open in the editor)"
            } else {
                ""
            };
            format!(
                "- {} — draft of {}{open}",
                session.copy_of(file).display(),
                file.path.display()
            )
        })
        .collect();
    Some(format!(
        "Drafts you may edit for this request:\n{}",
        listed.join("\n")
    ))
}

/// Without it the agent would take its own earlier draft for the user's file.
fn pending_block(pending: &[Proposal]) -> Option<String> {
    if pending.is_empty() {
        return None;
    }
    let listed: Vec<String> = pending
        .iter()
        .map(|proposal| match (proposal.kind, &proposal.to) {
            (Change::Move, Some(to)) => format!("- move {} -> {to}", proposal.path),
            (Change::Edit, _) => format!("- edit {}", proposal.path),
            (Change::Create, _) => format!("- create {}", proposal.path),
            (Change::Delete, _) | (Change::Move, None) => format!("- delete {}", proposal.path),
        })
        .collect();
    Some(format!(
        "Changes you suggested earlier that the user has not saved yet, already in the draft:\n{}",
        listed.join("\n")
    ))
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn editable(file_id: i64, path: &str, open: bool) -> Editable {
        Editable {
            file_id,
            path: PathBuf::from(path),
            content: "# Doc".into(),
            open,
        }
    }

    fn pinned() -> Pinned {
        Pinned {
            agent: "claude-acp".into(),
            launch: acp::Launch {
                name: "Claude".into(),
                program: "/bin/true".into(),
                args: vec![],
                env: Default::default(),
            },
            resume: None,
        }
    }

    fn prompt() -> Prompt {
        Prompt {
            text: "Does another skill cover overflow?".into(),
            images: vec![],
            references: vec![],
            selection: None,
        }
    }

    fn texts(turn: &Turn) -> Vec<String> {
        turn.prompt
            .iter()
            .filter_map(|block| block["text"].as_str().map(str::to_string))
            .collect()
    }

    #[test]
    fn every_library_folder_is_readable_and_its_draft_explained() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let library = root.path().canonicalize().unwrap().join("Github");
        fs::create_dir(&library).unwrap();

        let turn = turn(
            pinned(),
            &session,
            &[],
            prompt(),
            vec![],
            std::slice::from_ref(&library),
            &[],
        );

        let settings = turn.meta.as_ref().unwrap()["claudeCode"]["options"]["extraArgs"]
            ["settings"]
            .as_str()
            .unwrap()
            .to_string();
        assert!(settings.contains(&format!("Read(/{}/**)", library.display())));
        let explained = texts(&turn).iter().any(|text| {
            text.starts_with(&format!(
                "Library folders you may read and search:\n{}\n",
                library.display()
            )) && text.contains(&session.mirror().display().to_string())
                && text.contains(&session.changes().display().to_string())
        });
        assert!(explained);
    }

    #[test]
    fn the_request_names_each_draft_and_the_file_it_stands_for() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let open = editable(1, "/Users/someone/.claude/CLAUDE.md", true);
        let other = editable(7, "/lib/skills/code-quality/SKILL.md", false);

        let block = editable_block(&session, &[open.clone(), other.clone()]).unwrap();

        assert!(block.contains(&format!(
            "{} — draft of /Users/someone/.claude/CLAUDE.md (open in the editor)",
            session.copy_of(&open).display()
        )));
        assert!(block.ends_with(&format!(
            "{} — draft of /lib/skills/code-quality/SKILL.md",
            session.copy_of(&other).display()
        )));
        assert!(editable_block(&session, &[]).is_none());
    }

    #[test]
    fn unsaved_suggestions_are_named_so_the_agent_knows_they_are_its_own() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let moved = Proposal {
            kind: Change::Move,
            file_id: None,
            path: "/lib/a.md".into(),
            to: Some("/lib/b.md".into()),
            before: String::new(),
            after: String::new(),
            hash: None,
        };

        let turn = turn(
            pinned(),
            &session,
            &[editable(1, "/lib/AGENTS.md", true)],
            prompt(),
            vec![],
            &[],
            &[moved],
        );

        assert!(texts(&turn).contains(
            &"Changes you suggested earlier that the user has not saved yet, already in the \
draft:\n- move /lib/a.md -> /lib/b.md"
                .to_string()
        ));
    }
}
