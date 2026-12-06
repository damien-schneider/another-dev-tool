use std::path::Path;

use tauri::{AppHandle, Manager as _, State};

use crate::agent::{Answer, Part, RunHandle, RunSettings};
use crate::commands::agent::AgentStarted;
use crate::commands::agent_history::{answer_text, title};
use crate::commands::agent_relay::{relay, report};
use crate::db::agent_repo::{ConversationSummary, Role};
use crate::db::explain_repo::{self, Conversation, RecentProject, StoredMessage};
use crate::db::reviews_repo::{self, Review};
use crate::db::{now_ms, Db};
use crate::error::{AppError, AppResult};
use crate::explain::atlas::{self, Atlas};
use crate::explain::selection::{self, CodeSelection};
use crate::explain::source::{self, SourceFile};
use crate::explain::{Level, Request};
use crate::state::AppState;

#[tauri::command]
pub fn explain_cancel(state: State<'_, AppState>) {
    state.explainer.cancel();
}

#[tauri::command]
pub fn explain_conversations(
    state: State<'_, AppState>,
    project: String,
) -> AppResult<Vec<ConversationSummary>> {
    state.db.with_conn(|conn| explain_repo::list(conn, &project))
}

#[tauri::command]
pub fn explain_conversation(
    state: State<'_, AppState>,
    conversation_id: String,
) -> AppResult<Vec<StoredMessage>> {
    state
        .db
        .with_conn(|conn| explain_repo::messages(conn, &conversation_id))
}

#[tauri::command]
pub fn explain_recent_projects(state: State<'_, AppState>) -> AppResult<Vec<RecentProject>> {
    state.db.with_conn(explain_repo::recent_projects)
}

#[tauri::command(async)]
pub fn explain_read_source(project: String, path: String) -> AppResult<SourceFile> {
    source::read(Path::new(&project), &path)
}

#[tauri::command(async)]
pub fn explain_atlas(project: String) -> AppResult<Atlas> {
    atlas::atlas(Path::new(&project), atlas::MAX_ENTRIES)
}

#[allow(clippy::too_many_arguments)]
#[tauri::command(async)]
pub fn explain_send(
    app: AppHandle,
    state: State<'_, AppState>,
    project: String,
    conversation_id: Option<String>,
    text: String,
    level: Level,
    settings: RunSettings,
    selections: Vec<CodeSelection>,
) -> AppResult<AgentStarted> {
    if !Path::new(&project).is_dir() {
        return Err(AppError::NotFound(project));
    }
    let question = text.trim();
    if question.is_empty() {
        return Err(AppError::InvalidInput("ask a question first".into()));
    }
    let opens = conversation_id.is_none();
    let (conversation, resume) = match conversation_id {
        Some(id) => {
            let found = require(&state.db, &id, &project)?;
            (id, found.started)
        }
        None => (uuid::Uuid::new_v4().to_string(), false),
    };
    let review = review_for(&state.db, &project, &selections)?;
    let pull = review
        .as_ref()
        .map(crate::commands::review::pull_context)
        .transpose()?;

    let handle = state.explainer.start(&Request {
        project: Path::new(&project),
        conversation: &conversation,
        resume,
        text: question,
        level,
        settings,
        pull: pull.as_ref(),
        selections: &selections,
    })?;
    let run_id = handle.run_id;

    if let Err(error) = remember_question(
        &state.db,
        &project,
        &conversation,
        opens,
        question,
        &selections,
    ) {
        log::error!("could not save the question to the explanation history: {error}");
    }
    if let Some(review) = &review {
        if let Err(error) = state
            .db
            .with_conn(|conn| reviews_repo::touch(conn, review.id, now_ms()))
        {
            log::error!("could not mark the review as seen: {error}");
        }
    }

    let streamed = conversation.clone();
    std::thread::spawn(move || stream_until_done(&app, handle, &streamed, resume, settings));

    Ok(AgentStarted {
        run_id,
        conversation_id: conversation,
    })
}

