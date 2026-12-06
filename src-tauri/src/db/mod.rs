pub mod agent_repo;
pub mod aliases_repo;
pub mod backups_repo;
pub mod destinations_repo;
pub mod explain_repo;
pub mod favorite_projects_repo;
pub mod files_repo;
pub mod groups_repo;
pub mod links_repo;
pub mod patterns_repo;
pub mod prompts_repo;
pub mod reviews_repo;
pub mod roots_repo;
pub mod schema;

use std::path::Path;
use std::sync::{Mutex, MutexGuard};
use std::time::{SystemTime, UNIX_EPOCH};

use rusqlite::{Connection, OptionalExtension as _, Transaction};

use crate::error::{AppError, AppResult};

/// v2: the default list grew agent homes; a new key lets existing installs pick them up once.
pub const META_DEFAULT_ROOTS_SEEDED: &str = "default_roots_seeded_v2";
pub const META_WATCHER_ENABLED: &str = "watcher_enabled";
const META_SCHEMA_VERSION: &str = "schema_version";

/// Single writer behind a mutex: the scanner batches, the commands are short.
pub struct Db {
    conn: Mutex<Connection>,
}

impl Db {
    pub fn open(path: &Path) -> AppResult<Self> {
        if let Some(parent) = path.parent() {
            std::fs::create_dir_all(parent)?;
        }
        let conn = Connection::open(path)?;
        Self::from_connection(conn)
    }

    #[cfg(test)]
    pub fn open_in_memory() -> AppResult<Self> {
        Self::from_connection(Connection::open_in_memory()?)
    }

    fn from_connection(conn: Connection) -> AppResult<Self> {
        // execute_batch, not pragma_update: journal_mode answers with a row
        conn.execute_batch(
            "PRAGMA journal_mode = WAL;
             PRAGMA synchronous = NORMAL;
             PRAGMA foreign_keys = ON;
             PRAGMA busy_timeout = 5000;",
        )?;

        let db = Self {
            conn: Mutex::new(conn),
        };
        db.migrate()?;
        Ok(db)
    }

    fn lock(&self) -> AppResult<MutexGuard<'_, Connection>> {
        self.conn
            .lock()
            .map_err(|_| AppError::internal("database mutex poisoned"))
    }

    pub fn with_conn<T>(&self, f: impl FnOnce(&Connection) -> AppResult<T>) -> AppResult<T> {
        let conn = self.lock()?;
        f(&conn)
    }

    pub fn with_tx<T>(&self, f: impl FnOnce(&Transaction) -> AppResult<T>) -> AppResult<T> {
        let mut conn = self.lock()?;
        let tx = conn.transaction()?;
        let value = f(&tx)?;
        tx.commit()?;
        Ok(value)
    }

    fn migrate(&self) -> AppResult<()> {
        let conn = self.lock()?;
        conn.execute_batch(schema::MIGRATION_1)?;

        let version = conn
            .query_row(
                "SELECT value FROM meta WHERE key = ?1",
                [META_SCHEMA_VERSION],
                |row| row.get::<_, String>(0),
            )
            .optional()?
            .map(|value| {
                value
                    .parse::<i64>()
                    .map_err(|_| AppError::internal("invalid database schema version"))
            })
            .transpose()?
            .unwrap_or_default();

        if version > schema::SCHEMA_VERSION {
            return Err(AppError::internal(format!(
                "database schema version {version} is newer than supported version {}",
                schema::SCHEMA_VERSION
            )));
        }
        if version < 2 {
            conn.execute_batch(schema::MIGRATION_2)?;
        }
        if version < 3 {
            conn.execute_batch(schema::MIGRATION_3)?;
        }
        if version < 4 {
            conn.execute_batch(schema::MIGRATION_4)?;
        }
        if version < 5 {
            conn.execute_batch(schema::MIGRATION_5)?;
        }
        if version < 6 {
            conn.execute_batch(schema::MIGRATION_6)?;
        }
        if version < 7 {
            conn.execute_batch(schema::MIGRATION_7)?;
        }
        if version < 8 {
            conn.execute_batch(schema::MIGRATION_8)?;
        }
        if version < 9 {
            conn.execute_batch(schema::MIGRATION_9)?;
        }
        if version < 10 {
            conn.execute_batch(schema::MIGRATION_10)?;
        }
        if version < 11 {
            conn.execute_batch(schema::MIGRATION_11)?;
        }
        if version < 12 {
            conn.execute_batch(schema::MIGRATION_12)?;
        }
        if version < 13 {
            conn.execute_batch(schema::MIGRATION_13)?;
        }
        if version < 14 {
            conn.execute_batch(schema::MIGRATION_14)?;
        }

        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, ?2)
             ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            (META_SCHEMA_VERSION, schema::SCHEMA_VERSION.to_string()),
        )?;
        Ok(())
    }
}

