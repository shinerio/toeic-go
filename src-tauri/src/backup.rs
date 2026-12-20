use chrono::{Local, NaiveDateTime};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::fs;
use std::time::Duration;
use tauri::{AppHandle, Emitter, Manager, State};

use crate::db::DbState;
use crate::paths::AppPaths;
use crate::proxy::{build_client_for_feature, ProxyFeature};

const BACKUP_FILENAME: &str = "toeic-go-backup.json";
// GitHub Gist uses the alphabetically first filename as the Gist's display title;
// naming the summary file `toeic-go-backup` ensures it sorts before `toeic-go-backup.json`
// so the Gist displays cleanly as `toeic-go-backup` instead of `README.md`.
const BACKUP_SUMMARY_FILE: &str = "toeic-go-backup";
const LEGACY_README_FILE: &str = "README.md";
const GIST_DESCRIPTION: &str = "TOEIC Go 学习记录自动备份 (Git Gist)";

const LOCAL_ONLY_SETTINGS: &[&str] = &[
    "ai_api_key",
    "gist_token",
    "gist_id",
    "gist_html_url",
    "gist_auto_backup",
    "gist_auto_interval_min",
    "gist_last_backup_at",
    "gist_last_hash",
    "gist_last_status",
    "proxy_mode",
    "proxy_url",
    "proxy_no_proxy",
    "proxy_use_ai",
    "proxy_use_gist",
    "proxy_use_resources",
];

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn parse_iso(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S").ok()
}

/// Deterministic 64-bit FNV-1a hash for change detection without external crypto crates.
fn fnv1a_64_hex(bytes: &[u8]) -> String {
    let mut hash: u64 = 0xcbf29ce484222325;
    for &b in bytes {
        hash ^= b as u64;
        hash = hash.wrapping_mul(0x100000001b3);
    }
    format!("{:016x}", hash)
}

fn read_setting(conn: &rusqlite::Connection, key: &str) -> String {
    conn.query_row("SELECT value FROM settings WHERE key = ?1", [key], |r| {
        r.get::<_, String>(0)
    })
    .unwrap_or_default()
}