fn require(db: &Db, conversation: &str, project: &str) -> AppResult<Conversation> {
    db.with_conn(|conn| explain_repo::get(conn, conversation))?
        .filter(|found| found.project_dir == project)
        .ok_or_else(|| AppError::NotFound(format!("conversation {conversation}")))
}

/// Selected lines only make sense against a pull request's diff.
fn review_for(db: &Db, project: &str, selections: &[CodeSelection]) -> AppResult<Option<Review>> {
    selection::check(selections)?;
    let review = db.with_conn(|conn| reviews_repo::by_checkout(conn, project))?;
    if review.is_none() && !selections.is_empty() {
        return Err(AppError::InvalidInput(
            "Selected lines can only be asked about in a pull request review.".into(),
        ));
    }
    Ok(review)
}

fn remember_question(
    db: &Db,
    project: &str,
    conversation: &str,
    opens: bool,
    question: &str,
    selections: &[CodeSelection],
) -> AppResult<()> {
    let now = now_ms();
    db.with_tx(|tx| {
        if opens {
            explain_repo::insert(tx, conversation, project, &title(question, 0), now)?;
        }
        explain_repo::add_message(tx, conversation, Role::You, question, selections, None, now)?;
        Ok(())
    })
}

fn remember_answer(
    db: &Db,
    conversation: &str,
    answer: &Answer,
    settings: RunSettings,
    started: bool,
) -> AppResult<()> {
    let now = now_ms();
    let parts = answer.parts();
    db.with_tx(|tx| {
        if parts.iter().any(Part::has_content) {
            explain_repo::add_message(
                tx,
                conversation,
                Role::Agent,
                &answer_text(parts),
                &[],
                Some((parts, &answer.meta(settings.into()))),
                now,
            )?;
        }
        if started {
            explain_repo::mark_started(tx, conversation)?;
        }
        Ok(())
    })
}

fn stream_until_done(
    app: &AppHandle,
    handle: RunHandle,
    conversation: &str,
    resume: bool,
    settings: RunSettings,
) {
    let run_id = handle.run_id;
    let (answer, end) = relay(app, handle);
    let state = app.state::<AppState>();
    let cancelled = state.explainer.finish();
    let started = resume || !(end.failed() || cancelled);

    if let Err(error) = remember_answer(&state.db, conversation, &answer, settings, started) {
        log::error!("could not save the explanation to its history: {error}");
    }

    report(app, run_id, end, cancelled, Vec::new());
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::explain::selection::{LineKind, SelectedLine};
    use crate::review::key::PrKey;

    fn selection() -> CodeSelection {
        CodeSelection {
            path: "src/cart.ts".into(),
            old_path: None,
            head: "abc1234".into(),
            lines: vec![SelectedLine {
                kind: LineKind::Add,
                old: None,
                new: Some(3),
                text: "total += item.price;".into(),
            }],
        }
    }

    #[test]
    fn selections_outside_a_review_are_refused() {
        let db = Db::open_in_memory().unwrap();

        let refused = review_for(&db, "/code/shop", &[selection()]);

        assert!(matches!(refused, Err(AppError::InvalidInput(_))));
        assert!(review_for(&db, "/code/shop", &[]).unwrap().is_none());
    }

    #[test]
    fn a_question_in_a_review_checkout_finds_its_review() {
        let db = Db::open_in_memory().unwrap();
        let key = PrKey {
            host: "github.com".into(),
            owner: "acme".into(),
            repo: "shop".into(),
            number: 7,
        };
        db.with_conn(|conn| reviews_repo::upsert(conn, &key, "/reviews/pr-7", 1))
            .unwrap();

        let review = review_for(&db, "/reviews/pr-7", &[selection()]).unwrap();

        assert_eq!(review.map(|review| review.key), Some(key));
    }
}
