use rusqlite::Connection;
use std::path::Path;
use std::sync::atomic::{AtomicBool, Ordering};
use std::sync::Mutex;

use crate::paths::AppPaths;

pub struct DbState {
    pub conn: Mutex<Connection>,
    pub bank_attached: AtomicBool,
}

impl DbState {
    pub fn init(paths: &AppPaths) -> Result<Self, String> {
        let conn = Connection::open(&paths.user_db)
            .map_err(|e| format!("打开用户数据库失败: {}", e))?;

        conn.execute_batch(
            "
            PRAGMA journal_mode = WAL;
            PRAGMA busy_timeout = 5000;
            PRAGMA foreign_keys = ON;
            ",
        )
        .map_err(|e| format!("配置 SQLite PRAGMA 失败: {}", e))?;

        Self::migrate(&conn)?;

        let mut attached = false;
        let active_bank_db = paths.active_bank_db();
        if active_bank_db.exists() {
            if let Some(bank_path_str) = active_bank_db.to_str() {
                if conn.execute("ATTACH DATABASE ?1 AS bank", [bank_path_str]).is_ok() {
                    let valid = conn
                        .query_row("SELECT COUNT(*) FROM bank.questions", [], |r| {
                            r.get::<_, i64>(0)
                        })
                        .is_ok();
                    if valid {
                        attached = true;
                    } else {
                        let _ = conn.execute("DETACH DATABASE bank", []);
                    }
                }
            }
        }

        Ok(Self {
            conn: Mutex::new(conn),
            bank_attached: AtomicBool::new(attached),
        })
    }

    pub fn is_bank_ready(&self) -> bool {
        self.bank_attached.load(Ordering::SeqCst)
    }

