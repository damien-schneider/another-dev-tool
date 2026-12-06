use std::collections::HashMap;

use rusqlite::{Connection, OptionalExtension as _, Row};
use serde::Serialize;

use crate::db::agent_repo::{from_json, to_json, Role};
use crate::error::AppResult;
use crate::explain::selection::CodeSelection;
use crate::review::github::Pull;
use crate::review::key::PrKey;

#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Review {
    pub id: i64,
    pub key: PrKey,
    pub checkout_dir: String,
    pub source_dir: Option<String>,
    pub head_oid: Option<String>,
    pub base_oid: Option<String>,
    pub base_ref: Option<String>,
    pub merge_base: Option<String>,
    pub seen_head_oid: Option<String>,
    pub pull: Pull,
    pub checked_at: Option<i64>,
    pub held: bool,
    pub opened_at: i64,
}

/// Where a review's commits come from, as of its last preparation.
pub struct Prepared<'a> {
    pub source_dir: &'a str,
    pub head: &'a str,
    pub base: &'a str,
    pub base_ref: &'a str,
    pub merge_base: &'a str,
}

/// A question asked about selected lines, to mark them in the diff.
#[derive(Debug, Clone, PartialEq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Thread {
    pub conversation_id: String,
    pub message_id: i64,
    pub question: String,
    pub selections: Vec<CodeSelection>,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq, Serialize)]
#[serde(rename_all = "lowercase")]
pub enum SourceKind {
    /// A clone of the user's, found under the library roots or chosen.
    Folder,
    /// A blobless copy the app downloaded with the user's consent.
    Light,
}

impl SourceKind {
    fn as_str(self) -> &'static str {
        match self {
            Self::Folder => "folder",
            Self::Light => "light",
        }
    }
}

#[derive(Debug, Clone, PartialEq, Eq, Serialize)]
#[serde(rename_all = "camelCase")]
pub struct Source {
    pub host: String,
    pub owner: String,
    pub repo: String,
    pub dir: String,
    pub kind: SourceKind,
}

const SELECT: &str = "SELECT id, host, owner, repo, number, checkout_dir, source_dir, head_oid,
    base_oid, base_ref, merge_base, seen_head_oid, pull, checked_at, held, opened_at FROM reviews";

fn map_row(row: &Row) -> rusqlite::Result<Review> {
    let pull: String = row.get(12)?;
    Ok(Review {
        id: row.get(0)?,
        key: PrKey {
            host: row.get(1)?,
            owner: row.get(2)?,
            repo: row.get(3)?,
            number: row.get(4)?,
        },
        checkout_dir: row.get(5)?,
        source_dir: row.get(6)?,
        head_oid: row.get(7)?,
        base_oid: row.get(8)?,
        base_ref: row.get(9)?,
        merge_base: row.get(10)?,
        seen_head_oid: row.get(11)?,
        pull: serde_json::from_str(&pull).unwrap_or_default(),
        checked_at: row.get(13)?,
        held: row.get(14)?,
        opened_at: row.get(15)?,
    })
}

fn one(conn: &Connection, filter: &str, value: impl rusqlite::ToSql) -> AppResult<Option<Review>> {
    Ok(conn
        .query_row(&format!("{SELECT} WHERE {filter}"), [value], map_row)
        .optional()?)
}

pub fn upsert(conn: &Connection, key: &PrKey, checkout_dir: &str, now: i64) -> AppResult<i64> {
    Ok(conn.query_row(
        "INSERT INTO reviews (host, owner, repo, number, checkout_dir, opened_at, created_at)
         VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?6)
         ON CONFLICT (host, owner, repo, number) DO UPDATE SET opened_at = excluded.opened_at
         RETURNING id",
        (&key.host, &key.owner, &key.repo, key.number, checkout_dir, now),
        |row| row.get(0),
    )?)
}

pub fn get(conn: &Connection, id: i64) -> AppResult<Option<Review>> {
    one(conn, "id = ?1", id)
}

pub fn by_checkout(conn: &Connection, checkout_dir: &str) -> AppResult<Option<Review>> {
    one(conn, "checkout_dir = ?1", checkout_dir)
}

