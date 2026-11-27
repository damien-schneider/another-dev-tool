mod draft;
#[cfg(test)]
mod draft_tests;
#[cfg(test)]
mod live_tests;
mod request;
mod staging;

use std::path::{Path, PathBuf};
use std::sync::Mutex;

use crate::acp::{Control, Launch};
use crate::error::{AppError, AppResult};

pub use request::turn;
use staging::Staged;
pub use staging::{Change, Editable, Proposal, Session};

/// The agent a conversation is pinned to, and the session it holds there.
pub struct Pinned {
    pub agent: String,
    pub launch: Launch,
    pub resume: Option<String>,
}

pub struct Outcome {
    pub proposals: Vec<Proposal>,
    pub cancelled: bool,
}

struct Running {
    control: Control,
    staged: Vec<Staged>,
    session: Session,
    library: Vec<PathBuf>,
    pending: Vec<Proposal>,
}

/// One run at a time, whatever conversation or agent it belongs to.
#[derive(Default)]
pub struct AgentRuntime {
    current: Mutex<Option<Running>>,
}

impl AgentRuntime {
    /// Takes the run slot and lays out the draft: the copies the agent may
    /// change, and what it suggested before that the user has not settled.
    pub fn claim(
        &self,
        session: &Session,
        editable: Vec<Editable>,
        library: Vec<PathBuf>,
        pending: Vec<Proposal>,
    ) -> AppResult<Control> {
        let mut current = self
            .current
            .lock()
            .map_err(|_| AppError::internal("agent run mutex poisoned"))?;
        if current.is_some() {
            return Err(AppError::AgentBusy);
        }
        let staged = session.stage(editable, &pending)?;
        let control = Control::default();
        *current = Some(Running {
            control: control.clone(),
            staged,
            session: session.clone(),
            library,
            pending,
        });
        Ok(control)
    }

    /// Reads back the whole draft even when the run failed midway: a partial
    /// edit is still a change the user can save or throw away.
    pub fn finish(&self) -> Outcome {
        let running = self
            .current
            .lock()
            .ok()
            .and_then(|mut current| current.take());
        Outcome {
            cancelled: running
                .as_ref()
                .is_some_and(|running| running.control.cancelled()),
            proposals: running
                .map(|running| {
                    draft::review(
                        &running.session,
                        running.staged,
                        &running.library,
                        &running.pending,
                    )
                })
                .unwrap_or_default(),
        }
    }

    pub fn cancel(&self) {
        let control = self
            .current
            .lock()
            .ok()
            .and_then(|current| current.as_ref().map(|running| running.control.clone()));
        if let Some(control) = control {
            control.cancel();
        }
    }
}

/// The folder a conversation keeps across restarts.
pub fn scratch_dir(agent_dir: &Path, conversation: &str) -> PathBuf {
    agent_dir.join(conversation).join("scratch")
}

#[cfg(test)]
mod tests {
    use std::fs;

    use super::*;

    fn editable(file_id: i64, path: &str, content: &str, open: bool) -> Editable {
        Editable {
            file_id,
            path: PathBuf::from(path),
            content: content.into(),
            open,
        }
    }

    fn doc(content: &str) -> Editable {
        editable(1, "/Users/someone/.claude/CLAUDE.md", content, true)
    }

    #[test]
    fn a_second_run_is_refused_while_one_is_in_flight() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let runtime = AgentRuntime::default();
        runtime
            .claim(&session, vec![doc("body")], vec![], vec![])
            .unwrap();

        let refused = runtime.claim(&session, vec![doc("body")], vec![], vec![]);

        assert_eq!(refused.err().map(|error| error.code()), Some("agent_busy"));
    }

    #[test]
    fn a_finished_run_proposes_only_the_copies_it_changed_and_frees_the_slot() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let runtime = AgentRuntime::default();
        let open = doc("# Before");
        let other = editable(7, "/lib/skills/code-quality/SKILL.md", "# Skill", false);
        let untouched = editable(8, "/lib/AGENTS.md", "# Agents", false);
        let copy = session.copy_of(&other);
        runtime
            .claim(
                &session,
                vec![open.clone(), other, untouched],
                vec![],
                vec![],
            )
            .unwrap();
        fs::write(session.copy_of(&open), "# After").unwrap();
        fs::write(copy, "# Skill, sharper").unwrap();

        let outcome = runtime.finish();

        let changed: Vec<_> = outcome
            .proposals
            .iter()
            .map(|proposal| (proposal.file_id, proposal.after.as_str()))
            .collect();
        assert_eq!(
            changed,
            [(Some(1), "# After"), (Some(7), "# Skill, sharper")]
        );
        assert_eq!(outcome.proposals[1].before, "# Skill");
        assert!(!outcome.cancelled);
        assert!(runtime.claim(&session, vec![], vec![], vec![]).is_ok());
    }

    #[test]
    fn a_turn_without_files_proposes_nothing_even_after_one_that_had_them() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let runtime = AgentRuntime::default();
        let open = doc("# Before");
        runtime
            .claim(&session, vec![open.clone()], vec![], vec![])
            .unwrap();
        fs::write(session.copy_of(&open), "# After").unwrap();
        runtime.finish();

        runtime.claim(&session, vec![], vec![], vec![]).unwrap();
        let outcome = runtime.finish();

        assert!(outcome.proposals.is_empty());
        assert!(!session.copy_of(&open).exists());
    }

    #[test]
    fn a_cancelled_run_says_so_when_it_finishes() {
        let root = tempfile::tempdir().unwrap();
        let session = Session::open(root.path().join("c")).unwrap();
        let runtime = AgentRuntime::default();
        runtime
            .claim(&session, vec![doc("body")], vec![], vec![])
            .unwrap();

        runtime.cancel();

        assert!(runtime.finish().cancelled);
    }
}