pub fn get_meta(conn: &Connection, key: &str) -> AppResult<Option<String>> {
    let value = conn
        .query_row("SELECT value FROM meta WHERE key = ?1", [key], |row| {
            row.get::<_, String>(0)
        })
        .optional()?;
    Ok(value)
}

pub fn set_meta(conn: &Connection, key: &str, value: &str) -> AppResult<()> {
    conn.execute(
        "INSERT INTO meta (key, value) VALUES (?1, ?2)
         ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        (key, value),
    )?;
    Ok(())
}

pub fn get_meta_bool(conn: &Connection, key: &str, fallback: bool) -> AppResult<bool> {
    Ok(get_meta(conn, key)?
        .map(|value| value == "true")
        .unwrap_or(fallback))
}

pub fn now_ms() -> i64 {
    SystemTime::now()
        .duration_since(UNIX_EPOCH)
        .map(|elapsed| elapsed.as_millis() as i64)
        .unwrap_or_default()
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn migrating_is_idempotent() {
        let db = Db::open_in_memory().unwrap();
        db.migrate().unwrap();

        let version = db
            .with_conn(|conn| get_meta(conn, META_SCHEMA_VERSION))
            .unwrap();

        assert_eq!(version, Some(schema::SCHEMA_VERSION.to_string()));
    }

    #[test]
    fn migrating_from_version_one_adds_prompt_history() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(schema::MIGRATION_1).unwrap();
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, '1')",
            [META_SCHEMA_VERSION],
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();
        let prompt_tables: i64 = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM sqlite_master
                     WHERE type = 'table' AND name = 'prompt_history'",
                    [],
                    |row| row.get(0),
                )?)
            })
            .unwrap();

        assert_eq!(prompt_tables, 1);
        assert_eq!(
            db.with_conn(|conn| get_meta(conn, META_SCHEMA_VERSION))
                .unwrap(),
            Some(schema::SCHEMA_VERSION.to_string())
        );
    }

    #[test]
    fn migrating_from_version_two_adds_favorite_projects() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(schema::MIGRATION_1).unwrap();
        conn.execute_batch(schema::MIGRATION_2).unwrap();
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, '2')",
            [META_SCHEMA_VERSION],
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();
        let favorite_tables: i64 = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM sqlite_master
                     WHERE type = 'table' AND name = 'favorite_projects'",
                    [],
                    |row| row.get(0),
                )?)
            })
            .unwrap();

        assert_eq!(favorite_tables, 1);
        assert_eq!(
            db.with_conn(|conn| get_meta(conn, META_SCHEMA_VERSION))
                .unwrap(),
            Some(schema::SCHEMA_VERSION.to_string())
        );
    }

    #[test]
    fn migrating_from_version_three_adds_prompt_attachments() {
        let conn = Connection::open_in_memory().unwrap();
        conn.execute_batch(schema::MIGRATION_1).unwrap();
        conn.execute_batch(schema::MIGRATION_2).unwrap();
        conn.execute_batch(schema::MIGRATION_3).unwrap();
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, '3')",
            [META_SCHEMA_VERSION],
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();
        let attachment_tables: i64 = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM sqlite_master
                     WHERE type = 'table' AND name = 'prompt_attachments'",
                    [],
                    |row| row.get(0),
                )?)
            })
            .unwrap();

        assert_eq!(attachment_tables, 1);
        assert_eq!(
            db.with_conn(|conn| get_meta(conn, META_SCHEMA_VERSION))
                .unwrap(),
            Some(schema::SCHEMA_VERSION.to_string())
        );
    }

    #[test]
    fn migrating_from_version_four_adds_file_references() {
        let conn = Connection::open_in_memory().unwrap();
        for migration in [
            schema::MIGRATION_1,
            schema::MIGRATION_2,
            schema::MIGRATION_3,
            schema::MIGRATION_4,
        ] {
            conn.execute_batch(migration).unwrap();
        }
        conn.execute(
            "INSERT INTO meta (key, value) VALUES (?1, '4')",
            [META_SCHEMA_VERSION],
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();

        let counted = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM file_refs
                     JOIN files ON files.name IS NOT NULL AND files.refs_hash IS NULL",
                    [],
                    |row| row.get::<_, i64>(0),
                )?)
            })
            .unwrap();

        assert_eq!(counted, 0, "the new table and column answer queries");
    }

    #[test]
    fn migrating_from_version_six_renames_the_skill_kind_and_adds_aliases() {
        let conn = Connection::open_in_memory().unwrap();
        for migration in [
            schema::MIGRATION_1,
            schema::MIGRATION_2,
            schema::MIGRATION_3,
            schema::MIGRATION_4,
            schema::MIGRATION_5,
            schema::MIGRATION_6,
        ] {
            conn.execute_batch(migration).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO meta (key, value) VALUES ('schema_version', '6');
             INSERT INTO roots (id, path, enabled, added_at) VALUES (1, '/repo', 1, 0);
             INSERT INTO files (root_id, path, rel_path, kind, size, mtime_ns, hash, refs_hash,
                                first_seen_at)
             VALUES (1, '/repo/.claude/skills/a/SKILL.md', '.claude/skills/a/SKILL.md',
                     'claude-skill', 1, 1, 'h', 'h', 1),
                    (1, '/repo/.claude/agents/b.md', '.claude/agents/b.md',
                     'claude-agent', 1, 1, 'h2', 'h2', 1);",
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();

        let files = db
            .with_conn(|conn| files_repo::list(conn, &files_repo::FileFilter::default()))
            .unwrap();
        assert_eq!(
            files
                .iter()
                .map(|file| file.kind.as_str())
                .collect::<Vec<_>>(),
            ["claude-agent", "skill"]
        );
        assert!(files.iter().all(|file| file.aliases.is_empty()));
        let owed: i64 = db
            .with_conn(|conn| {
                Ok(conn.query_row(
                    "SELECT COUNT(*) FROM files
                     WHERE description_hash IS NULL AND real_path IS NULL",
                    [],
                    |row| row.get(0),
                )?)
            })
            .unwrap();
        assert_eq!(owed, 2, "migrated rows still owe their description");
    }

    #[test]
    fn migrating_from_version_eight_gives_old_answers_empty_parts_and_no_meta() {
        let conn = Connection::open_in_memory().unwrap();
        for migration in [
            schema::MIGRATION_1,
            schema::MIGRATION_2,
            schema::MIGRATION_3,
            schema::MIGRATION_4,
            schema::MIGRATION_5,
            schema::MIGRATION_6,
            schema::MIGRATION_7,
            schema::MIGRATION_8,
        ] {
            conn.execute_batch(migration).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO meta (key, value) VALUES ('schema_version', '8');
             INSERT INTO roots (id, path, enabled, added_at) VALUES (1, '/repo', 1, 0);
             INSERT INTO files (id, root_id, path, rel_path, kind, size, mtime_ns, hash,
                                first_seen_at)
             VALUES (1, 1, '/repo/SKILL.md', 'SKILL.md', 'skill', 1, 1, 'h', 0);
             INSERT INTO agent_conversations (id, file_id, title, created_at, updated_at)
             VALUES ('c', 1, 'Hi', 1, 1);
             INSERT INTO agent_messages (conversation_id, role, text, created_at)
             VALUES ('c', 'agent', 'Done.', 2);",
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();

        let stored = db
            .with_conn(|conn| agent_repo::messages(conn, "c"))
            .unwrap();
        assert_eq!(stored.len(), 1);
        assert_eq!(stored[0].text, "Done.");
        assert!(stored[0].parts.is_empty());
        assert_eq!(stored[0].meta, None);
        assert_eq!(
            db.with_conn(|conn| get_meta(conn, META_SCHEMA_VERSION))
                .unwrap(),
            Some(schema::SCHEMA_VERSION.to_string())
        );
    }

    #[test]
    fn migrating_from_version_twelve_pins_old_conversations_to_claude_and_keeps_held_sessions() {
        let conn = Connection::open_in_memory().unwrap();
        for migration in [
            schema::MIGRATION_1,
            schema::MIGRATION_2,
            schema::MIGRATION_3,
            schema::MIGRATION_4,
            schema::MIGRATION_5,
            schema::MIGRATION_6,
            schema::MIGRATION_7,
            schema::MIGRATION_8,
            schema::MIGRATION_9,
            schema::MIGRATION_10,
            schema::MIGRATION_11,
            schema::MIGRATION_12,
        ] {
            conn.execute_batch(migration).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO meta (key, value) VALUES ('schema_version', '12');
             INSERT INTO roots (id, path, enabled, added_at) VALUES (1, '/repo', 1, 0);
             INSERT INTO files (id, root_id, path, rel_path, kind, size, mtime_ns, hash,
                                first_seen_at)
             VALUES (1, 1, '/repo/SKILL.md', 'SKILL.md', 'skill', 1, 1, 'h', 0);
             INSERT INTO agent_conversations (id, file_id, title, started, created_at, updated_at)
             VALUES ('held', 1, 'Hi', 1, 1, 1), ('fresh', 1, 'Yo', 0, 1, 1);",
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();

        let held = db
            .with_conn(|conn| agent_repo::get(conn, "held"))
            .unwrap()
            .unwrap();
        let fresh = db
            .with_conn(|conn| agent_repo::get(conn, "fresh"))
            .unwrap()
            .unwrap();
        assert_eq!(held.agent_id, "claude-acp");
        assert_eq!(held.agent_session_id.as_deref(), Some("held"));
        assert_eq!(fresh.agent_session_id, None);
    }

    #[test]
    fn migrating_from_version_thirteen_adds_reviews_and_message_selections() {
        let conn = Connection::open_in_memory().unwrap();
        for migration in [
            schema::MIGRATION_1,
            schema::MIGRATION_2,
            schema::MIGRATION_3,
            schema::MIGRATION_4,
            schema::MIGRATION_5,
            schema::MIGRATION_6,
            schema::MIGRATION_7,
            schema::MIGRATION_8,
            schema::MIGRATION_9,
            schema::MIGRATION_10,
            schema::MIGRATION_11,
            schema::MIGRATION_12,
            schema::MIGRATION_13,
        ] {
            conn.execute_batch(migration).unwrap();
        }
        conn.execute_batch(
            "INSERT INTO meta (key, value) VALUES ('schema_version', '13');
             INSERT INTO explain_conversations (id, project_dir, title, created_at, updated_at)
             VALUES ('c', '/p', 'Hi', 1, 1);
             INSERT INTO explain_messages (conversation_id, role, text, created_at)
             VALUES ('c', 'you', 'Hi', 1);",
        )
        .unwrap();

        let db = Db::from_connection(conn).unwrap();

        let stored = db
            .with_conn(|conn| explain_repo::messages(conn, "c"))
            .unwrap();
        assert!(stored[0].selections.is_empty());
        assert!(db.with_conn(reviews_repo::recent).unwrap().is_empty());
    }

    #[test]
    fn a_failing_transaction_rolls_back() {
        let db = Db::open_in_memory().unwrap();

        let result: AppResult<()> = db.with_tx(|tx| {
            tx.execute(
                "INSERT INTO roots (path, enabled, added_at) VALUES ('/tmp/x', 1, 0)",
                [],
            )?;
            Err(AppError::internal("boom"))
        });

        assert!(result.is_err());
        let count: i64 = db
            .with_conn(|conn| {
                Ok(conn.query_row("SELECT COUNT(*) FROM roots", [], |row| row.get(0))?)
            })
            .unwrap();
        assert_eq!(count, 0);
    }
}