pub fn by_key(conn: &Connection, key: &PrKey) -> AppResult<Option<Review>> {
    Ok(conn
        .query_row(
            &format!("{SELECT} WHERE host = ?1 AND owner = ?2 AND repo = ?3 AND number = ?4"),
            (&key.host, &key.owner, &key.repo, key.number),
            map_row,
        )
        .optional()?)
}

/// Every review, last opened first.
pub fn recent(conn: &Connection) -> AppResult<Vec<Review>> {
    let mut stmt = conn.prepare(&format!("{SELECT} ORDER BY opened_at DESC, id DESC"))?;
    let rows = stmt.query_map([], map_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

/// Reviews last opened before `before`.
pub fn due(conn: &Connection, before: i64) -> AppResult<Vec<Review>> {
    let mut stmt = conn.prepare(&format!("{SELECT} WHERE opened_at < ?1 ORDER BY id"))?;
    let rows = stmt.query_map([before], map_row)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn touch(conn: &Connection, id: i64, now: i64) -> AppResult<()> {
    conn.execute("UPDATE reviews SET opened_at = ?2 WHERE id = ?1", (id, now))?;
    Ok(())
}

pub fn set_prepared(conn: &Connection, id: i64, prepared: &Prepared<'_>) -> AppResult<()> {
    conn.execute(
        "UPDATE reviews SET source_dir = ?2, head_oid = ?3, base_oid = ?4, base_ref = ?5,
         merge_base = ?6 WHERE id = ?1",
        (
            id,
            prepared.source_dir,
            prepared.head,
            prepared.base,
            prepared.base_ref,
            prepared.merge_base,
        ),
    )?;
    Ok(())
}

pub fn set_seen(conn: &Connection, id: i64, seen_head: &str) -> AppResult<()> {
    conn.execute(
        "UPDATE reviews SET seen_head_oid = ?2 WHERE id = ?1",
        (id, seen_head),
    )?;
    Ok(())
}

pub fn set_pull(conn: &Connection, id: i64, pull: &Pull, now: i64) -> AppResult<()> {
    conn.execute(
        "UPDATE reviews SET pull = ?2, checked_at = ?3 WHERE id = ?1",
        (id, to_json(pull)?, now),
    )?;
    Ok(())
}

pub fn set_held(conn: &Connection, id: i64, held: bool) -> AppResult<()> {
    conn.execute("UPDATE reviews SET held = ?2 WHERE id = ?1", (id, held))?;
    Ok(())
}

/// Deletes the review and its Explain conversations; returns their ids, which name the agent's
/// session files.
pub fn delete(conn: &Connection, id: i64) -> AppResult<Vec<String>> {
    let Some(review) = get(conn, id)? else {
        return Ok(Vec::new());
    };
    let mut stmt =
        conn.prepare("DELETE FROM explain_conversations WHERE project_dir = ?1 RETURNING id")?;
    let conversations = stmt
        .query_map([&review.checkout_dir], |row| row.get(0))?
        .collect::<Result<_, _>>()?;
    conn.execute("DELETE FROM reviews WHERE id = ?1", [id])?;
    Ok(conversations)
}

pub fn set_viewed(conn: &Connection, id: i64, path: &str, blob: Option<&str>) -> AppResult<()> {
    match blob {
        Some(blob) => conn.execute(
            "INSERT INTO review_viewed (review_id, path, blob) VALUES (?1, ?2, ?3)
             ON CONFLICT (review_id, path) DO UPDATE SET blob = excluded.blob",
            (id, path, blob),
        )?,
        None => conn.execute(
            "DELETE FROM review_viewed WHERE review_id = ?1 AND path = ?2",
            (id, path),
        )?,
    };
    Ok(())
}

/// Blob each viewed file had when it was ticked, by path.
pub fn viewed(conn: &Connection, id: i64) -> AppResult<HashMap<String, String>> {
    let mut stmt = conn.prepare("SELECT path, blob FROM review_viewed WHERE review_id = ?1")?;
    let rows = stmt
        .query_map([id], |row| Ok((row.get(0)?, row.get(1)?)))?
        .collect::<Result<_, _>>()?;
    Ok(rows)
}

pub fn threads(conn: &Connection, checkout_dir: &str) -> AppResult<Vec<Thread>> {
    let mut stmt = conn.prepare(
        "SELECT m.conversation_id, m.id, m.text, m.selections FROM explain_messages m
         JOIN explain_conversations c ON c.id = m.conversation_id
         WHERE c.project_dir = ?1 AND m.role = ?2 AND m.selections != '[]'
         ORDER BY m.id",
    )?;
    let rows = stmt
        .query_map((checkout_dir, Role::You.as_str()), |row| {
            Ok((
                row.get::<_, String>(0)?,
                row.get::<_, i64>(1)?,
                row.get::<_, String>(2)?,
                row.get::<_, String>(3)?,
            ))
        })?
        .collect::<Result<Vec<_>, _>>()?;
    rows.into_iter()
        .map(|(conversation_id, message_id, question, selections)| {
            Ok(Thread {
                conversation_id,
                message_id,
                question,
                selections: from_json(&selections)?,
            })
        })
        .collect()
}

pub fn remember(conn: &Connection, key: &PrKey, dir: &str, kind: SourceKind) -> AppResult<()> {
    conn.execute(
        "INSERT INTO review_sources (host, owner, repo, dir, kind) VALUES (?1, ?2, ?3, ?4, ?5)
         ON CONFLICT (host, owner, repo) DO UPDATE SET dir = excluded.dir, kind = excluded.kind",
        (&key.host, &key.owner, &key.repo, dir, kind.as_str()),
    )?;
    Ok(())
}

pub fn forget(conn: &Connection, host: &str, owner: &str, repo: &str) -> AppResult<()> {
    conn.execute(
        "DELETE FROM review_sources WHERE host = ?1 AND owner = ?2 AND repo = ?3",
        (host, owner, repo),
    )?;
    Ok(())
}

const SELECT_SOURCE: &str = "SELECT host, owner, repo, dir, kind FROM review_sources";

fn map_source(row: &Row) -> rusqlite::Result<Source> {
    let kind: String = row.get(4)?;
    Ok(Source {
        host: row.get(0)?,
        owner: row.get(1)?,
        repo: row.get(2)?,
        dir: row.get(3)?,
        kind: if kind == "light" {
            SourceKind::Light
        } else {
            SourceKind::Folder
        },
    })
}

pub fn source(conn: &Connection, key: &PrKey) -> AppResult<Option<Source>> {
    Ok(conn
        .query_row(
            &format!("{SELECT_SOURCE} WHERE host = ?1 AND owner = ?2 AND repo = ?3"),
            (&key.host, &key.owner, &key.repo),
            map_source,
        )
        .optional()?)
}

pub fn sources(conn: &Connection) -> AppResult<Vec<Source>> {
    let mut stmt = conn.prepare(&format!("{SELECT_SOURCE} ORDER BY host, owner, repo"))?;
    let rows = stmt.query_map([], map_source)?.collect::<Result<_, _>>()?;
    Ok(rows)
}

#[cfg(test)]
mod tests {
    use super::*;
    use crate::db::{explain_repo, Db};

    fn key(owner: &str) -> PrKey {
        PrKey {
            host: "github.com".into(),
            owner: owner.into(),
            repo: "shop".into(),
            number: 7,
        }
    }

    #[test]
    fn opening_the_same_pull_request_again_keeps_one_review_and_moves_its_clock() {
        let db = Db::open_in_memory().unwrap();

        let (first, again, reviews) = db
            .with_conn(|conn| {
                let first = upsert(conn, &key("acme"), "/r/pr-7", 1)?;
                let again = upsert(conn, &key("ACME"), "/r/pr-7", 5)?;
                Ok((first, again, recent(conn)?))
            })
            .unwrap();

        assert_eq!(first, again);
        assert_eq!(reviews.len(), 1);
        assert_eq!(reviews[0].opened_at, 5);
    }

    #[test]
    fn deleting_a_review_deletes_its_conversations() {
        let db = Db::open_in_memory().unwrap();

        let (deleted, left) = db
            .with_conn(|conn| {
                let id = upsert(conn, &key("acme"), "/r/pr-7", 1)?;
                explain_repo::insert(conn, "c1", "/r/pr-7", "Why?", 2)?;
                explain_repo::insert(conn, "other", "/p", "Elsewhere", 2)?;
                let deleted = delete(conn, id)?;
                Ok((deleted, explain_repo::list(conn, "/p")?.len()))
            })
            .unwrap();

        assert_eq!(deleted, ["c1"]);
        assert_eq!(left, 1);
    }
}