fn write_setting(conn: &rusqlite::Connection, key: &str, value: &str) -> Result<(), String> {
    conn.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Snapshot DTOs ----------

#[derive(Serialize, Deserialize, Clone)]
struct SessionRow {
    id: String,
    mode: String,
    title: String,
    status: String,
    config_json: String,
    question_ids_json: String,
    current_index: i64,
    remaining_ms: Option<i64>,
    source_reminder_id: Option<i64>,
    started_at: String,
    finished_at: Option<String>,
    score_est: Option<i64>,
}

#[derive(Serialize, Deserialize, Clone)]
struct AnswerRow {
    session_id: String,
    question_id: String,
    chosen: Option<String>,
    is_correct: i64,
    is_guessed: i64,
    is_flagged: i64,
    elapsed_ms: i64,
    answered_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct WrongBookRow {
    question_id: String,
    wrong_count: i64,
    guess_count: i64,
    correct_streak: i64,
    last_wrong_at: String,
    last_correct_at: Option<String>,
    mastered: i64,
    manual_override: i64,
}

#[derive(Serialize, Deserialize, Clone)]
struct VocabBookRow {
    word: String,
    word_lower: String,
    phonetic: String,
    meaning: String,
    note: String,
    source_question_id: Option<String>,
    context_sentence: String,
    lookup_count: i64,
    review_streak: i64,
    last_reviewed_at: Option<String>,
    mastered: i64,
    created_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct CoreVocabRow {
    word_lower: String,
    status: String,
    updated_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct UserNoteRow {
    title: String,
    category: String,
    content_md: String,
    question_id: Option<String>,
    pinned: i64,
    created_at: String,
    updated_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct AiNoteRow {
    question_id: String,
    role: String,
    content: String,
    model: String,
    created_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct DailyStatRow {
    date: String,
    questions_done: i64,
    goal: i64,
}

#[derive(Serialize, Deserialize, Clone)]
struct ReminderRow {
    r#type: String,
    interval_minutes: Option<i64>,
    time_hhmm: Option<String>,
    question_count: i64,
    target_part: Option<i64>,
    #[serde(default)]
    target_parts_json: String,
    prefer_wrong: i64,
    enabled: i64,
    last_fired_at: Option<String>,
    snooze_until: Option<String>,
    created_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct SettingRow {
    key: String,
    value: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct GuideProgressRow {
    file: String,
    progress: f64,
    completed: i64,
    updated_at: String,
}

#[derive(Serialize, Deserialize, Clone)]
struct BackupPayloadData {
    practice_sessions: Vec<SessionRow>,
    answers: Vec<AnswerRow>,
    wrong_book: Vec<WrongBookRow>,
    vocab_book: Vec<VocabBookRow>,
    core_vocab_progress: Vec<CoreVocabRow>,
    user_notes: Vec<UserNoteRow>,
    ai_notes: Vec<AiNoteRow>,
    daily_stats: Vec<DailyStatRow>,
    reminders: Vec<ReminderRow>,
    settings: Vec<SettingRow>,
    #[serde(default)]
    guide_progress: Vec<GuideProgressRow>,
}

#[derive(Serialize, Deserialize, Clone)]
struct BackupSnapshot {
    schema_version: i64,
    app_version: String,
    exported_at: String,
    data: BackupPayloadData,
}

#[derive(Serialize, Clone)]
pub struct GistStatusDto {
    pub has_token: bool,
    pub gist_id: String,
    pub html_url: String,
    pub auto_backup: bool,
    pub auto_interval_min: i64,
    pub last_backup_at: String,
    pub last_status: String,
}

#[derive(Serialize, Clone)]
pub struct GistBackupResultDto {
    pub gist_id: String,
    pub html_url: String,
    pub backed_up_at: String,
    pub skipped_unchanged: bool,
    pub summary: String,
}

#[derive(Serialize, Clone)]
pub struct GistRestoreResultDto {
    pub gist_id: String,
    pub exported_at: String,
    pub safety_backup_path: String,
    pub summary: String,
}

// ---------- Export & Hash ----------

fn export_snapshot_data(conn: &rusqlite::Connection) -> Result<BackupPayloadData, String> {
    let practice_sessions = {
        let mut stmt = conn
            .prepare(
                "SELECT id, mode, title, status, config_json, question_ids_json, current_index, remaining_ms, source_reminder_id, started_at, finished_at, score_est FROM practice_sessions ORDER BY started_at ASC, id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(SessionRow {
                    id: r.get(0)?,
                    mode: r.get(1)?,
                    title: r.get(2)?,
                    status: r.get(3)?,
                    config_json: r.get(4)?,
                    question_ids_json: r.get(5)?,
                    current_index: r.get(6)?,
                    remaining_ms: r.get(7)?,
                    source_reminder_id: r.get(8)?,
                    started_at: r.get(9)?,
                    finished_at: r.get(10)?,
                    score_est: r.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let answers = {
        let mut stmt = conn
            .prepare(
                "SELECT session_id, question_id, chosen, is_correct, is_guessed, is_flagged, elapsed_ms, answered_at FROM answers ORDER BY session_id ASC, question_id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(AnswerRow {
                    session_id: r.get(0)?,
                    question_id: r.get(1)?,
                    chosen: r.get(2)?,
                    is_correct: r.get(3)?,
                    is_guessed: r.get(4)?,
                    is_flagged: r.get(5)?,
                    elapsed_ms: r.get(6)?,
                    answered_at: r.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let wrong_book = {
        let mut stmt = conn
            .prepare(
                "SELECT question_id, wrong_count, guess_count, correct_streak, last_wrong_at, last_correct_at, mastered, manual_override FROM wrong_book ORDER BY question_id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(WrongBookRow {
                    question_id: r.get(0)?,
                    wrong_count: r.get(1)?,
                    guess_count: r.get(2)?,
                    correct_streak: r.get(3)?,
                    last_wrong_at: r.get(4)?,
                    last_correct_at: r.get(5)?,
                    mastered: r.get(6)?,
                    manual_override: r.get(7)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let vocab_book = {
        let mut stmt = conn
            .prepare(
                "SELECT word, word_lower, phonetic, meaning, note, source_question_id, context_sentence, lookup_count, review_streak, last_reviewed_at, mastered, created_at FROM vocab_book ORDER BY word_lower ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(VocabBookRow {
                    word: r.get(0)?,
                    word_lower: r.get(1)?,
                    phonetic: r.get(2)?,
                    meaning: r.get(3)?,
                    note: r.get(4)?,
                    source_question_id: r.get(5)?,
                    context_sentence: r.get(6)?,
                    lookup_count: r.get(7)?,
                    review_streak: r.get(8)?,
                    last_reviewed_at: r.get(9)?,
                    mastered: r.get(10)?,
                    created_at: r.get(11)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let core_vocab_progress = {
        let mut stmt = conn
            .prepare("SELECT word_lower, status, updated_at FROM core_vocab_progress ORDER BY word_lower ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(CoreVocabRow {
                    word_lower: r.get(0)?,
                    status: r.get(1)?,
                    updated_at: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let user_notes = {
        let mut stmt = conn
            .prepare(
                "SELECT title, category, content_md, question_id, pinned, created_at, updated_at FROM user_notes ORDER BY created_at ASC, title ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(UserNoteRow {
                    title: r.get(0)?,
                    category: r.get(1)?,
                    content_md: r.get(2)?,
                    question_id: r.get(3)?,
                    pinned: r.get(4)?,
                    created_at: r.get(5)?,
                    updated_at: r.get(6)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let ai_notes = {
        let mut stmt = conn
            .prepare(
                "SELECT question_id, role, content, model, created_at FROM ai_notes ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(AiNoteRow {
                    question_id: r.get(0)?,
                    role: r.get(1)?,
                    content: r.get(2)?,
                    model: r.get(3)?,
                    created_at: r.get(4)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let daily_stats = {
        let mut stmt = conn
            .prepare("SELECT date, questions_done, goal FROM daily_stats ORDER BY date ASC")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(DailyStatRow {
                    date: r.get(0)?,
                    questions_done: r.get(1)?,
                    goal: r.get(2)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let reminders = {
        let mut stmt = conn
            .prepare(
                "SELECT type, interval_minutes, time_hhmm, question_count, target_part, target_parts_json, prefer_wrong, enabled, last_fired_at, snooze_until, created_at FROM reminders ORDER BY id ASC",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                Ok(ReminderRow {
                    r#type: r.get(0)?,
                    interval_minutes: r.get(1)?,
                    time_hhmm: r.get(2)?,
                    question_count: r.get(3)?,
                    target_part: r.get(4)?,
                    target_parts_json: r.get::<_, Option<String>>(5)?.unwrap_or_default(),
                    prefer_wrong: r.get(6)?,
                    enabled: r.get(7)?,
                    last_fired_at: r.get(8)?,
                    snooze_until: r.get(9)?,
                    created_at: r.get(10)?,
                })
            })
            .map_err(|e| e.to_string())?
            .collect::<Result<Vec<_>, _>>()
            .map_err(|e| e.to_string())?;
        rows
    };

    let settings = {
        let mut stmt = conn
            .prepare("SELECT key, value FROM settings ORDER BY key ASC")
            .map_err(|e| e.to_string())?;
        let rows: Vec<SettingRow> = stmt
            .query_map([], |r| {
                Ok(SettingRow {
                    key: r.get(0)?,
                    value: r.get(1)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .filter(|row| !LOCAL_ONLY_SETTINGS.contains(&row.key.as_str()))
            .collect();
        rows
    };

    let guide_progress = {
        let mut stmt = conn
            .prepare("SELECT file, progress, completed, updated_at FROM guide_progress ORDER BY file ASC")
            .map_err(|e| e.to_string())?;
        let rows: Vec<GuideProgressRow> = stmt
            .query_map([], |r| {
                Ok(GuideProgressRow {
                    file: r.get(0)?,
                    progress: r.get(1)?,
                    completed: r.get(2)?,
                    updated_at: r.get(3)?,
                })
            })
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        rows
    };

    Ok(BackupPayloadData {
        practice_sessions,
        answers,
        wrong_book,
        vocab_book,
        core_vocab_progress,
        user_notes,
        ai_notes,
        daily_stats,
        reminders,
        settings,
        guide_progress,
    })
}

fn summarize_data(data: &BackupPayloadData) -> String {
    format!(
        "{} 条作答 · {} 道错题 · {} 个生词 · {} 词核心进度 · {} 篇笔记",
        data.answers.len(),
        data.wrong_book.len(),
        data.vocab_book.len(),
        data.core_vocab_progress.len(),
        data.user_notes.len(),
    )
}

fn build_readme_md(snapshot: &BackupSnapshot) -> String {
    let d = &snapshot.data;
    format!(
        "# TOEIC Go 学习记录自动备份 (GitHub Gist)\n\n\
         > 本私密 Gist 由 **TOEIC Go v{}** 自动生成并维护（底层为 Git 仓库，保留每次备份的历史版本）。敏感凭证（AI API Key、GitHub Token）不会上传。\n\n\
         - **最近备份时间**：`{}`\n\
         - **练习/模考会话**：{} 场\n\
         - **累计作答记录**：{} 条\n\
         - **错题本条目**：{} 题\n\
         - **个人陌生词库**：{} 词\n\
         - **核心词表进度**：{} 词\n\
         - **个人 Markdown 笔记**：{} 篇\n\
         - **AI 逐题对话记录**：{} 条\n\
         - **打卡天数**：{} 天\n",
        snapshot.app_version,
        snapshot.exported_at,
        d.practice_sessions.len(),
        d.answers.len(),
        d.wrong_book.len(),
        d.vocab_book.len(),
        d.core_vocab_progress.len(),
        d.user_notes.len(),
        d.ai_notes.len(),
        d.daily_stats.len(),
    )
}

fn build_github_client(db: &DbState, token: &str) -> Result<reqwest::Client, String> {
    let mut headers = reqwest::header::HeaderMap::new();
    let auth_val = reqwest::header::HeaderValue::from_str(&format!("Bearer {}", token.trim()))
        .map_err(|_| "GitHub Token 包含非法字符".to_string())?;
    headers.insert(reqwest::header::AUTHORIZATION, auth_val);
    headers.insert(
        reqwest::header::ACCEPT,
        reqwest::header::HeaderValue::from_static("application/vnd.github+json"),
    );
    headers.insert(
        reqwest::header::USER_AGENT,
        reqwest::header::HeaderValue::from_static("toeic-go-backup"),
    );
    headers.insert(
        "X-GitHub-Api-Version",
        reqwest::header::HeaderValue::from_static("2022-11-28"),
    );
    build_client_for_feature(db, ProxyFeature::Gist, |b| {
        b.default_headers(headers).timeout(Duration::from_secs(30))
    })
}

async fn perform_gist_backup_internal(
    db: &DbState,
    force: bool,
) -> Result<GistBackupResultDto, String> {
    let (token, existing_gist_id, existing_url, last_hash, snapshot, content_hash) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        let token = read_setting(&conn, "gist_token").trim().to_string();
        if token.is_empty() {
            return Err("请先填写 GitHub Personal Access Token（需勾选 gist 权限）".to_string());
        }
        let existing_gist_id = read_setting(&conn, "gist_id").trim().to_string();
        let existing_url = read_setting(&conn, "gist_html_url").trim().to_string();
        let last_hash = read_setting(&conn, "gist_last_hash").trim().to_string();
        let data = export_snapshot_data(&conn)?;
        let hash_bytes = serde_json::to_vec(&data).map_err(|e| e.to_string())?;
        let content_hash = fnv1a_64_hex(&hash_bytes);
        let snapshot = BackupSnapshot {
            schema_version: 1,
            app_version: env!("CARGO_PKG_VERSION").to_string(),
            exported_at: now_iso(),
            data,
        };
        (
            token,
            existing_gist_id,
            existing_url,
            last_hash,
            snapshot,
            content_hash,
        )
    };

    let summary = summarize_data(&snapshot.data);

    // Skip network push if data has not changed since last successful backup
    if !force && !existing_gist_id.is_empty() && content_hash == last_hash {
        return Ok(GistBackupResultDto {
            gist_id: existing_gist_id,
            html_url: existing_url,
            backed_up_at: snapshot.exported_at,
            skipped_unchanged: true,
            summary,
        });
    }

    let compact = serde_json::to_string(&snapshot).map_err(|e| e.to_string())?;
    let json_content = if compact.len() < 1_500_000 {
        serde_json::to_string_pretty(&snapshot).unwrap_or(compact)
    } else {
        compact
    };
    let summary_content = build_readme_md(&snapshot);

    let client = build_github_client(db, &token)?;
    let resp = if existing_gist_id.is_empty() {
        let body = serde_json::json!({
            "description": GIST_DESCRIPTION,
            "public": false,
            "files": {
                BACKUP_SUMMARY_FILE: { "content": summary_content },
                BACKUP_FILENAME: { "content": json_content },
            }
        });
        client
            .post("https://api.github.com/gists")
            .json(&body)
            .send()
            .await
            .map_err(|e| format!("连接 GitHub Gist 失败: {}", e))?
    } else {
        // Also delete legacy README.md if present so existing Gists rename to `toeic-go-backup`
        let body_with_cleanup = serde_json::json!({
            "description": GIST_DESCRIPTION,
            "files": {
                LEGACY_README_FILE: serde_json::Value::Null,
                BACKUP_SUMMARY_FILE: { "content": summary_content },
                BACKUP_FILENAME: { "content": json_content },
            }
        });
        let first = client
            .patch(format!("https://api.github.com/gists/{}", existing_gist_id))
            .json(&body_with_cleanup)
            .send()
            .await
            .map_err(|e| format!("更新 GitHub Gist 失败: {}", e))?;
        if first.status().as_u16() == 422 {
            let body_plain = serde_json::json!({
                "description": GIST_DESCRIPTION,
                "files": {
                    BACKUP_SUMMARY_FILE: { "content": summary_content },
                    BACKUP_FILENAME: { "content": json_content },
                }
            });
            client
                .patch(format!("https://api.github.com/gists/{}", existing_gist_id))
                .json(&body_plain)
                .send()
                .await
                .map_err(|e| format!("更新 GitHub Gist 失败: {}", e))?
        } else {
            first
        }
    };

    let status = resp.status();
    let resp_text = resp.text().await.unwrap_or_default();
    if !status.is_success() {
        let msg = serde_json::from_str::<serde_json::Value>(&resp_text)
            .ok()
            .and_then(|v| v.get("message").and_then(|m| m.as_str()).map(|s| s.to_string()))
            .unwrap_or_else(|| resp_text.chars().take(180).collect());
        let err_str = format!("GitHub API 返回 {}：{}", status.as_u16(), msg);
        if let Ok(conn) = db.conn.lock() {
            let _ = write_setting(&conn, "gist_last_status", &err_str);
        }
        return Err(err_str);
    }

    let parsed: serde_json::Value = serde_json::from_str(&resp_text)
        .map_err(|e| format!("解析 Gist 响应失败: {}", e))?;
    let gist_id = parsed
        .get("id")
        .and_then(|v| v.as_str())
        .unwrap_or(&existing_gist_id)
        .to_string();
    let html_url = parsed
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or(&existing_url)
        .to_string();
    let backed_up_at = snapshot.exported_at.clone();

    {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        write_setting(&conn, "gist_id", &gist_id)?;
        write_setting(&conn, "gist_html_url", &html_url)?;
        write_setting(&conn, "gist_last_backup_at", &backed_up_at)?;
        write_setting(&conn, "gist_last_hash", &content_hash)?;
        write_setting(&conn, "gist_last_status", "ok")?;
    }

    Ok(GistBackupResultDto {
        gist_id,
        html_url,
        backed_up_at,
        skipped_unchanged: false,
        summary,
    })
}

// ---------- Tauri Commands ----------

#[tauri::command]
pub fn get_gist_backup_status(db: State<'_, DbState>) -> Result<GistStatusDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let token = read_setting(&conn, "gist_token");
    let gist_id = read_setting(&conn, "gist_id");
    let html_url = read_setting(&conn, "gist_html_url");
    let auto_backup = read_setting(&conn, "gist_auto_backup") == "1";
    let auto_interval_min = read_setting(&conn, "gist_auto_interval_min")
        .parse::<i64>()
        .unwrap_or(30)
        .clamp(5, 1440);
    let last_backup_at = read_setting(&conn, "gist_last_backup_at");
    let last_status = read_setting(&conn, "gist_last_status");

    Ok(GistStatusDto {
        has_token: !token.trim().is_empty(),
        gist_id,
        html_url,
        auto_backup,
        auto_interval_min,
        last_backup_at,
        last_status,
    })
}

#[tauri::command]
pub async fn test_gist_connection(db: State<'_, DbState>) -> Result<String, String> {
    let (token, gist_id) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        (
            read_setting(&conn, "gist_token").trim().to_string(),
            read_setting(&conn, "gist_id").trim().to_string(),
        )
    };
    if token.is_empty() {
        return Err("请先填写 GitHub Token".to_string());
    }

    let client = build_github_client(&db, &token)?;
    let user_resp = client
        .get("https://api.github.com/user")
        .send()
        .await
        .map_err(|e| format!("无法连接 GitHub API: {}", e))?;

    if !user_resp.status().is_success() {
        return Err(format!(
            "Token 校验失败（HTTP {}），请检查 Token 是否有效或已过期",
            user_resp.status().as_u16()
        ));
    }
    let scopes_hdr = user_resp
        .headers()
        .get("x-oauth-scopes")
        .and_then(|v| v.to_str().ok())
        .unwrap_or("")
        .to_string();
    let user_json: serde_json::Value = user_resp
        .json()
        .await
        .map_err(|e| format!("解析用户信息失败: {}", e))?;
    let login = user_json
        .get("login")
        .and_then(|v| v.as_str())
        .unwrap_or("unknown");

    // Classic PAT returns x-oauth-scopes; warn clearly if gist scope is missing
    if !scopes_hdr.is_empty() && !scopes_hdr.split(',').any(|s| s.trim() == "gist") {
        return Err(format!(
            "已识别账号 @{}，但该 Token 未勾选 `gist` 权限（当前权限：{}）",
            login, scopes_hdr
        ));
    }

    if !gist_id.is_empty() {
        let g_resp = client
            .get(format!("https://api.github.com/gists/{}", gist_id))
            .send()
            .await
            .map_err(|e| format!("校验 Gist ID 失败: {}", e))?;
        if !g_resp.status().is_success() {
            return Err(format!(
                "账号 @{} 认证通过，但找不到 Gist ID `{}`（HTTP {}），留空即可自动创建新 Gist",
                login,
                gist_id,
                g_resp.status().as_u16()
            ));
        }
        return Ok(format!("连接成功：@{} · 已关联现有私密 Gist", login));
    }

    Ok(format!(
        "连接成功：@{} · 首次备份将自动创建私密 Gist",
        login
    ))
}

#[tauri::command]
pub async fn backup_to_gist(
    db: State<'_, DbState>,
    force: Option<bool>,
) -> Result<GistBackupResultDto, String> {
    perform_gist_backup_internal(&db, force.unwrap_or(true)).await
}

#[tauri::command]
pub async fn restore_from_gist(
    db: State<'_, DbState>,
    paths: State<'_, AppPaths>,
) -> Result<GistRestoreResultDto, String> {
    let (token, mut gist_id) = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        (
            read_setting(&conn, "gist_token").trim().to_string(),
            read_setting(&conn, "gist_id").trim().to_string(),
        )
    };
    if token.is_empty() {
        return Err("请先填写 GitHub Token".to_string());
    }

    let client = build_github_client(&db, &token)?;

    // Auto-discover latest TOEIC Go backup Gist if user left Gist ID empty (ideal on a new PC)
    if gist_id.is_empty() {
        let list_resp = client
            .get("https://api.github.com/gists?per_page=30")
            .send()
            .await
            .map_err(|e| format!("查询 Gist 列表失败: {}", e))?;
        if !list_resp.status().is_success() {
            return Err(format!(
                "获取 Gist 列表失败（HTTP {}）",
                list_resp.status().as_u16()
            ));
        }
        let gists: Vec<serde_json::Value> = list_resp
            .json()
            .await
            .map_err(|e| format!("解析 Gist 列表失败: {}", e))?;
        if let Some(found) = gists.into_iter().find(|g| {
            g.get("files")
                .and_then(|f| f.as_object())
                .map(|m| m.contains_key(BACKUP_FILENAME))
                .unwrap_or(false)
        }) {
            if let Some(id) = found.get("id").and_then(|v| v.as_str()) {
                gist_id = id.to_string();
            }
        }
    }

    if gist_id.is_empty() {
        return Err(format!(
            "未在当前 GitHub 账号下找到包含 `{}` 的备份 Gist，请先执行一次备份或手动填写 Gist ID",
            BACKUP_FILENAME
        ));
    }

    let resp = client
        .get(format!("https://api.github.com/gists/{}", gist_id))
        .send()
        .await
        .map_err(|e| format!("读取 Gist 失败: {}", e))?;
    if !resp.status().is_success() {
        return Err(format!(
            "读取 Gist `{}` 失败（HTTP {}）",
            gist_id,
            resp.status().as_u16()
        ));
    }
    let gist_json: serde_json::Value = resp
        .json()
        .await
        .map_err(|e| format!("解析 Gist 内容失败: {}", e))?;
    let html_url = gist_json
        .get("html_url")
        .and_then(|v| v.as_str())
        .unwrap_or("")
        .to_string();

    let file_obj = gist_json
        .get("files")
        .and_then(|f| f.get(BACKUP_FILENAME))
        .ok_or_else(|| format!("该 Gist 中不包含 `{}` 备份文件", BACKUP_FILENAME))?;

    let truncated = file_obj
        .get("truncated")
        .and_then(|v| v.as_bool())
        .unwrap_or(false);
    let raw_content = if truncated {
        let raw_url = file_obj
            .get("raw_url")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "备份文件较大且缺少 raw_url".to_string())?;
        client
            .get(raw_url)
            .send()
            .await
            .map_err(|e| format!("下载完整备份文件失败: {}", e))?
            .text()
            .await
            .map_err(|e| format!("读取完整备份内容失败: {}", e))?
    } else {
        file_obj
            .get("content")
            .and_then(|v| v.as_str())
            .ok_or_else(|| "备份文件内容为空".to_string())?
            .to_string()
    };

    let snapshot: BackupSnapshot = serde_json::from_str(&raw_content)
        .map_err(|e| format!("备份 JSON 格式校验失败: {}", e))?;
    if snapshot.schema_version != 1 {
        return Err(format!(
            "不支持的备份版本 schema_version={}",
            snapshot.schema_version
        ));
    }

    let summary = summarize_data(&snapshot.data);
    let hash_bytes = serde_json::to_vec(&snapshot.data).map_err(|e| e.to_string())?;
    let restored_hash = fnv1a_64_hex(&hash_bytes);

    // Safety first: flush WAL and create a local .bak copy before overwriting user tables
    let stamp = Local::now().format("%Y%m%d-%H%M%S").to_string();
    let safety_backup = paths
        .data_dir
        .join(format!("user.db.before-restore-{}.bak", stamp));

    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;
    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
    if paths.user_db.exists() {
        fs::copy(&paths.user_db, &safety_backup)
            .map_err(|e| format!("创建恢复前本地安全副本失败: {}", e))?;
    }

    let tx = conn
        .transaction_with_behavior(rusqlite::TransactionBehavior::Immediate)
        .map_err(|e| format!("开启恢复事务失败: {}", e))?;

    tx.execute_batch(
        "
        DELETE FROM answers;
        DELETE FROM practice_sessions;
        DELETE FROM wrong_book;
        DELETE FROM vocab_book;
        DELETE FROM core_vocab_progress;
        DELETE FROM user_notes;
        DELETE FROM ai_notes;
        DELETE FROM daily_stats;
        DELETE FROM reminders;
        DELETE FROM guide_progress;
        ",
    )
    .map_err(|e| format!("清理旧表失败: {}", e))?;

    for s in &snapshot.data.practice_sessions {
        tx.execute(
            "INSERT INTO practice_sessions (id, mode, title, status, config_json, question_ids_json, current_index, remaining_ms, source_reminder_id, started_at, finished_at, score_est)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                s.id,
                s.mode,
                s.title,
                s.status,
                s.config_json,
                s.question_ids_json,
                s.current_index,
                s.remaining_ms,
                s.source_reminder_id,
                s.started_at,
                s.finished_at,
                s.score_est
            ],
        )
        .map_err(|e| format!("恢复会话失败: {}", e))?;
    }

    for a in &snapshot.data.answers {
        tx.execute(
            "INSERT OR REPLACE INTO answers (session_id, question_id, chosen, is_correct, is_guessed, is_flagged, elapsed_ms, answered_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                a.session_id,
                a.question_id,
                a.chosen,
                a.is_correct,
                a.is_guessed,
                a.is_flagged,
                a.elapsed_ms,
                a.answered_at
            ],
        )
        .map_err(|e| format!("恢复作答记录失败: {}", e))?;
    }

    for w in &snapshot.data.wrong_book {
        tx.execute(
            "INSERT OR REPLACE INTO wrong_book (question_id, wrong_count, guess_count, correct_streak, last_wrong_at, last_correct_at, mastered, manual_override)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8)",
            params![
                w.question_id,
                w.wrong_count,
                w.guess_count,
                w.correct_streak,
                w.last_wrong_at,
                w.last_correct_at,
                w.mastered,
                w.manual_override
            ],
        )
        .map_err(|e| format!("恢复错题本失败: {}", e))?;
    }

    for v in &snapshot.data.vocab_book {
        tx.execute(
            "INSERT OR REPLACE INTO vocab_book (word, word_lower, phonetic, meaning, note, source_question_id, context_sentence, lookup_count, review_streak, last_reviewed_at, mastered, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11, ?12)",
            params![
                v.word,
                v.word_lower,
                v.phonetic,
                v.meaning,
                v.note,
                v.source_question_id,
                v.context_sentence,
                v.lookup_count,
                v.review_streak,
                v.last_reviewed_at,
                v.mastered,
                v.created_at
            ],
        )
        .map_err(|e| format!("恢复生词本失败: {}", e))?;
    }

    for c in &snapshot.data.core_vocab_progress {
        tx.execute(
            "INSERT OR REPLACE INTO core_vocab_progress (word_lower, status, updated_at) VALUES (?1, ?2, ?3)",
            params![c.word_lower, c.status, c.updated_at],
        )
        .map_err(|e| format!("恢复核心词进度失败: {}", e))?;
    }

    for n in &snapshot.data.user_notes {
        tx.execute(
            "INSERT INTO user_notes (title, category, content_md, question_id, pinned, created_at, updated_at) VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)",
            params![
                n.title,
                n.category,
                n.content_md,
                n.question_id,
                n.pinned,
                n.created_at,
                n.updated_at
            ],
        )
        .map_err(|e| format!("恢复个人笔记失败: {}", e))?;
    }

    for an in &snapshot.data.ai_notes {
        tx.execute(
            "INSERT INTO ai_notes (question_id, role, content, model, created_at) VALUES (?1, ?2, ?3, ?4, ?5)",
            params![an.question_id, an.role, an.content, an.model, an.created_at],
        )
        .map_err(|e| format!("恢复 AI 笔记失败: {}", e))?;
    }

    for ds in &snapshot.data.daily_stats {
        tx.execute(
            "INSERT OR REPLACE INTO daily_stats (date, questions_done, goal) VALUES (?1, ?2, ?3)",
            params![ds.date, ds.questions_done, ds.goal],
        )
        .map_err(|e| format!("恢复打卡统计失败: {}", e))?;
    }

    for gp in &snapshot.data.guide_progress {
        tx.execute(
            "INSERT OR REPLACE INTO guide_progress (file, progress, completed, updated_at) VALUES (?1, ?2, ?3, ?4)",
            params![gp.file, gp.progress, gp.completed, gp.updated_at],
        )
        .map_err(|e| format!("恢复速查手册阅读进度失败: {}", e))?;
    }

    for r in &snapshot.data.reminders {
        tx.execute(
            "INSERT INTO reminders (type, interval_minutes, time_hhmm, question_count, target_part, target_parts_json, prefer_wrong, enabled, last_fired_at, snooze_until, created_at)
             VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, ?8, ?9, ?10, ?11)",
            params![
                r.r#type,
                r.interval_minutes,
                r.time_hhmm,
                r.question_count,
                r.target_part,
                r.target_parts_json,
                r.prefer_wrong,
                r.enabled,
                r.last_fired_at,
                r.snooze_until,
                r.created_at
            ],
        )
        .map_err(|e| format!("恢复提醒规则失败: {}", e))?;
    }

    // Restore non-sensitive preferences while keeping local credentials & gist sync config intact
    for st in &snapshot.data.settings {
        if LOCAL_ONLY_SETTINGS.contains(&st.key.as_str()) {
            continue;
        }
        tx.execute(
            "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            params![st.key, st.value],
        )
        .map_err(|e| format!("恢复偏好设置失败: {}", e))?;
    }

    tx.execute(
        "INSERT INTO settings(key, value) VALUES ('gist_id', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [&gist_id],
    )
    .map_err(|e| e.to_string())?;
    if !html_url.is_empty() {
        tx.execute(
            "INSERT INTO settings(key, value) VALUES ('gist_html_url', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
            [&html_url],
        )
        .map_err(|e| e.to_string())?;
    }
    tx.execute(
        "INSERT INTO settings(key, value) VALUES ('gist_last_hash', ?1) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [&restored_hash],
    )
    .map_err(|e| e.to_string())?;
    tx.execute(
        "INSERT INTO settings(key, value) VALUES ('gist_last_status', 'ok') ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        [],
    )
    .map_err(|e| e.to_string())?;

    tx.commit().map_err(|e| format!("提交恢复事务失败: {}", e))?;

    Ok(GistRestoreResultDto {
        gist_id,
        exported_at: snapshot.exported_at,
        safety_backup_path: safety_backup.to_string_lossy().to_string(),
        summary,
    })
}

/// Spawn 60-second background auto-backup scheduler in Rust (Single Owner).
/// Only pushes to Gist when enabled, token configured, interval elapsed, AND local study data changed.
pub fn spawn_auto_backup_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(60));
        // Skip immediate startup tick
        ticker.tick().await;
        loop {
            ticker.tick().await;
            let should_run = {
                let Some(db) = app.try_state::<DbState>() else {
                    continue;
                };
                let Ok(conn) = db.conn.lock() else { continue };
                let enabled = read_setting(&conn, "gist_auto_backup") == "1";
                let has_token = !read_setting(&conn, "gist_token").trim().is_empty();
                if !enabled || !has_token {
                    false
                } else {
                    let interval_min = read_setting(&conn, "gist_auto_interval_min")
                        .parse::<i64>()
                        .unwrap_or(30)
                        .clamp(5, 1440);
                    let last_at = read_setting(&conn, "gist_last_backup_at");
                    match parse_iso(&last_at) {
                        Some(prev) => {
                            let now_dt = Local::now().naive_local();
                            (now_dt - prev).num_seconds() >= interval_min * 60
                        }
                        None => true,
                    }
                }
            };

            if should_run {
                if let Some(db) = app.try_state::<DbState>() {
                    if let Ok(res) = perform_gist_backup_internal(&db, false).await {
                        if !res.skipped_unchanged {
                            let _ = app.emit("backup:completed", res);
                        }
                    }
                }
            }
        }
    });
}