    pub fn detach_bank(&self) -> Result<(), String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if self.bank_attached.load(Ordering::SeqCst) {
            conn.execute("DETACH DATABASE bank", [])
                .map_err(|e| format!("卸载旧题库连接失败: {}", e))?;
            self.bank_attached.store(false, Ordering::SeqCst);
        }
        Ok(())
    }

    pub fn attach_bank(&self, bank_db: &Path) -> Result<i64, String> {
        let conn = self.conn.lock().map_err(|e| e.to_string())?;
        if self.bank_attached.load(Ordering::SeqCst) {
            let _ = conn.execute("DETACH DATABASE bank", []);
            self.bank_attached.store(false, Ordering::SeqCst);
        }
        let bank_path_str = bank_db
            .to_str()
            .ok_or_else(|| "题库路径包含非法 UTF-8 字符".to_string())?;
        conn.execute("ATTACH DATABASE ?1 AS bank", [bank_path_str])
            .map_err(|e| format!("挂载题库 bank.db 失败: {}", e))?;

        match conn.query_row("SELECT COUNT(*) FROM bank.questions", [], |r| {
            r.get::<_, i64>(0)
        }) {
            Ok(cnt) => {
                self.bank_attached.store(true, Ordering::SeqCst);
                Ok(cnt)
            }
            Err(e) => {
                let _ = conn.execute("DETACH DATABASE bank", []);
                Err(format!("题库校验失败（缺少 questions 表）: {}", e))
            }
        }
    }

    fn migrate(conn: &Connection) -> Result<(), String> {
        conn.execute_batch(
            "
            CREATE TABLE IF NOT EXISTS practice_sessions (
                id TEXT PRIMARY KEY,
                mode TEXT NOT NULL,
                title TEXT NOT NULL,
                status TEXT NOT NULL DEFAULT 'in_progress',
                config_json TEXT NOT NULL DEFAULT '{}',
                question_ids_json TEXT NOT NULL,
                current_index INTEGER NOT NULL DEFAULT 0,
                remaining_ms INTEGER,
                source_reminder_id INTEGER,
                started_at TEXT NOT NULL,
                finished_at TEXT,
                score_est INTEGER
            );

            CREATE TABLE IF NOT EXISTS answers (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                session_id TEXT NOT NULL,
                question_id TEXT NOT NULL,
                chosen TEXT,
                is_correct INTEGER NOT NULL DEFAULT 0,
                is_guessed INTEGER NOT NULL DEFAULT 0,
                is_flagged INTEGER NOT NULL DEFAULT 0,
                elapsed_ms INTEGER NOT NULL DEFAULT 0,
                answered_at TEXT NOT NULL,
                UNIQUE(session_id, question_id)
            );

            CREATE TABLE IF NOT EXISTS wrong_book (
                question_id TEXT PRIMARY KEY,
                wrong_count INTEGER NOT NULL DEFAULT 0,
                guess_count INTEGER NOT NULL DEFAULT 0,
                correct_streak INTEGER NOT NULL DEFAULT 0,
                last_wrong_at TEXT NOT NULL,
                last_correct_at TEXT,
                mastered INTEGER NOT NULL DEFAULT 0,
                manual_override INTEGER NOT NULL DEFAULT 0
            );

            CREATE TABLE IF NOT EXISTS reminders (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                type TEXT NOT NULL,
                interval_minutes INTEGER,
                time_hhmm TEXT,
                question_count INTEGER NOT NULL DEFAULT 5,
                target_part INTEGER DEFAULT 5,
                target_parts_json TEXT NOT NULL DEFAULT '',
                prefer_wrong INTEGER NOT NULL DEFAULT 1,
                enabled INTEGER NOT NULL DEFAULT 1,
                last_fired_at TEXT,
                snooze_until TEXT,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS reminder_log (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                reminder_id INTEGER NOT NULL,
                fired_at TEXT NOT NULL,
                action TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS daily_stats (
                date TEXT PRIMARY KEY,
                questions_done INTEGER NOT NULL DEFAULT 0,
                goal INTEGER NOT NULL DEFAULT 20
            );

            CREATE TABLE IF NOT EXISTS ai_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                question_id TEXT NOT NULL,
                role TEXT NOT NULL,
                content TEXT NOT NULL,
                model TEXT NOT NULL,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS settings (
                key TEXT PRIMARY KEY,
                value TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS vocab_book (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                word TEXT NOT NULL,
                word_lower TEXT NOT NULL UNIQUE,
                phonetic TEXT NOT NULL DEFAULT '',
                meaning TEXT NOT NULL DEFAULT '',
                note TEXT NOT NULL DEFAULT '',
                source_question_id TEXT,
                context_sentence TEXT NOT NULL DEFAULT '',
                lookup_count INTEGER NOT NULL DEFAULT 1,
                review_streak INTEGER NOT NULL DEFAULT 0,
                last_reviewed_at TEXT,
                mastered INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS core_vocab_progress (
                word_lower TEXT PRIMARY KEY,
                status TEXT NOT NULL DEFAULT 'unseen',
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS user_notes (
                id INTEGER PRIMARY KEY AUTOINCREMENT,
                title TEXT NOT NULL,
                category TEXT NOT NULL DEFAULT '刷题笔记',
                content_md TEXT NOT NULL DEFAULT '',
                question_id TEXT,
                pinned INTEGER NOT NULL DEFAULT 0,
                created_at TEXT NOT NULL,
                updated_at TEXT NOT NULL
            );

            CREATE TABLE IF NOT EXISTS guide_progress (
                file TEXT PRIMARY KEY,
                progress REAL NOT NULL DEFAULT 0.0,
                completed INTEGER NOT NULL DEFAULT 0,
                updated_at TEXT NOT NULL
            );

            CREATE INDEX IF NOT EXISTS idx_answers_question ON answers(question_id);
            CREATE INDEX IF NOT EXISTS idx_answers_session ON answers(session_id);
            CREATE INDEX IF NOT EXISTS idx_wrong_book_mastered ON wrong_book(mastered, last_wrong_at);
            CREATE INDEX IF NOT EXISTS idx_vocab_book_mastered ON vocab_book(mastered, created_at);
            CREATE INDEX IF NOT EXISTS idx_user_notes_updated ON user_notes(pinned DESC, updated_at DESC);
            ",
        )
        .map_err(|e| format!("初始化 user.db 表结构失败: {}", e))?;

        // Safe incremental column migrations for existing user.db
        let _ = conn.execute(
            "ALTER TABLE vocab_book ADD COLUMN phonetic TEXT NOT NULL DEFAULT ''",
            [],
        );
        let _ = conn.execute(
            "ALTER TABLE reminders ADD COLUMN target_parts_json TEXT NOT NULL DEFAULT ''",
            [],
        );

        // Default settings
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('theme', 'dark')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('page_img_filter', 'dark_invert')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('daily_goal', '20')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('close_to_tray', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('mute_after_goal', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('ai_base_url', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('ai_api_key', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('ai_model', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('study_scope', 'all')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('audio_autoplay', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('audio_rate', '1.0')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('flashcard_auto_pronounce', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('word_select_auto_pronounce', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_token', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_id', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_html_url', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_auto_backup', '0')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_auto_interval_min', '30')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_last_backup_at', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_last_hash', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('gist_last_status', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_mode', 'system')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_url', '')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_no_proxy', 'localhost,127.0.0.1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_use_ai', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_use_gist', '1')",
            [],
        )
        .map_err(|e| e.to_string())?;
        conn.execute(
            "INSERT OR IGNORE INTO settings(key, value) VALUES ('proxy_use_resources', '0')",
            [],
        )
        .map_err(|e| e.to_string())?;

        Ok(())
    }
}
