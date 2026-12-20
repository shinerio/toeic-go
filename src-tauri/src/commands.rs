use chrono::Local;
use rusqlite::{params, OptionalExtension};
use serde::{Deserialize, Serialize};
use std::collections::{HashMap, HashSet};
use std::fs;
use tauri::State;
use uuid::Uuid;

use crate::db::DbState;
use crate::dict::lookup_in_bank;
use crate::paths::AppPaths;

fn today_str() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

fn date_part(ts: &str) -> &str {
    ts.get(0..10).unwrap_or(ts)
}

#[derive(Serialize)]
pub struct AppOverview {
    pub portable_root: String,
    pub data_dir: String,
    pub today_done: i64,
    pub daily_goal: i64,
    pub total_questions: i64,
    pub answered_unique: i64,
    pub wrong_unmastered: i64,
    pub wrong_ready_review: i64,
    pub wrong_mastered: i64,
    pub vocab_unmastered: i64,
    pub vocab_ready_review: i64,
    pub active_session_id: Option<String>,
    pub active_session_title: Option<String>,
}

#[derive(Serialize)]
pub struct TestProgress {
    pub test_no: i64,
    pub total: i64,
    pub done: i64,
    pub correct: i64,
    pub listening_total: i64,
    pub listening_done: i64,
    pub reading_total: i64,
    pub reading_done: i64,
    pub part1_done: i64,
    pub part2_done: i64,
    pub part3_done: i64,
    pub part4_done: i64,
    pub part5_done: i64,
    pub part6_done: i64,
    pub part7_done: i64,
}

#[derive(Serialize)]
pub struct CategoryStat {
    pub part: i64,
    pub category: String,
    pub total: i64,
    pub done: i64,
    pub correct: i64,
}

#[derive(Serialize, Clone)]
pub struct VocabItem {
    pub word: String,
    pub meaning: String,
}

#[derive(Serialize, Clone)]
pub struct PassageDto {
    pub id: String,
    pub test_no: i64,
    pub part: i64,
    pub passage_type: String,
    pub q_from: i64,
    pub q_to: i64,
    pub passage_md: String,
    pub translation_zh: String,
    pub vocab: Vec<VocabItem>,
    pub source_pages: Vec<i64>,
    pub image_files: Vec<String>,
    pub image_only: bool,
}

#[derive(Serialize)]
pub struct AnswerRecordDto {
    pub chosen: Option<String>,
    pub is_correct: bool,
    pub is_guessed: bool,
    pub is_flagged: bool,
    pub elapsed_ms: i64,
}

#[derive(Serialize)]
pub struct WrongMetaDto {
    pub in_wrong_book: bool,
    pub wrong_count: i64,
    pub guess_count: i64,
    pub correct_streak: i64,
    pub mastered: bool,
    pub cooldown_ready: bool,
}

#[derive(Serialize)]
pub struct QuestionItemDto {
    pub id: String,
    pub test_no: i64,
    pub part: i64,
    pub q_no: i64,
    pub passage: Option<PassageDto>,
    pub stem_md: String,
    pub options: HashMap<String, String>,
    pub answer: String,
    pub translation_zh: String,
    pub explanation_md: String,
    pub vocab: Vec<VocabItem>,
    pub category: String,
    pub source_pages: Vec<i64>,
    pub image_files: Vec<String>,
    pub audio_id: Option<String>,
    pub audio_url: Option<String>,
    pub audio_duration_ms: Option<i64>,
    pub user_answer: Option<AnswerRecordDto>,
    pub wrong_meta: WrongMetaDto,
}

#[derive(Serialize)]
pub struct SessionDetailDto {
    pub id: String,
    pub mode: String,
    pub title: String,
    pub status: String,
    pub current_index: i64,
    pub remaining_ms: Option<i64>,
    pub exam_stage: Option<String>,
    pub total_count: usize,
    pub questions: Vec<QuestionItemDto>,
}

#[derive(Serialize)]
pub struct SubmitAnswerResult {
    pub is_correct: bool,
    pub correct_answer: String,
    pub cooldown_blocked: bool,
    pub just_mastered: bool,
    pub wrong_meta: WrongMetaDto,
    pub today_done: i64,
    pub daily_goal: i64,
}

#[derive(Serialize)]
pub struct WrongBookItemDto {
    pub question_id: String,
    pub test_no: i64,
    pub part: i64,
    pub q_no: i64,
    pub category: String,
    pub stem_preview: String,
    pub wrong_count: i64,
    pub guess_count: i64,
    pub correct_streak: i64,
    pub last_wrong_at: String,
    pub last_correct_at: Option<String>,
    pub mastered: bool,
    pub cooldown_ready: bool,
}

#[derive(Serialize, Deserialize)]
pub struct GuideEntry {
    pub file: String,
    pub title: String,
    #[serde(default)]
    pub group: String,
    #[serde(default)]
    pub progress: f64,
    #[serde(default)]
    pub completed: bool,
}

fn get_daily_goal(conn: &rusqlite::Connection) -> i64 {
    conn.query_row(
        "SELECT value FROM settings WHERE key = 'daily_goal'",
        [],
        |r| r.get::<_, String>(0),
    )
    .ok()
    .and_then(|s| s.parse::<i64>().ok())
    .unwrap_or(20)
}

#[tauri::command]
pub fn get_app_overview(
    db: State<'_, DbState>,
    paths: State<'_, AppPaths>,
) -> Result<AppOverview, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let daily_goal = get_daily_goal(&conn);

    let today_done: i64 = conn
        .query_row(
            "SELECT questions_done FROM daily_stats WHERE date = ?1",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let total_questions: i64 = conn
        .query_row("SELECT COUNT(*) FROM bank.questions", [], |r| r.get(0))
        .unwrap_or(1000);

    let answered_unique: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT question_id) FROM answers WHERE chosen IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let wrong_unmastered: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wrong_book WHERE mastered = 0",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let wrong_ready_review: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wrong_book WHERE mastered = 0 AND (last_correct_at IS NULL OR substr(last_correct_at, 1, 10) < ?1)",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let wrong_mastered: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wrong_book WHERE mastered = 1",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let vocab_unmastered: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM vocab_book WHERE mastered = 0",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let vocab_ready_review: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM vocab_book WHERE mastered = 0 AND (last_reviewed_at IS NULL OR substr(last_reviewed_at, 1, 10) < ?1)",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let active: Option<(String, String)> = conn
        .query_row(
            "SELECT id, title FROM practice_sessions WHERE status = 'in_progress' ORDER BY started_at DESC LIMIT 1",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    Ok(AppOverview {
        portable_root: paths.root_dir.display().to_string(),
        data_dir: paths.data_dir.display().to_string(),
        today_done,
        daily_goal,
        total_questions,
        answered_unique,
        wrong_unmastered,
        wrong_ready_review,
        wrong_mastered,
        vocab_unmastered,
        vocab_ready_review,
        active_session_id: active.as_ref().map(|x| x.0.clone()),
        active_session_title: active.map(|x| x.1),
    })
}

#[tauri::command]
pub fn list_tests_progress(db: State<'_, DbState>) -> Result<Vec<TestProgress>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "
            WITH latest AS (
                SELECT a.question_id, a.is_correct
                FROM answers a
                INNER JOIN (
                    SELECT question_id, MAX(id) AS max_id
                    FROM answers
                    WHERE chosen IS NOT NULL
                    GROUP BY question_id
                ) m ON a.id = m.max_id
            )
            SELECT
                q.test_no,
                COUNT(*) AS total,
                COUNT(l.question_id) AS done,
                COALESCE(SUM(CASE WHEN l.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct,
                COALESCE(SUM(CASE WHEN q.part IN (1,2,3,4) THEN 1 ELSE 0 END), 0) AS l_total,
                COALESCE(SUM(CASE WHEN q.part IN (1,2,3,4) AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS l_done,
                COALESCE(SUM(CASE WHEN q.part IN (5,6,7) THEN 1 ELSE 0 END), 0) AS r_total,
                COALESCE(SUM(CASE WHEN q.part IN (5,6,7) AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS r_done,
                COALESCE(SUM(CASE WHEN q.part = 1 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p1_done,
                COALESCE(SUM(CASE WHEN q.part = 2 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p2_done,
                COALESCE(SUM(CASE WHEN q.part = 3 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p3_done,
                COALESCE(SUM(CASE WHEN q.part = 4 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p4_done,
                COALESCE(SUM(CASE WHEN q.part = 5 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p5_done,
                COALESCE(SUM(CASE WHEN q.part = 6 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p6_done,
                COALESCE(SUM(CASE WHEN q.part = 7 AND l.question_id IS NOT NULL THEN 1 ELSE 0 END), 0) AS p7_done
            FROM bank.questions q
            LEFT JOIN latest l ON q.id = l.question_id
            WHERE q.test_no >= 1
            GROUP BY q.test_no
            ORDER BY q.test_no ASC
            ",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            Ok(TestProgress {
                test_no: r.get(0)?,
                total: r.get(1)?,
                done: r.get(2)?,
                correct: r.get(3)?,
                listening_total: r.get(4)?,
                listening_done: r.get(5)?,
                reading_total: r.get(6)?,
                reading_done: r.get(7)?,
                part1_done: r.get(8)?,
                part2_done: r.get(9)?,
                part3_done: r.get(10)?,
                part4_done: r.get(11)?,
                part5_done: r.get(12)?,
                part6_done: r.get(13)?,
                part7_done: r.get(14)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn list_categories(db: State<'_, DbState>) -> Result<Vec<CategoryStat>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "
            SELECT
                q.part,
                q.category,
                COUNT(DISTINCT q.id) AS total,
                COUNT(DISTINCT a.question_id) AS done,
                COALESCE(SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
            FROM bank.questions q
            LEFT JOIN answers a ON q.id = a.question_id AND a.chosen IS NOT NULL
            GROUP BY q.part, q.category
            ORDER BY q.part ASC, total DESC
            ",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            Ok(CategoryStat {
                part: r.get(0)?,
                category: r.get(1)?,
                total: r.get(2)?,
                done: r.get(3)?,
                correct: r.get(4)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

fn create_session_record(
    conn: &rusqlite::Connection,
    mode: &str,
    title: &str,
    config_json: &str,
    question_ids: &[String],
) -> Result<String, String> {
    if question_ids.is_empty() {
        return Err("没有符合条件的题目可开局".to_string());
    }
    // Pause any previously in_progress practice sessions so active pointer stays clean
    conn.execute(
        "UPDATE practice_sessions SET status = 'paused' WHERE status = 'in_progress'",
        [],
    )
    .map_err(|e| e.to_string())?;

    let id = Uuid::new_v4().to_string();
    let qids_json = serde_json::to_string(question_ids).map_err(|e| e.to_string())?;
    conn.execute(
        "
        INSERT INTO practice_sessions (
            id, mode, title, status, config_json, question_ids_json, current_index, started_at
        ) VALUES (?1, ?2, ?3, 'in_progress', ?4, ?5, 0, ?6)
        ",
        params![id, mode, title, config_json, qids_json, now_iso()],
    )
    .map_err(|e| format!("创建刷题会话失败: {}", e))?;
    Ok(id)
}

#[tauri::command]
pub fn start_set_session(
    db: State<'_, DbState>,
    test_no: i64,
    part: Option<i64>,
    section: Option<String>, // "listening" | "reading" | "all"
    only_unattempted: bool,
) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let build_filter = |base: &mut String| {
        if let Some(p) = part {
            base.push_str(&format!(" AND q.part = {}", p));
        } else if let Some(ref sec) = section {
            match sec.as_str() {
                "listening" => base.push_str(" AND q.part IN (1, 2, 3, 4)"),
                "reading" => base.push_str(" AND q.part IN (5, 6, 7)"),
                _ => {}
            }
        }
    };

    let mut sql = String::from("SELECT q.id FROM bank.questions q WHERE q.test_no = ?1");
    build_filter(&mut sql);
    if only_unattempted {
        sql.push_str(" AND NOT EXISTS (SELECT 1 FROM answers a WHERE a.question_id = q.id AND a.chosen IS NOT NULL)");
    }
    sql.push_str(" ORDER BY q.part ASC, q.q_no ASC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let mut qids: Vec<String> = stmt
        .query_map([test_no], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    // If user checked only_unattempted and everything is already done, fall back to full set
    if qids.is_empty() && only_unattempted {
        let mut fallback_sql =
            String::from("SELECT q.id FROM bank.questions q WHERE q.test_no = ?1");
        build_filter(&mut fallback_sql);
        fallback_sql.push_str(" ORDER BY q.part ASC, q.q_no ASC");
        let mut stmt2 = conn.prepare(&fallback_sql).map_err(|e| e.to_string())?;
        qids = stmt2
            .query_map([test_no], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
    }

    let part_label = match (part, section.as_deref()) {
        (Some(p), _) => format!("Part {}", p),
        (None, Some("listening")) => "听力全套 (P1–4)".to_string(),
        (None, Some("reading")) => "阅读全套 (P5–7)".to_string(),
        _ => format!("全套 ({} 题)", qids.len()),
    };
    let title = format!("Test {:02} · {}", test_no, part_label);
    let cfg = serde_json::json!({ "test_no": test_no, "part": part, "section": section, "only_unattempted": only_unattempted }).to_string();
    create_session_record(&conn, "set", &title, &cfg, &qids)
}

#[tauri::command]
pub fn start_drill_session(
    db: State<'_, DbState>,
    part: i64,
    category: Option<String>,
    count: usize,
) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let limit = count.clamp(1, 100);

    let qids: Vec<String> = if part == 1 || part == 2 || part == 5 {
        // Standalone questions: prefer never-attempted questions first
        let mut sql = String::from(
            "
            SELECT q.id
            FROM bank.questions q
            LEFT JOIN (
                SELECT question_id, MAX(answered_at) AS last_at, COUNT(*) AS cnt
                FROM answers
                WHERE chosen IS NOT NULL
                GROUP BY question_id
            ) st ON q.id = st.question_id
            WHERE q.part = ?1
            ",
        );
        if let Some(ref cat) = category {
            if !cat.is_empty() {
                sql.push_str(&format!(" AND q.category = '{}'", cat.replace('\'', "''")));
            }
        }
        sql.push_str(" ORDER BY COALESCE(st.cnt, 0) ASC, RANDOM() LIMIT ?2");
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows: Vec<String> = stmt
            .query_map(params![part, limit as i64], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        rows
    } else {
        // Part 3 / 4 / 6 / 7: keep conversations/talks/passages intact!
        let mut passage_sql = String::from(
            "
            SELECT p.id
            FROM bank.passages p
            LEFT JOIN (
                SELECT q.passage_id, COUNT(DISTINCT a.question_id) AS done_cnt
                FROM bank.questions q
                LEFT JOIN answers a ON q.id = a.question_id AND a.chosen IS NOT NULL
                WHERE q.passage_id IS NOT NULL
                GROUP BY q.passage_id
            ) ps ON p.id = ps.passage_id
            WHERE p.part = ?1
            ",
        );
        if let Some(ref cat) = category {
            if !cat.is_empty() {
                passage_sql.push_str(&format!(
                    " AND EXISTS (SELECT 1 FROM bank.questions q2 WHERE q2.passage_id = p.id AND q2.category = '{}')",
                    cat.replace('\'', "''")
                ));
            }
        }
        passage_sql.push_str(" ORDER BY COALESCE(ps.done_cnt, 0) ASC, RANDOM()");

        let mut p_stmt = conn.prepare(&passage_sql).map_err(|e| e.to_string())?;
        let pids: Vec<String> = p_stmt
            .query_map([part], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();

        let mut collected = Vec::new();
        for pid in pids {
            let mut q_stmt = conn
                .prepare("SELECT id FROM bank.questions WHERE passage_id = ?1 ORDER BY q_no ASC")
                .map_err(|e| e.to_string())?;
            let pq: Vec<String> = q_stmt
                .query_map([&pid], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .filter_map(|r| r.ok())
                .collect();
            collected.extend(pq);
            if collected.len() >= limit {
                break;
            }
        }
        collected
    };

    let cat_suffix = category
        .as_deref()
        .filter(|s| !s.is_empty())
        .map(|s| format!(" · {}", s))
        .unwrap_or_default();
    let title = format!("专项 Part {}{} ({} 题)", part, cat_suffix, qids.len());
    let cfg = serde_json::json!({ "part": part, "category": category, "count": limit }).to_string();
    create_session_record(&conn, "drill", &title, &cfg, &qids)
}

#[tauri::command]
pub fn start_wrong_book_session(
    db: State<'_, DbState>,
    part: Option<i64>,
    category: Option<String>,
    only_ready_cooldown: bool,
    limit: Option<usize>,
) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let max_n = limit.unwrap_or(20).clamp(1, 100) as i64;

    let mut sql = String::from(
        "
        SELECT wb.question_id
        FROM wrong_book wb
        INNER JOIN bank.questions q ON wb.question_id = q.id
        WHERE wb.mastered = 0
        ",
    );
    if let Some(p) = part {
        sql.push_str(&format!(" AND q.part = {}", p));
    }
    if let Some(ref cat) = category {
        if !cat.is_empty() {
            sql.push_str(&format!(" AND q.category = '{}'", cat.replace('\'', "''")));
        }
    }
    if only_ready_cooldown {
        sql.push_str(&format!(
            " AND (wb.last_correct_at IS NULL OR substr(wb.last_correct_at, 1, 10) < '{}')",
            today
        ));
    }
    // Prioritize ready-for-review items first, then most frequently missed
    sql.push_str(&format!(
        " ORDER BY CASE WHEN wb.last_correct_at IS NULL OR substr(wb.last_correct_at, 1, 10) < '{}' THEN 0 ELSE 1 END ASC, wb.wrong_count DESC, wb.last_wrong_at DESC LIMIT ?1",
        today
    ));

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let qids: Vec<String> = stmt
        .query_map([max_n], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();

    if qids.is_empty() {
        return Err("当前筛选条件下没有未掌握的错题".to_string());
    }

    let title = format!("错题复盘 ({} 题)", qids.len());
    let cfg = serde_json::json!({
        "part": part,
        "category": category,
        "only_ready_cooldown": only_ready_cooldown
    })
    .to_string();
    create_session_record(&conn, "wrong_book", &title, &cfg, &qids)
}

#[tauri::command]
pub fn get_session_detail(
    db: State<'_, DbState>,
    session_id: String,
) -> Result<SessionDetailDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();

    let (mode, title, status, cfg_json, qids_json, current_index, remaining_ms): (
        String,
        String,
        String,
        String,
        String,
        i64,
        Option<i64>,
    ) = conn
        .query_row(
            "SELECT mode, title, status, config_json, question_ids_json, current_index, remaining_ms FROM practice_sessions WHERE id = ?1",
            [&session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?, r.get(5)?, r.get(6)?)),
        )
        .map_err(|e| format!("会话不存在: {}", e))?;

    let exam_stage: Option<String> = serde_json::from_str::<serde_json::Value>(&cfg_json)
        .ok()
        .and_then(|v| v.get("stage").and_then(|s| s.as_str()).map(|s| s.to_string()));

    let qids: Vec<String> = serde_json::from_str(&qids_json).map_err(|e| e.to_string())?;

    // Preload answers for this session
    let mut ans_map: HashMap<String, AnswerRecordDto> = HashMap::new();
    {
        let mut stmt = conn
            .prepare(
                "SELECT question_id, chosen, is_correct, is_guessed, is_flagged, elapsed_ms FROM answers WHERE session_id = ?1",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([&session_id], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    AnswerRecordDto {
                        chosen: r.get(1)?,
                        is_correct: r.get::<_, i64>(2)? == 1,
                        is_guessed: r.get::<_, i64>(3)? == 1,
                        is_flagged: r.get::<_, i64>(4)? == 1,
                        elapsed_ms: r.get(5)?,
                    },
                ))
            })
            .map_err(|e| e.to_string())?;
        for item in rows.flatten() {
            ans_map.insert(item.0, item.1);
        }
    }

    // Detect optional v2 columns so older reading-only bank.db still loads seamlessly
    let has_q_img_col = conn
        .prepare("SELECT image_files_json FROM bank.questions LIMIT 0")
        .is_ok();
    let has_p_img_col = conn
        .prepare("SELECT image_files_json FROM bank.passages LIMIT 0")
        .is_ok();
    let has_audio_table = conn
        .prepare("SELECT id, file_name, duration_ms FROM bank.audio_files LIMIT 0")
        .is_ok();

    let mut audio_map: HashMap<String, (String, i64)> = HashMap::new();
    if has_audio_table {
        if let Ok(mut astmt) =
            conn.prepare("SELECT id, file_name, duration_ms FROM bank.audio_files")
        {
            if let Ok(rows) = astmt.query_map([], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, String>(1)?,
                    r.get::<_, i64>(2)?,
                ))
            }) {
                for item in rows.flatten() {
                    audio_map.insert(item.0, (item.1, item.2));
                }
            }
        }
    }

    // Cache passages
    let mut passage_cache: HashMap<String, PassageDto> = HashMap::new();
    let mut questions = Vec::with_capacity(qids.len());

    let q_sql = if has_q_img_col {
        "SELECT id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json, category,
                source_pages_json, audio_id, image_files_json
         FROM bank.questions WHERE id = ?1"
    } else {
        "SELECT id, test_no, part, q_no, passage_id, stem_md, options_json,
                answer, translation_zh, explanation_md, vocab_json, category,
                source_pages_json, audio_id, '[]'
         FROM bank.questions WHERE id = ?1"
    };
    let p_sql = if has_p_img_col {
        "SELECT id, test_no, part, passage_type, q_from, q_to,
                passage_md, translation_zh, vocab_json, source_pages_json, image_files_json
         FROM bank.passages WHERE id = ?1"
    } else {
        "SELECT id, test_no, part, passage_type, q_from, q_to,
                passage_md, translation_zh, vocab_json, source_pages_json, '[]'
         FROM bank.passages WHERE id = ?1"
    };

    for qid in &qids {
        let row = conn
            .query_row(q_sql, [qid], |r| {
                Ok((
                    r.get::<_, String>(0)?,
                    r.get::<_, i64>(1)?,
                    r.get::<_, i64>(2)?,
                    r.get::<_, i64>(3)?,
                    r.get::<_, Option<String>>(4)?,
                    r.get::<_, String>(5)?,
                    r.get::<_, String>(6)?,
                    r.get::<_, String>(7)?,
                    r.get::<_, String>(8)?,
                    r.get::<_, String>(9)?,
                    r.get::<_, String>(10)?,
                    r.get::<_, String>(11)?,
                    r.get::<_, String>(12)?,
                    r.get::<_, Option<String>>(13)?,
                    r.get::<_, String>(14)?,
                ))
            })
            .map_err(|e| format!("读取题目 {} 失败: {}", qid, e))?;

        let passage = if let Some(ref pid) = row.4 {
            if let Some(cached) = passage_cache.get(pid) {
                Some(cached.clone())
            } else {
                let p = conn
                    .query_row(p_sql, [pid], |r| {
                        let passage_md: String = r.get(6)?;
                        let vocab_str: String = r.get(8)?;
                        let pages_str: String = r.get(9)?;
                        let img_files_str: String = r.get(10)?;
                        let image_only = passage_md.starts_with("[原书图片排版材料");
                        Ok(PassageDto {
                            id: r.get(0)?,
                            test_no: r.get(1)?,
                            part: r.get(2)?,
                            passage_type: r.get(3)?,
                            q_from: r.get(4)?,
                            q_to: r.get(5)?,
                            passage_md,
                            translation_zh: r.get(7)?,
                            vocab: parse_vocab_json(&vocab_str),
                            source_pages: serde_json::from_str(&pages_str).unwrap_or_default(),
                            image_files: serde_json::from_str(&img_files_str).unwrap_or_default(),
                            image_only,
                        })
                    })
                    .map_err(|e| format!("读取文章 {} 失败: {}", pid, e))?;
                passage_cache.insert(pid.clone(), p.clone());
                Some(p)
            }
        } else {
            None
        };

        let wrong_meta = load_wrong_meta(&conn, qid, &today)?;
        let options: HashMap<String, String> =
            serde_json::from_str(&row.6).unwrap_or_default();
        let vocab = parse_vocab_json(&row.10);
        let source_pages: Vec<i64> = serde_json::from_str(&row.12).unwrap_or_default();
        let audio_id = row.13;
        let image_files: Vec<String> = serde_json::from_str(&row.14).unwrap_or_default();
        let (audio_url, audio_duration_ms) = match audio_id.as_deref().and_then(|aid| audio_map.get(aid)) {
            Some((fname, dur_ms)) => {
                #[cfg(target_os = "macos")]
                let url = {
                    let lower = fname.to_ascii_lowercase();
                    let served_name = if lower.ends_with(".ogg") || lower.ends_with(".opus") {
                        let stem = std::path::Path::new(fname)
                            .file_stem()
                            .and_then(|s| s.to_str())
                            .unwrap_or(fname);
                        format!("{}.caf", stem)
                    } else {
                        fname.clone()
                    };
                    format!("toeicres://localhost/audio/{}", served_name)
                };
                #[cfg(not(target_os = "macos"))]
                let url = format!("http://toeicres.localhost/audio/{}", fname);
                (Some(url), Some(*dur_ms))
            }
            None => (None, None),
        };

        questions.push(QuestionItemDto {
            id: row.0,
            test_no: row.1,
            part: row.2,
            q_no: row.3,
            passage,
            stem_md: row.5,
            options,
            answer: row.7,
            translation_zh: row.8,
            explanation_md: row.9,
            vocab,
            category: row.11,
            source_pages,
            image_files,
            audio_id,
            audio_url,
            audio_duration_ms,
            user_answer: ans_map.remove(qid),
            wrong_meta,
        });
    }

    Ok(SessionDetailDto {
        id: session_id,
        mode,
        title,
        status,
        current_index,
        remaining_ms,
        exam_stage,
        total_count: questions.len(),
        questions,
    })
}

fn parse_vocab_json(raw: &str) -> Vec<VocabItem> {
    #[derive(Deserialize)]
    struct RawVocab {
        word: String,
        meaning: String,
    }
    serde_json::from_str::<Vec<RawVocab>>(raw)
        .unwrap_or_default()
        .into_iter()
        .map(|v| VocabItem {
            word: v.word,
            meaning: v.meaning,
        })
        .collect()
}

fn load_wrong_meta(
    conn: &rusqlite::Connection,
    question_id: &str,
    today: &str,
) -> Result<WrongMetaDto, String> {
    let row: Option<(i64, i64, i64, Option<String>, i64)> = conn
        .query_row(
            "SELECT wrong_count, guess_count, correct_streak, last_correct_at, mastered FROM wrong_book WHERE question_id = ?1",
            [question_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some((wc, gc, cs, last_c, mastered)) = row {
        let ready = mastered == 0
            && last_c
                .as_deref()
                .map(|ts| date_part(ts) < today)
                .unwrap_or(true);
        Ok(WrongMetaDto {
            in_wrong_book: true,
            wrong_count: wc,
            guess_count: gc,
            correct_streak: cs,
            mastered: mastered == 1,
            cooldown_ready: ready,
        })
    } else {
        Ok(WrongMetaDto {
            in_wrong_book: false,
            wrong_count: 0,
            guess_count: 0,
            correct_streak: 0,
            mastered: false,
            cooldown_ready: false,
        })
    }
}

#[tauri::command]
pub fn submit_answer(
    db: State<'_, DbState>,
    session_id: String,
    question_id: String,
    chosen: String,
    is_guessed: bool,
    elapsed_ms: i64,
) -> Result<SubmitAnswerResult, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let now = now_iso();

    let correct_answer: String = conn
        .query_row(
            "SELECT answer FROM bank.questions WHERE id = ?1",
            [&question_id],
            |r| r.get(0),
        )
        .map_err(|e| format!("题目不存在: {}", e))?;

    let is_correct = chosen.trim().eq_ignore_ascii_case(correct_answer.trim());
    let clamped_ms = elapsed_ms.clamp(0, 300_000); // cap single-question time at 5 min

    // Check if this (session_id, question_id) was already answered (avoid double counting daily_stats)
    let already_answered: bool = conn
        .query_row(
            "SELECT 1 FROM answers WHERE session_id = ?1 AND question_id = ?2",
            params![&session_id, &question_id],
            |_| Ok(true),
        )
        .optional()
        .map_err(|e| e.to_string())?
        .unwrap_or(false);

    conn.execute(
        "
        INSERT INTO answers (session_id, question_id, chosen, is_correct, is_guessed, elapsed_ms, answered_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7)
        ON CONFLICT(session_id, question_id) DO UPDATE SET
            chosen = excluded.chosen,
            is_correct = excluded.is_correct,
            is_guessed = excluded.is_guessed,
            elapsed_ms = excluded.elapsed_ms,
            answered_at = excluded.answered_at
        ",
        params![
            &session_id,
            &question_id,
            &chosen,
            if is_correct { 1 } else { 0 },
            if is_guessed { 1 } else { 0 },
            clamped_ms,
            &now
        ],
    )
    .map_err(|e| e.to_string())?;

    // Daily stats
    let daily_goal = get_daily_goal(&conn);
    if !already_answered {
        conn.execute(
            "
            INSERT INTO daily_stats (date, questions_done, goal) VALUES (?1, 1, ?2)
            ON CONFLICT(date) DO UPDATE SET questions_done = questions_done + 1
            ",
            params![&today, daily_goal],
        )
        .map_err(|e| e.to_string())?;
    }
    let today_done: i64 = conn
        .query_row(
            "SELECT questions_done FROM daily_stats WHERE date = ?1",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    // Wrong book & next-day cooldown logic
    let mut cooldown_blocked = false;
    let mut just_mastered = false;

    if !is_correct || is_guessed {
        let wrong_inc = if !is_correct { 1 } else { 0 };
        let guess_inc = if is_guessed { 1 } else { 0 };
        conn.execute(
            "
            INSERT INTO wrong_book (question_id, wrong_count, guess_count, correct_streak, last_wrong_at, mastered, manual_override)
            VALUES (?1, ?2, ?3, 0, ?4, 0, 0)
            ON CONFLICT(question_id) DO UPDATE SET
                wrong_count = wrong_count + ?2,
                guess_count = guess_count + ?3,
                correct_streak = 0,
                last_wrong_at = ?4,
                mastered = 0,
                manual_override = 0
            ",
            params![&question_id, wrong_inc, guess_inc, &now],
        )
        .map_err(|e| e.to_string())?;
    } else if !already_answered {
        // Correct & confident: check if in wrong_book and unmastered
        let existing: Option<(i64, Option<String>, i64)> = conn
            .query_row(
                "SELECT correct_streak, last_correct_at, mastered FROM wrong_book WHERE question_id = ?1",
                [&question_id],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .map_err(|e| e.to_string())?;

        if let Some((streak, last_correct, mastered)) = existing {
            if mastered == 0 {
                let can_increment = last_correct
                    .as_deref()
                    .map(|ts| date_part(ts) < today.as_str())
                    .unwrap_or(true);
                if can_increment {
                    let new_streak = streak + 1;
                    let new_mastered = if new_streak >= 2 { 1 } else { 0 };
                    if new_mastered == 1 {
                        just_mastered = true;
                    }
                    conn.execute(
                        "UPDATE wrong_book SET correct_streak = ?1, last_correct_at = ?2, mastered = ?3 WHERE question_id = ?4",
                        params![new_streak, &now, new_mastered, &question_id],
                    )
                    .map_err(|e| e.to_string())?;
                } else {
                    cooldown_blocked = true;
                }
            }
        }
    }

    // Update session progress
    let qids_json: String = conn
        .query_row(
            "SELECT question_ids_json FROM practice_sessions WHERE id = ?1",
            [&session_id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "[]".to_string());
    let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
    let answered_count: usize = conn
        .query_row(
            "SELECT COUNT(*) FROM answers WHERE session_id = ?1 AND chosen IS NOT NULL",
            [&session_id],
            |r| r.get::<_, i64>(0),
        )
        .unwrap_or(0) as usize;

    if let Some(pos) = qids.iter().position(|id| id == &question_id) {
        let next_idx = (pos + 1).min(qids.len().saturating_sub(1)) as i64;
        if answered_count >= qids.len() && !qids.is_empty() {
            conn.execute(
                "UPDATE practice_sessions SET current_index = ?1, status = 'completed', finished_at = ?2 WHERE id = ?3",
                params![next_idx, &now, &session_id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            conn.execute(
                "UPDATE practice_sessions SET current_index = ?1 WHERE id = ?2",
                params![next_idx, &session_id],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    let wrong_meta = load_wrong_meta(&conn, &question_id, &today)?;

    Ok(SubmitAnswerResult {
        is_correct,
        correct_answer,
        cooldown_blocked,
        just_mastered,
        wrong_meta,
        today_done,
        daily_goal,
    })
}

#[tauri::command]
pub fn toggle_guess_flag(
    db: State<'_, DbState>,
    session_id: String,
    question_id: String,
    is_guessed: bool,
) -> Result<WrongMetaDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let now = now_iso();

    conn.execute(
        "UPDATE answers SET is_guessed = ?1 WHERE session_id = ?2 AND question_id = ?3",
        params![if is_guessed { 1 } else { 0 }, &session_id, &question_id],
    )
    .map_err(|e| e.to_string())?;

    if is_guessed {
        conn.execute(
            "
            INSERT INTO wrong_book (question_id, wrong_count, guess_count, correct_streak, last_wrong_at, mastered, manual_override)
            VALUES (?1, 0, 1, 0, ?2, 0, 0)
            ON CONFLICT(question_id) DO UPDATE SET
                guess_count = guess_count + 1,
                correct_streak = 0,
                last_wrong_at = ?2,
                mastered = 0
            ",
            params![&question_id, &now],
        )
        .map_err(|e| e.to_string())?;
    }

    load_wrong_meta(&conn, &question_id, &today)
}

#[tauri::command]
pub fn list_wrong_book(
    db: State<'_, DbState>,
    part: Option<i64>,
    category: Option<String>,
    status: Option<String>, // "unmastered" | "ready" | "mastered" | "all"
) -> Result<Vec<WrongBookItemDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();

    let mut sql = String::from(
        "
        SELECT
            wb.question_id, q.test_no, q.part, q.q_no, q.category, q.stem_md,
            wb.wrong_count, wb.guess_count, wb.correct_streak,
            wb.last_wrong_at, wb.last_correct_at, wb.mastered
        FROM wrong_book wb
        INNER JOIN bank.questions q ON wb.question_id = q.id
        WHERE 1=1
        ",
    );

    if let Some(p) = part {
        sql.push_str(&format!(" AND q.part = {}", p));
    }
    if let Some(ref cat) = category {
        if !cat.is_empty() {
            sql.push_str(&format!(" AND q.category = '{}'", cat.replace('\'', "''")));
        }
    }
    match status.as_deref() {
        Some("mastered") => sql.push_str(" AND wb.mastered = 1"),
        Some("ready") => sql.push_str(&format!(
            " AND wb.mastered = 0 AND (wb.last_correct_at IS NULL OR substr(wb.last_correct_at, 1, 10) < '{}')",
            today
        )),
        Some("all") => {}
        _ => sql.push_str(" AND wb.mastered = 0"),
    }
    sql.push_str(" ORDER BY wb.mastered ASC, wb.wrong_count DESC, wb.last_wrong_at DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let stem: String = r.get(5)?;
            let last_c: Option<String> = r.get(10)?;
            let mastered = r.get::<_, i64>(11)? == 1;
            let ready = !mastered
                && last_c
                    .as_deref()
                    .map(|ts| date_part(ts) < today.as_str())
                    .unwrap_or(true);
            let part_num = r.get::<_, i64>(2)?;
            let q_num = r.get::<_, i64>(3)?;
            let preview = if part_num == 1 {
                format!("Part 1 照片描述听力题 (Q{}) · 重刷时自动播音", q_num)
            } else if part_num == 2 {
                format!("Part 2 听音应答题 (Q{}) · 盲听不剧透原文", q_num)
            } else if stem.is_empty() {
                format!("Part {} 篇章填空题 (Q{})", part_num, q_num)
            } else {
                stem.chars().take(90).collect()
            };
            Ok(WrongBookItemDto {
                question_id: r.get(0)?,
                test_no: r.get(1)?,
                part: r.get(2)?,
                q_no: r.get(3)?,
                category: r.get(4)?,
                stem_preview: preview,
                wrong_count: r.get(6)?,
                guess_count: r.get(7)?,
                correct_streak: r.get(8)?,
                last_wrong_at: r.get(9)?,
                last_correct_at: last_c,
                mastered,
                cooldown_ready: ready,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn toggle_wrong_mastered(
    db: State<'_, DbState>,
    question_id: String,
    mastered: bool,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE wrong_book SET mastered = ?1, manual_override = 1, correct_streak = CASE WHEN ?1 = 0 THEN 0 ELSE correct_streak END WHERE question_id = ?2",
        params![if mastered { 1 } else { 0 }, &question_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

fn validate_guide_filename(file: &str) -> Result<(), String> {
    if file.is_empty()
        || file.contains("..")
        || file.contains('/')
        || file.contains('\\')
        || !file.ends_with(".md")
    {
        return Err("非法手册文件名".to_string());
    }
    Ok(())
}

#[tauri::command]
pub fn list_guides(
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
) -> Result<Vec<GuideEntry>, String> {
    let manifest = paths.active_guides_dir().join("manifest.json");
    if !manifest.exists() {
        return Ok(vec![]);
    }
    let raw = fs::read_to_string(&manifest).map_err(|e| e.to_string())?;
    let mut list: Vec<GuideEntry> = serde_json::from_str(&raw).map_err(|e| e.to_string())?;

    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut progress_map: HashMap<String, (f64, bool)> = HashMap::new();
    if let Ok(mut stmt) = conn.prepare("SELECT file, progress, completed FROM guide_progress") {
        if let Ok(rows) = stmt.query_map([], |r| {
            Ok((
                r.get::<_, String>(0)?,
                r.get::<_, f64>(1)?,
                r.get::<_, i64>(2)? != 0,
            ))
        }) {
            for (f, p, c) in rows.flatten() {
                progress_map.insert(f, (p.clamp(0.0, 1.0), c));
            }
        }
    }

    for entry in &mut list {
        if let Some(&(p, c)) = progress_map.get(&entry.file) {
            entry.progress = p;
            entry.completed = c;
        }
    }

    Ok(list)
}

#[tauri::command]
pub fn read_guide(paths: State<'_, AppPaths>, file: String) -> Result<String, String> {
    validate_guide_filename(&file)?;
    let target = paths.active_guides_dir().join(&file);
    fs::read_to_string(&target).map_err(|e| format!("读取速查手册失败: {}", e))
}

#[tauri::command]
pub fn save_guide_progress(
    db: State<'_, DbState>,
    file: String,
    progress: f64,
    completed: bool,
) -> Result<(), String> {
    validate_guide_filename(&file)?;
    let clamped = if progress.is_finite() {
        progress.clamp(0.0, 1.0)
    } else {
        0.0
    };
    let done_flag: i64 = if completed { 1 } else { 0 };
    let now = now_iso();
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO guide_progress (file, progress, completed, updated_at)
         VALUES (?1, ?2, ?3, ?4)
         ON CONFLICT(file) DO UPDATE SET
           progress = excluded.progress,
           completed = MAX(guide_progress.completed, excluded.completed),
           updated_at = excluded.updated_at",
        params![&file, clamped, done_flag, &now],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn set_guide_read_status(
    db: State<'_, DbState>,
    file: String,
    completed: bool,
) -> Result<(), String> {
    validate_guide_filename(&file)?;
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    if completed {
        let now = now_iso();
        conn.execute(
            "INSERT INTO guide_progress (file, progress, completed, updated_at)
             VALUES (?1, 1.0, 1, ?2)
             ON CONFLICT(file) DO UPDATE SET
               progress = 1.0,
               completed = 1,
               updated_at = excluded.updated_at",
            params![&file, &now],
        )
        .map_err(|e| e.to_string())?;
    } else {
        conn.execute("DELETE FROM guide_progress WHERE file = ?1", params![&file])
            .map_err(|e| e.to_string())?;
    }
    Ok(())
}

#[tauri::command]
pub fn get_settings(db: State<'_, DbState>) -> Result<HashMap<String, String>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare("SELECT key, value FROM settings")
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, String>(1)?)))
        .map_err(|e| e.to_string())?;
    let mut map = HashMap::new();
    for item in rows.flatten() {
        map.insert(item.0, item.1);
    }
    Ok(map)
}

#[tauri::command]
pub fn set_setting(
    db: State<'_, DbState>,
    key: String,
    value: String,
) -> Result<(), String> {
    let allowed: HashSet<&str> = [
        "theme",
        "page_img_filter",
        "daily_goal",
        "close_to_tray",
        "mute_after_goal",
        "ai_base_url",
        "ai_api_key",
        "ai_model",
        "study_scope",
        "audio_autoplay",
        "audio_rate",
        "listening_blind_retry",
        "flashcard_auto_pronounce",
        "word_select_auto_pronounce",
        "gist_token",
        "gist_id",
        "gist_auto_backup",
        "gist_auto_interval_min",
        "proxy_mode",
        "proxy_url",
        "proxy_no_proxy",
        "proxy_use_ai",
        "proxy_use_gist",
        "proxy_use_resources",
    ]
    .into_iter()
    .collect();
    if !allowed.contains(key.as_str()) {
        return Err(format!("不支持的配置项: {}", key));
    }
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "INSERT INTO settings(key, value) VALUES (?1, ?2) ON CONFLICT(key) DO UPDATE SET value = excluded.value",
        params![key, value],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Vocab Book (陌生词库) ----------

#[derive(Serialize)]
pub struct WordLookupDto {
    pub word: String,
    pub phonetic: String,
    pub meaning: String,
    pub in_vocab_book: bool,
    pub mastered: bool,
}

#[derive(Serialize)]
pub struct VocabBookItemDto {
    pub id: i64,
    pub word: String,
    pub phonetic: String,
    pub meaning: String,
    pub note: String,
    pub source_question_id: Option<String>,
    pub context_sentence: String,
    pub lookup_count: i64,
    pub review_streak: i64,
    pub last_reviewed_at: Option<String>,
    pub mastered: bool,
    pub cooldown_ready: bool,
    pub created_at: String,
}

#[derive(Serialize)]
pub struct ReviewVocabResult {
    pub cooldown_blocked: bool,
    pub just_mastered: bool,
    pub item: VocabBookItemDto,
}

fn clean_vocab_word(raw: &str) -> String {
    raw.trim()
        .trim_matches(|c: char| !c.is_ascii_alphanumeric() && c != '-' && c != '\'')
        .split_whitespace()
        .collect::<Vec<_>>()
        .join(" ")
}

fn fetch_vocab_item(
    conn: &rusqlite::Connection,
    id: i64,
    today: &str,
) -> Result<VocabBookItemDto, String> {
    conn.query_row(
        "
        SELECT id, word, phonetic, meaning, note, source_question_id, context_sentence,
               lookup_count, review_streak, last_reviewed_at, mastered, created_at
        FROM vocab_book WHERE id = ?1
        ",
        [id],
        |r| {
            let last_r: Option<String> = r.get(9)?;
            let mastered = r.get::<_, i64>(10)? == 1;
            let ready = !mastered
                && last_r
                    .as_deref()
                    .map(|ts| date_part(ts) < today)
                    .unwrap_or(true);
            Ok(VocabBookItemDto {
                id: r.get(0)?,
                word: r.get(1)?,
                phonetic: r.get(2)?,
                meaning: r.get(3)?,
                note: r.get(4)?,
                source_question_id: r.get(5)?,
                context_sentence: r.get(6)?,
                lookup_count: r.get(7)?,
                review_streak: r.get(8)?,
                last_reviewed_at: last_r,
                mastered,
                cooldown_ready: ready,
                created_at: r.get(11)?,
            })
        },
    )
    .map_err(|e| format!("读取生词失败: {}", e))
}

#[tauri::command]
pub fn lookup_word(
    db: State<'_, DbState>,
    word: String,
) -> Result<WordLookupDto, String> {
    let clean = clean_vocab_word(&word);
    let lower = clean.to_lowercase();
    if lower.is_empty() {
        return Ok(WordLookupDto {
            word: clean,
            phonetic: String::new(),
            meaning: String::new(),
            in_vocab_book: false,
            mastered: false,
        });
    }

    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let dict_hit = lookup_in_bank(&conn, &clean).unwrap_or_default();

    let existing: Option<(String, String, i64)> = conn
        .query_row(
            "SELECT phonetic, meaning, mastered FROM vocab_book WHERE word_lower = ?1",
            [&lower],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .optional()
        .map_err(|e| e.to_string())?;

    if let Some((phonetic, meaning, mastered)) = existing {
        return Ok(WordLookupDto {
            word: clean,
            phonetic: if phonetic.is_empty() { dict_hit.phonetic } else { phonetic },
            meaning: if meaning.is_empty() { dict_hit.translation } else { meaning },
            in_vocab_book: true,
            mastered: mastered == 1,
        });
    }

    Ok(WordLookupDto {
        word: clean,
        phonetic: dict_hit.phonetic,
        meaning: dict_hit.translation,
        in_vocab_book: false,
        mastered: false,
    })
}

#[tauri::command]
pub fn add_vocab_word(
    db: State<'_, DbState>,
    word: String,
    meaning: Option<String>,
    source_question_id: Option<String>,
    context_sentence: Option<String>,
) -> Result<VocabBookItemDto, String> {
    let clean = clean_vocab_word(&word);
    let lower = clean.to_lowercase();
    if lower.is_empty() {
        return Err("单词不能为空".to_string());
    }

    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let dict_hit = lookup_in_bank(&conn, &clean).unwrap_or_default();

    let provided_meaning = meaning.unwrap_or_default().trim().to_string();
    let resolved_meaning = if provided_meaning.is_empty() {
        dict_hit.translation
    } else {
        provided_meaning
    };
    let resolved_phonetic = dict_hit.phonetic;
    let ctx = context_sentence.unwrap_or_default().trim().to_string();
    let now = now_iso();
    let today = today_str();

    conn.execute(
        "
        INSERT INTO vocab_book (
            word, word_lower, phonetic, meaning, source_question_id, context_sentence,
            lookup_count, review_streak, mastered, created_at
        ) VALUES (?1, ?2, ?3, ?4, ?5, ?6, 1, 0, 0, ?7)
        ON CONFLICT(word_lower) DO UPDATE SET
            lookup_count = lookup_count + 1,
            phonetic = CASE WHEN vocab_book.phonetic = '' AND excluded.phonetic != '' THEN excluded.phonetic ELSE vocab_book.phonetic END,
            meaning = CASE WHEN vocab_book.meaning = '' AND excluded.meaning != '' THEN excluded.meaning ELSE vocab_book.meaning END,
            source_question_id = COALESCE(vocab_book.source_question_id, excluded.source_question_id),
            context_sentence = CASE WHEN vocab_book.context_sentence = '' AND excluded.context_sentence != '' THEN excluded.context_sentence ELSE vocab_book.context_sentence END,
            mastered = 0,
            review_streak = 0
        ",
        params![&clean, &lower, &resolved_phonetic, &resolved_meaning, source_question_id, &ctx, &now],
    )
    .map_err(|e| format!("保存生词失败: {}", e))?;

    let id: i64 = conn
        .query_row(
            "SELECT id FROM vocab_book WHERE word_lower = ?1",
            [&lower],
            |r| r.get(0),
        )
        .map_err(|e| e.to_string())?;

    fetch_vocab_item(&conn, id, &today)
}

#[tauri::command]
pub fn list_vocab_book(
    db: State<'_, DbState>,
    status: Option<String>, // "unmastered" | "ready" | "mastered" | "all"
    query: Option<String>,
) -> Result<Vec<VocabBookItemDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let q = query.unwrap_or_default().trim().to_lowercase();

    let mut sql = String::from(
        "
        SELECT id, word, phonetic, meaning, note, source_question_id, context_sentence,
               lookup_count, review_streak, last_reviewed_at, mastered, created_at
        FROM vocab_book
        WHERE 1=1
        ",
    );

    match status.as_deref() {
        Some("mastered") => sql.push_str(" AND mastered = 1"),
        Some("ready") => sql.push_str(&format!(
            " AND mastered = 0 AND (last_reviewed_at IS NULL OR substr(last_reviewed_at, 1, 10) < '{}')",
            today
        )),
        Some("all") => {}
        _ => sql.push_str(" AND mastered = 0"),
    }

    if !q.is_empty() {
        let escaped = q.replace('\'', "''");
        sql.push_str(&format!(
            " AND (word_lower LIKE '%{0}%' OR lower(meaning) LIKE '%{0}%' OR lower(note) LIKE '%{0}%')",
            escaped
        ));
    }

    sql.push_str(" ORDER BY mastered ASC, lookup_count DESC, created_at DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let last_r: Option<String> = r.get(9)?;
            let mastered = r.get::<_, i64>(10)? == 1;
            let ready = !mastered
                && last_r
                    .as_deref()
                    .map(|ts| date_part(ts) < today.as_str())
                    .unwrap_or(true);
            Ok(VocabBookItemDto {
                id: r.get(0)?,
                word: r.get(1)?,
                phonetic: r.get(2)?,
                meaning: r.get(3)?,
                note: r.get(4)?,
                source_question_id: r.get(5)?,
                context_sentence: r.get(6)?,
                lookup_count: r.get(7)?,
                review_streak: r.get(8)?,
                last_reviewed_at: last_r,
                mastered,
                cooldown_ready: ready,
                created_at: r.get(11)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn update_vocab_word(
    db: State<'_, DbState>,
    id: i64,
    meaning: String,
    note: String,
) -> Result<VocabBookItemDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    conn.execute(
        "UPDATE vocab_book SET meaning = ?1, note = ?2 WHERE id = ?3",
        params![meaning.trim(), note.trim(), id],
    )
    .map_err(|e| e.to_string())?;
    fetch_vocab_item(&conn, id, &today)
}

#[tauri::command]
pub fn review_vocab_word(
    db: State<'_, DbState>,
    id: i64,
    known: bool,
) -> Result<ReviewVocabResult, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let now = now_iso();

    let (streak, last_r, mastered): (i64, Option<String>, i64) = conn
        .query_row(
            "SELECT review_streak, last_reviewed_at, mastered FROM vocab_book WHERE id = ?1",
            [id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("生词不存在: {}", e))?;

    let mut cooldown_blocked = false;
    let mut just_mastered = false;

    if !known {
        conn.execute(
            "UPDATE vocab_book SET review_streak = 0, mastered = 0, lookup_count = lookup_count + 1 WHERE id = ?1",
            [id],
        )
        .map_err(|e| e.to_string())?;
    } else if mastered == 0 {
        let can_inc = last_r
            .as_deref()
            .map(|ts| date_part(ts) < today.as_str())
            .unwrap_or(true);
        if can_inc {
            let new_streak = streak + 1;
            let new_mastered = if new_streak >= 2 { 1 } else { 0 };
            if new_mastered == 1 {
                just_mastered = true;
            }
            conn.execute(
                "UPDATE vocab_book SET review_streak = ?1, last_reviewed_at = ?2, mastered = ?3 WHERE id = ?4",
                params![new_streak, &now, new_mastered, id],
            )
            .map_err(|e| e.to_string())?;
        } else {
            cooldown_blocked = true;
        }
    }

    let item = fetch_vocab_item(&conn, id, &today)?;
    Ok(ReviewVocabResult {
        cooldown_blocked,
        just_mastered,
        item,
    })
}

#[tauri::command]
pub fn toggle_vocab_mastered(
    db: State<'_, DbState>,
    id: i64,
    mastered: bool,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE vocab_book SET mastered = ?1, review_streak = CASE WHEN ?1 = 0 THEN 0 ELSE review_streak END WHERE id = ?2",
        params![if mastered { 1 } else { 0 }, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_vocab_word(db: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM vocab_book WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Reminder Session Launcher (F4) ----------

#[allow(dead_code)]
fn draw_reminder_part_questions(
    conn: &rusqlite::Connection,
    part: i64,
    need: usize,
    prefer_wrong: bool,
    today: &str,
    seen: &mut HashSet<String>,
) -> Result<Vec<String>, String> {
    let mut picked: Vec<String> = Vec::new();
    if need == 0 {
        return Ok(picked);
    }

    if prefer_wrong {
        let sql = format!(
            "
            SELECT wb.question_id
            FROM wrong_book wb
            INNER JOIN bank.questions q ON wb.question_id = q.id
            WHERE wb.mastered = 0 AND q.part = ?1
            ORDER BY CASE WHEN wb.last_correct_at IS NULL OR substr(wb.last_correct_at, 1, 10) < '{}' THEN 0 ELSE 1 END ASC,
                     wb.wrong_count DESC, RANDOM()
            LIMIT ?2
            ",
            today
        );
        let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
        let rows: Vec<String> = stmt
            .query_map(params![part, (need + 8) as i64], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        for qid in rows {
            if picked.len() >= need {
                break;
            }
            if seen.insert(qid.clone()) {
                picked.push(qid);
            }
        }
    }

    // For passage-grouped parts (Part 3, 4, 6, 7), draw contiguous questions from the same passage so
    // conversations/talks/reading sets stay together cleanly instead of fragmenting across passages.
    if picked.len() < need && matches!(part, 3 | 4 | 6 | 7) {
        let remain = need - picked.len();
        let passage_sql = "
            SELECT q.passage_id
            FROM bank.questions q
            LEFT JOIN (
                SELECT question_id, COUNT(*) AS cnt FROM answers WHERE chosen IS NOT NULL GROUP BY question_id
            ) st ON q.id = st.question_id
            WHERE q.part = ?1 AND q.passage_id IS NOT NULL AND q.passage_id != ''
            GROUP BY q.passage_id
            ORDER BY AVG(COALESCE(st.cnt, 0)) ASC, RANDOM()
            LIMIT ?2
        ";
        let mut pstmt = conn.prepare(passage_sql).map_err(|e| e.to_string())?;
        let pids: Vec<String> = pstmt
            .query_map(params![part, (remain + 6) as i64], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        let mut qstmt = conn
            .prepare("SELECT id FROM bank.questions WHERE part = ?1 AND passage_id = ?2 ORDER BY q_no ASC")
            .map_err(|e| e.to_string())?;
        for pid in pids {
            if picked.len() >= need {
                break;
            }
            let qids: Vec<String> = qstmt
                .query_map(params![part, &pid], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .filter_map(|r| r.ok())
                .collect();
            for qid in qids {
                if picked.len() >= need {
                    break;
                }
                if seen.insert(qid.clone()) {
                    picked.push(qid);
                }
            }
        }
    }

    if picked.len() < need {
        let remain = (need - picked.len()) as i64;
        let sql = "
            SELECT q.id
            FROM bank.questions q
            LEFT JOIN (
                SELECT question_id, COUNT(*) AS cnt FROM answers WHERE chosen IS NOT NULL GROUP BY question_id
            ) st ON q.id = st.question_id
            WHERE q.part = ?1
            ORDER BY COALESCE(st.cnt, 0) ASC, RANDOM()
            LIMIT ?2
        ";
        let mut stmt = conn.prepare(sql).map_err(|e| e.to_string())?;
        let rows: Vec<String> = stmt
            .query_map(params![part, remain + 12], |r| r.get(0))
            .map_err(|e| e.to_string())?
            .filter_map(|r| r.ok())
            .collect();
        for qid in rows {
            if picked.len() >= need {
                break;
            }
            if seen.insert(qid.clone()) {
                picked.push(qid);
            }
        }
    }

    Ok(picked)
}

#[allow(dead_code)]
pub fn create_reminder_session(
    conn: &rusqlite::Connection,
    count: usize,
    target_parts: &[i64],
    prefer_wrong: bool,
    reminder_id: Option<i64>,
) -> Result<String, String> {
    let limit = count.clamp(1, 30);
    let today = today_str();

    // Normalize selected parts (1..=7, sorted & deduped)
    let mut requested: Vec<i64> = target_parts
        .iter()
        .copied()
        .filter(|p| (1..=7).contains(p))
        .collect();
    requested.sort_unstable();
    requested.dedup();
    if requested.is_empty() {
        requested.push(5);
    }

    // Filter to parts actually present in bank.questions (e.g. if user switched to reading-only pack)
    let available: Vec<i64> = requested
        .iter()
        .copied()
        .filter(|p| {
            conn.query_row(
                "SELECT 1 FROM bank.questions WHERE part = ?1 LIMIT 1",
                [p],
                |r| r.get::<_, i64>(0),
            )
            .is_ok()
        })
        .collect();
    let active_parts = if available.is_empty() {
        vec![5]
    } else {
        available
    };

    // Allocate balanced quotas across active_parts; if limit < active_parts.len(), rotate randomly via SQLite RANDOM()
    let k = active_parts.len();
    let base = limit / k;
    let rem = limit % k;
    let offset: usize = if rem > 0 {
        let rnd: i64 = conn
            .query_row("SELECT ABS(RANDOM())", [], |r| r.get(0))
            .unwrap_or(0);
        (rnd as usize) % k
    } else {
        0
    };

    let mut seen: HashSet<String> = HashSet::new();
    let mut buckets: Vec<(i64, Vec<String>)> = Vec::with_capacity(k);
    let mut total_picked = 0usize;

    for (idx, &part) in active_parts.iter().enumerate() {
        let extra = if rem > 0 && ((idx + k - offset) % k) < rem {
            1
        } else {
            0
        };
        let quota = base + extra;
        let mut picked = draw_reminder_part_questions(
            conn,
            part,
            quota,
            prefer_wrong,
            &today,
            &mut seen,
        )?;
        total_picked += picked.len();
        buckets.push((part, std::mem::take(&mut picked)));
    }

    // Spillover: if any part ran short, top up from other selected parts
    if total_picked < limit {
        for (part, bucket) in &mut buckets {
            if total_picked >= limit {
                break;
            }
            let need = limit - total_picked;
            let extra_picked =
                draw_reminder_part_questions(conn, *part, need, prefer_wrong, &today, &mut seen)?;
            total_picked += extra_picked.len();
            bucket.extend(extra_picked);
        }
    }

    // Assemble in ascending Part order so passage groups stay contiguous
    let mut selected: Vec<String> = Vec::with_capacity(total_picked);
    for (_, bucket) in buckets {
        selected.extend(bucket);
    }

    if selected.is_empty() {
        return Err("没有可用题目".to_string());
    }

    conn.execute(
        "UPDATE practice_sessions SET status = 'paused' WHERE status = 'in_progress' AND mode NOT IN ('mock_full', 'mock_mini')",
        [],
    )
    .map_err(|e| e.to_string())?;

    let id = Uuid::new_v4().to_string();
    let qids_json = serde_json::to_string(&selected).map_err(|e| e.to_string())?;
    let parts_label = if active_parts.len() == 1 {
        format!("Part {}", active_parts[0])
    } else {
        let joined = active_parts
            .iter()
            .map(|p| p.to_string())
            .collect::<Vec<_>>()
            .join("+");
        format!("Part {} 混合", joined)
    };
    let title = format!(
        "碎片微任务 · {} ({} 题)",
        parts_label,
        selected.len()
    );
    let cfg = serde_json::json!({
        "reminder_id": reminder_id,
        "target_part": active_parts.first().copied(),
        "target_parts": active_parts,
        "prefer_wrong": prefer_wrong
    })
    .to_string();
    conn.execute(
        "
        INSERT INTO practice_sessions (
            id, mode, title, status, config_json, question_ids_json, current_index, source_reminder_id, started_at
        ) VALUES (?1, 'drill', ?2, 'in_progress', ?3, ?4, 0, ?5, ?6)
        ",
        params![id, title, cfg, qids_json, reminder_id, now_iso()],
    )
    .map_err(|e| e.to_string())?;
    Ok(id)
}

// ---------- Mock Exam (F2) ----------

fn estimate_toeic_reading_score(correct: i64, total: i64) -> i64 {
    if total <= 0 {
        return 5;
    }
    // Scale accuracy onto official 100-question TOEIC Reading curve (5..495 in steps of 5)
    let norm_correct = ((correct as f64 / total as f64) * 100.0).round() as i64;
    let raw = if norm_correct <= 15 {
        5
    } else if norm_correct >= 98 {
        495
    } else {
        let score = 5.0 + ((norm_correct - 10) as f64 / 88.0) * 490.0;
        ((score / 5.0).round() as i64) * 5
    };
    raw.clamp(5, 495)
}

fn estimate_toeic_listening_score(correct: i64, total: i64) -> i64 {
    if total <= 0 {
        return 5;
    }
    // Standard ETS TOEIC Listening curve (slightly more forgiving at the top: ~93/100 ≈ 495)
    let norm_correct = ((correct as f64 / total as f64) * 100.0).round() as i64;
    let raw = if norm_correct <= 12 {
        5
    } else if norm_correct >= 94 {
        495
    } else {
        let score = 5.0 + ((norm_correct - 8) as f64 / 86.0) * 490.0;
        ((score / 5.0).round() as i64) * 5
    };
    raw.clamp(5, 495)
}

#[derive(Serialize)]
pub struct MockSessionSummaryDto {
    pub id: String,
    pub mode: String,
    pub title: String,
    pub status: String,
    pub total_count: usize,
    pub answered_count: i64,
    pub remaining_ms: Option<i64>,
    pub score_est: Option<i64>,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[derive(Serialize)]
pub struct PartTimingStatDto {
    pub part: i64,
    pub total: i64,
    pub answered: i64,
    pub correct: i64,
    pub avg_sec: f64,
    pub redline_sec: f64,
    pub over_redline: bool,
}

#[derive(Serialize)]
pub struct MockReportDto {
    pub session_id: String,
    pub title: String,
    pub mode: String,
    pub total_questions: i64,
    pub answered_count: i64,
    pub correct_count: i64,
    pub wrong_count: i64,
    pub accuracy_pct: i64,
    pub score_est: i64,
    pub listening_score_est: Option<i64>,
    pub reading_score_est: Option<i64>,
    pub score_range: String,
    pub elapsed_total_sec: i64,
    pub part_breakdown: Vec<PartTimingStatDto>,
    pub started_at: String,
    pub finished_at: Option<String>,
}

#[tauri::command]
pub fn list_mock_sessions(db: State<'_, DbState>) -> Result<Vec<MockSessionSummaryDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "
            SELECT
                s.id, s.mode, s.title, s.status, s.question_ids_json, s.remaining_ms,
                s.score_est, s.started_at, s.finished_at,
                (SELECT COUNT(*) FROM answers a WHERE a.session_id = s.id AND a.chosen IS NOT NULL) AS ans_cnt
            FROM practice_sessions s
            WHERE s.mode LIKE 'mock_%'
            ORDER BY s.started_at DESC
            LIMIT 30
            ",
        )
        .map_err(|e| e.to_string())?;

    let rows = stmt
        .query_map([], |r| {
            let qids_json: String = r.get(4)?;
            let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
            Ok(MockSessionSummaryDto {
                id: r.get(0)?,
                mode: r.get(1)?,
                title: r.get(2)?,
                status: r.get(3)?,
                total_count: qids.len(),
                answered_count: r.get(9)?,
                remaining_ms: r.get(5)?,
                score_est: r.get(6)?,
                started_at: r.get(7)?,
                finished_at: r.get(8)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn start_mock_session(
    db: State<'_, DbState>,
    spec: String, // "full" | "mini" | "listening_full" | "mini_listening" | "full_exam"
    test_no: Option<i64>,
) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;

    let (mode, title, duration_ms, qids): (&str, String, i64, Vec<String>) = match spec.as_str() {
        "full" => {
            let tno = test_no.unwrap_or(1).max(1);
            let mut stmt = conn
                .prepare("SELECT id FROM bank.questions WHERE test_no = ?1 AND part IN (5, 6, 7) ORDER BY q_no ASC")
                .map_err(|e| e.to_string())?;
            let ids: Vec<String> = stmt
                .query_map([tno], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .filter_map(|r| r.ok())
                .collect();
            (
                "mock_full",
                format!("全真阅读模考 · Test {:02} (75 分钟)", tno),
                75 * 60 * 1000,
                ids,
            )
        }
        "listening_full" => {
            let tno = test_no.unwrap_or(1).max(1);
            let mut stmt = conn
                .prepare("SELECT id FROM bank.questions WHERE test_no = ?1 AND part IN (1, 2, 3, 4) ORDER BY q_no ASC")
                .map_err(|e| e.to_string())?;
            let ids: Vec<String> = stmt
                .query_map([tno], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .filter_map(|r| r.ok())
                .collect();
            (
                "mock_listening_full",
                format!("全真听力模考 · Test {:02} (45 分钟)", tno),
                45 * 60 * 1000,
                ids,
            )
        }
        "full_exam" => {
            let tno = test_no.unwrap_or(1).max(1);
            let mut stmt = conn
                .prepare("SELECT id FROM bank.questions WHERE test_no = ?1 ORDER BY part ASC, q_no ASC")
                .map_err(|e| e.to_string())?;
            let ids: Vec<String> = stmt
                .query_map([tno], |r| r.get(0))
                .map_err(|e| e.to_string())?
                .filter_map(|r| r.ok())
                .collect();
            (
                "mock_exam_200",
                format!("听读全真联考 · Test {:02} (听力45m + 阅读75m)", tno),
                120 * 60 * 1000,
                ids,
            )
        }
        "mini_listening" => {
            // Mini listening mock: 15 min, ~25 Qs (2 P1 + 8 P2 + 3 P3 passages [9 Qs] + 2 P4 passages [6 Qs])
            let mut ids: Vec<String> = Vec::new();
            for (pt, lim) in [(1i64, 2i64), (2i64, 8i64)] {
                let mut st = conn
                    .prepare("SELECT id FROM bank.questions WHERE part = ?1 ORDER BY RANDOM() LIMIT ?2")
                    .map_err(|e| e.to_string())?;
                let rows: Vec<String> = st
                    .query_map(params![pt, lim], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                ids.extend(rows);
            }
            for (pt, pass_lim) in [(3i64, 3i64), (4i64, 2i64)] {
                let mut sp = conn
                    .prepare("SELECT id FROM bank.passages WHERE part = ?1 ORDER BY RANDOM() LIMIT ?2")
                    .map_err(|e| e.to_string())?;
                let pids: Vec<String> = sp
                    .query_map(params![pt, pass_lim], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                for pid in pids {
                    let mut sq = conn
                        .prepare("SELECT id FROM bank.questions WHERE passage_id = ?1 ORDER BY q_no ASC")
                        .map_err(|e| e.to_string())?;
                    let rq: Vec<String> = sq
                        .query_map([&pid], |r| r.get(0))
                        .map_err(|e| e.to_string())?
                        .filter_map(|r| r.ok())
                        .collect();
                    ids.extend(rq);
                }
            }
            let cnt = ids.len();
            (
                "mock_mini_listening",
                format!("迷你听力模考 · {} 题 (15 分钟)", cnt),
                15 * 60 * 1000,
                ids,
            )
        }
        _ => {
            // Mini reading mock: 25 min, ~33 Qs
            let mut ids: Vec<String> = Vec::new();
            {
                let mut s5 = conn
                    .prepare("SELECT id FROM bank.questions WHERE part = 5 ORDER BY RANDOM() LIMIT 10")
                    .map_err(|e| e.to_string())?;
                let r5: Vec<String> = s5
                    .query_map([], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                ids.extend(r5);
            }
            {
                let p6_id: Option<String> = conn
                    .query_row(
                        "SELECT id FROM bank.passages WHERE part = 6 ORDER BY RANDOM() LIMIT 1",
                        [],
                        |r| r.get(0),
                    )
                    .optional()
                    .map_err(|e| e.to_string())?;
                if let Some(pid) = p6_id {
                    let mut sq = conn
                        .prepare("SELECT id FROM bank.questions WHERE passage_id = ?1 ORDER BY q_no ASC")
                        .map_err(|e| e.to_string())?;
                    let rq: Vec<String> = sq
                        .query_map([&pid], |r| r.get(0))
                        .map_err(|e| e.to_string())?
                        .filter_map(|r| r.ok())
                        .collect();
                    ids.extend(rq);
                }
            }
            {
                let mut sp7 = conn
                    .prepare("SELECT id FROM bank.passages WHERE part = 7 ORDER BY RANDOM()")
                    .map_err(|e| e.to_string())?;
                let p7_ids: Vec<String> = sp7
                    .query_map([], |r| r.get(0))
                    .map_err(|e| e.to_string())?
                    .filter_map(|r| r.ok())
                    .collect();
                let mut p7_cnt = 0usize;
                for pid in p7_ids {
                    let mut sq = conn
                        .prepare("SELECT id FROM bank.questions WHERE passage_id = ?1 ORDER BY q_no ASC")
                        .map_err(|e| e.to_string())?;
                    let rq: Vec<String> = sq
                        .query_map([&pid], |r| r.get(0))
                        .map_err(|e| e.to_string())?
                        .filter_map(|r| r.ok())
                        .collect();
                    p7_cnt += rq.len();
                    ids.extend(rq);
                    if p7_cnt >= 18 {
                        break;
                    }
                }
            }
            let cnt = ids.len();
            (
                "mock_mini",
                format!("迷你阅读模考 · {} 题 (25 分钟)", cnt),
                25 * 60 * 1000,
                ids,
            )
        }
    };

    if qids.is_empty() {
        return Err("题库为空，无法开启模考".to_string());
    }

    let id = Uuid::new_v4().to_string();
    let qids_json = serde_json::to_string(&qids).map_err(|e| e.to_string())?;
    let cfg = if mode == "mock_exam_200" {
        serde_json::json!({
            "spec": spec,
            "test_no": test_no,
            "duration_ms": duration_ms,
            "stage": "listening",
            "listening_ms": 45 * 60 * 1000,
            "reading_ms": 75 * 60 * 1000
        })
        .to_string()
    } else {
        serde_json::json!({ "spec": spec, "test_no": test_no, "duration_ms": duration_ms }).to_string()
    };

    conn.execute(
        "
        INSERT INTO practice_sessions (
            id, mode, title, status, config_json, question_ids_json, current_index, remaining_ms, started_at
        ) VALUES (?1, ?2, ?3, 'in_progress', ?4, ?5, 0, ?6, ?7)
        ",
        params![id, mode, title, cfg, qids_json, duration_ms, now_iso()],
    )
    .map_err(|e| format!("创建模考会话失败: {}", e))?;

    Ok(id)
}

fn update_session_exam_stage(
    conn: &rusqlite::Connection,
    session_id: &str,
    exam_stage: Option<&str>,
) -> Result<(), String> {
    let Some(stage) = exam_stage else {
        return Ok(());
    };
    let raw_cfg: String = conn
        .query_row(
            "SELECT config_json FROM practice_sessions WHERE id = ?1",
            [session_id],
            |r| r.get(0),
        )
        .unwrap_or_else(|_| "{}".to_string());
    let mut val: serde_json::Value =
        serde_json::from_str(&raw_cfg).unwrap_or_else(|_| serde_json::json!({}));
    if let Some(obj) = val.as_object_mut() {
        obj.insert("stage".to_string(), serde_json::Value::String(stage.to_string()));
    }
    let updated_cfg = serde_json::to_string(&val).map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE practice_sessions SET config_json = ?1 WHERE id = ?2 AND status != 'completed'",
        params![updated_cfg, session_id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn save_mock_answer(
    db: State<'_, DbState>,
    session_id: String,
    question_id: String,
    chosen: Option<String>,
    is_flagged: bool,
    elapsed_ms: i64,
    remaining_ms: i64,
    current_index: i64,
    exam_stage: Option<String>,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    let clamped_ms = elapsed_ms.clamp(0, 600_000);

    conn.execute(
        "
        INSERT INTO answers (session_id, question_id, chosen, is_correct, is_guessed, is_flagged, elapsed_ms, answered_at)
        VALUES (?1, ?2, ?3, 0, 0, ?4, ?5, ?6)
        ON CONFLICT(session_id, question_id) DO UPDATE SET
            chosen = excluded.chosen,
            is_flagged = excluded.is_flagged,
            elapsed_ms = answers.elapsed_ms + excluded.elapsed_ms,
            answered_at = excluded.answered_at
        ",
        params![
            &session_id,
            &question_id,
            chosen,
            if is_flagged { 1 } else { 0 },
            clamped_ms,
            &now
        ],
    )
    .map_err(|e| e.to_string())?;

    conn.execute(
        "UPDATE practice_sessions SET remaining_ms = ?1, current_index = ?2, status = 'in_progress' WHERE id = ?3 AND status != 'completed'",
        params![remaining_ms.max(0), current_index.max(0), &session_id],
    )
    .map_err(|e| e.to_string())?;
    update_session_exam_stage(&conn, &session_id, exam_stage.as_deref())?;

    Ok(())
}

#[tauri::command]
pub fn pause_mock_session(
    db: State<'_, DbState>,
    session_id: String,
    remaining_ms: i64,
    current_index: i64,
    exam_stage: Option<String>,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE practice_sessions SET status = 'paused', remaining_ms = ?1, current_index = ?2 WHERE id = ?3 AND status != 'completed'",
        params![remaining_ms.max(0), current_index.max(0), &session_id],
    )
    .map_err(|e| e.to_string())?;
    update_session_exam_stage(&conn, &session_id, exam_stage.as_deref())?;
    Ok(())
}

#[tauri::command]
pub fn submit_mock_session(
    db: State<'_, DbState>,
    session_id: String,
    remaining_ms: i64,
) -> Result<MockReportDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let now = now_iso();

    let (mode, status, qids_json): (String, String, String) = conn
        .query_row(
            "SELECT mode, status, question_ids_json FROM practice_sessions WHERE id = ?1",
            [&session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
        )
        .map_err(|e| format!("模考会话不存在: {}", e))?;

    if status != "completed" {
        let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
        let mut answered_cnt = 0i64;
        let mut l_tot = 0i64;
        let mut l_corr = 0i64;
        let mut r_tot = 0i64;
        let mut r_corr = 0i64;

        for qid in &qids {
            let (part, correct_ans): (i64, String) = conn
                .query_row(
                    "SELECT part, answer FROM bank.questions WHERE id = ?1",
                    [qid],
                    |r| Ok((r.get(0)?, r.get(1)?)),
                )
                .unwrap_or((5, String::new()));

            let chosen: Option<String> = conn
                .query_row(
                    "SELECT chosen FROM answers WHERE session_id = ?1 AND question_id = ?2",
                    params![&session_id, qid],
                    |r| r.get(0),
                )
                .optional()
                .unwrap_or(None)
                .flatten();

            let is_correct = chosen
                .as_deref()
                .map(|c| c.eq_ignore_ascii_case(&correct_ans))
                .unwrap_or(false);

            if chosen.is_some() {
                answered_cnt += 1;
            }
            if (1..=4).contains(&part) {
                l_tot += 1;
                if is_correct {
                    l_corr += 1;
                }
            } else {
                r_tot += 1;
                if is_correct {
                    r_corr += 1;
                }
            }

            conn.execute(
                "
                INSERT INTO answers (session_id, question_id, chosen, is_correct, is_guessed, is_flagged, elapsed_ms, answered_at)
                VALUES (?1, ?2, ?3, ?4, 0, 0, 0, ?5)
                ON CONFLICT(session_id, question_id) DO UPDATE SET
                    is_correct = excluded.is_correct
                ",
                params![
                    &session_id,
                    qid,
                    chosen,
                    if is_correct { 1 } else { 0 },
                    &now
                ],
            )
            .map_err(|e| e.to_string())?;

            // Add missed/unanswered mock questions to wrong_book automatically
            if !is_correct {
                conn.execute(
                    "
                    INSERT INTO wrong_book (question_id, wrong_count, guess_count, correct_streak, last_wrong_at, mastered, manual_override)
                    VALUES (?1, 1, 0, 0, ?2, 0, 0)
                    ON CONFLICT(question_id) DO UPDATE SET
                        wrong_count = wrong_count + 1,
                        correct_streak = 0,
                        last_wrong_at = ?2,
                        mastered = 0
                    ",
                    params![qid, &now],
                )
                .map_err(|e| e.to_string())?;
            }
        }

        let score_est = match mode.as_str() {
            "mock_exam_200" => {
                estimate_toeic_listening_score(l_corr, l_tot)
                    + estimate_toeic_reading_score(r_corr, r_tot)
            }
            "mock_listening_full" | "mock_mini_listening" => {
                estimate_toeic_listening_score(l_corr, l_tot)
            }
            _ => estimate_toeic_reading_score(r_corr, r_tot),
        };
        conn.execute(
            "UPDATE practice_sessions SET status = 'completed', remaining_ms = ?1, finished_at = ?2, score_est = ?3 WHERE id = ?4",
            params![remaining_ms.max(0), &now, score_est, &session_id],
        )
        .map_err(|e| e.to_string())?;

        // Credit answered questions to daily_stats
        if answered_cnt > 0 {
            let goal = get_daily_goal(&conn);
            conn.execute(
                "
                INSERT INTO daily_stats (date, questions_done, goal) VALUES (?1, ?2, ?3)
                ON CONFLICT(date) DO UPDATE SET questions_done = questions_done + ?2
                ",
                params![&today, answered_cnt, goal],
            )
            .map_err(|e| e.to_string())?;
        }
    }

    build_mock_report(&conn, &session_id)
}

#[derive(Serialize)]
pub struct MockAbortedItemDto {
    pub index: usize,
    pub question_id: String,
    pub part: i64,
    pub q_no: i64,
    pub category: String,
    pub chosen: String,
    pub correct_answer: String,
    pub is_correct: bool,
    pub elapsed_sec: f64,
}

#[derive(Serialize)]
pub struct MockAbortResultDto {
    pub title: String,
    pub mode: String,
    pub total_questions: i64,
    pub answered_count: i64,
    pub correct_count: i64,
    pub wrong_count: i64,
    pub accuracy_pct: i64,
    pub elapsed_total_sec: i64,
    pub part_breakdown: Vec<PartTimingStatDto>,
    pub answered_items: Vec<MockAbortedItemDto>,
}

#[tauri::command]
pub fn abort_mock_session(
    db: State<'_, DbState>,
    session_id: String,
    remaining_ms: i64,
) -> Result<MockAbortResultDto, String> {
    let mut conn = db.conn.lock().map_err(|e| e.to_string())?;

    let (mode, title, status, cfg_json, qids_json): (String, String, String, String, String) = conn
        .query_row(
            "SELECT mode, title, status, config_json, question_ids_json FROM practice_sessions WHERE id = ?1",
            [&session_id],
            |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?, r.get(4)?)),
        )
        .map_err(|e| format!("模考会话不存在: {}", e))?;

    if status == "completed" {
        return Err("该模考已交卷，不能强制退出".to_string());
    }

    let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
    let cfg: serde_json::Value = serde_json::from_str(&cfg_json).unwrap_or_default();
    let default_dur = match mode.as_str() {
        "mock_full" => 75 * 60 * 1000,
        "mock_listening_full" => 45 * 60 * 1000,
        "mock_exam_200" => 120 * 60 * 1000,
        "mock_mini_listening" => 15 * 60 * 1000,
        _ => 25 * 60 * 1000,
    };
    let duration_ms = cfg
        .get("duration_ms")
        .and_then(|v| v.as_i64())
        .unwrap_or(default_dur);
    let elapsed_total_sec = ((duration_ms - remaining_ms.max(0)).max(0)) / 1000;

    let total_questions = qids.len() as i64;
    let mut answered_count = 0i64;
    let mut correct_count = 0i64;
    let mut part_acc: HashMap<i64, (i64, i64, i64)> = HashMap::new(); // part -> (answered, correct, sum_elapsed_ms)
    let mut answered_items = Vec::new();

    for (idx, qid) in qids.iter().enumerate() {
        let ans: Option<(Option<String>, i64)> = conn
            .query_row(
                "SELECT chosen, elapsed_ms FROM answers WHERE session_id = ?1 AND question_id = ?2",
                params![&session_id, qid],
                |r| Ok((r.get(0)?, r.get(1)?)),
            )
            .optional()
            .unwrap_or(None);

        let Some((Some(chosen), el_ms)) = ans else {
            continue;
        };
        let chosen_trim = chosen.trim().to_string();
        if chosen_trim.is_empty() {
            continue;
        }

        let (part, q_no, correct_ans, category): (i64, i64, String, String) = conn
            .query_row(
                "SELECT part, q_no, answer, category FROM bank.questions WHERE id = ?1",
                [qid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap_or((5, (idx + 1) as i64, String::new(), String::new()));

        let is_correct = chosen_trim.eq_ignore_ascii_case(&correct_ans);
        answered_count += 1;
        if is_correct {
            correct_count += 1;
        }
        let entry = part_acc.entry(part).or_insert((0, 0, 0));
        entry.0 += 1;
        if is_correct {
            entry.1 += 1;
        }
        entry.2 += el_ms.max(0);

        answered_items.push(MockAbortedItemDto {
            index: idx + 1,
            question_id: qid.clone(),
            part,
            q_no,
            category,
            chosen: chosen_trim,
            correct_answer: correct_ans,
            is_correct,
            elapsed_sec: (((el_ms.max(0) as f64) / 1000.0) * 10.0).round() / 10.0,
        });
    }

    let mut part_breakdown = Vec::new();
    for (p, redline) in [
        (1i64, 20.0_f64),
        (2i64, 18.0_f64),
        (3i64, 25.0_f64),
        (4i64, 25.0_f64),
        (5i64, 25.0_f64),
        (6i64, 35.0_f64),
        (7i64, 55.0_f64),
    ] {
        if let Some((ans, corr, sum_ms)) = part_acc.get(&p) {
            if *ans > 0 {
                let avg_sec = ((*sum_ms as f64) / 1000.0) / (*ans as f64);
                part_breakdown.push(PartTimingStatDto {
                    part: p,
                    total: *ans,
                    answered: *ans,
                    correct: *corr,
                    avg_sec: (avg_sec * 10.0).round() / 10.0,
                    redline_sec: redline,
                    over_redline: avg_sec > redline,
                });
            }
        }
    }

    // Purge session & answers completely: zero exam result, zero progress, zero wrong_book/daily_stats impact
    let tx = conn.transaction().map_err(|e| e.to_string())?;
    tx.execute("DELETE FROM answers WHERE session_id = ?1", params![&session_id])
        .map_err(|e| format!("清理强制退出答题记录失败: {}", e))?;
    tx.execute(
        "DELETE FROM practice_sessions WHERE id = ?1 AND status != 'completed'",
        params![&session_id],
    )
    .map_err(|e| format!("清理强制退出模考会话失败: {}", e))?;
    tx.commit().map_err(|e| e.to_string())?;

    let wrong_count = (answered_count - correct_count).max(0);
    let accuracy_pct = if answered_count > 0 {
        ((correct_count as f64 / answered_count as f64) * 100.0).round() as i64
    } else {
        0
    };

    Ok(MockAbortResultDto {
        title,
        mode,
        total_questions,
        answered_count,
        correct_count,
        wrong_count,
        accuracy_pct,
        elapsed_total_sec,
        part_breakdown,
        answered_items,
    })
}

#[tauri::command]
pub fn get_mock_report(
    db: State<'_, DbState>,
    session_id: String,
) -> Result<MockReportDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    build_mock_report(&conn, &session_id)
}

fn build_mock_report(conn: &rusqlite::Connection, session_id: &str) -> Result<MockReportDto, String> {
    let (mode, title, cfg_json, qids_json, remaining_ms, score_est, started_at, finished_at): (
        String,
        String,
        String,
        String,
        Option<i64>,
        Option<i64>,
        String,
        Option<String>,
    ) = conn
        .query_row(
            "SELECT mode, title, config_json, question_ids_json, remaining_ms, score_est, started_at, finished_at FROM practice_sessions WHERE id = ?1",
            [session_id],
            |r| {
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    r.get(5)?,
                    r.get(6)?,
                    r.get(7)?,
                ))
            },
        )
        .map_err(|e| format!("读取模考报告失败: {}", e))?;

    let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
    let cfg: serde_json::Value = serde_json::from_str(&cfg_json).unwrap_or_default();
    let default_dur = match mode.as_str() {
        "mock_full" => 75 * 60 * 1000,
        "mock_listening_full" => 45 * 60 * 1000,
        "mock_exam_200" => 120 * 60 * 1000,
        "mock_mini_listening" => 15 * 60 * 1000,
        _ => 25 * 60 * 1000,
    };
    let duration_ms = cfg.get("duration_ms").and_then(|v| v.as_i64()).unwrap_or(default_dur);
    let elapsed_total_sec = ((duration_ms - remaining_ms.unwrap_or(0)).max(0)) / 1000;

    let mut total_q = 0i64;
    let mut answered_q = 0i64;
    let mut correct_q = 0i64;
    let mut l_tot = 0i64;
    let mut l_corr = 0i64;
    let mut r_tot = 0i64;
    let mut r_corr = 0i64;

    // Per-part accumulator: (total, answered, correct, sum_elapsed_ms)
    let mut part_acc: HashMap<i64, (i64, i64, i64, i64)> = HashMap::new();
    for qid in &qids {
        let part: i64 = conn
            .query_row("SELECT part FROM bank.questions WHERE id = ?1", [qid], |r| r.get(0))
            .unwrap_or(5);
        let ans: Option<(Option<String>, i64, i64)> = conn
            .query_row(
                "SELECT chosen, is_correct, elapsed_ms FROM answers WHERE session_id = ?1 AND question_id = ?2",
                params![session_id, qid],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
            )
            .optional()
            .unwrap_or(None);

        total_q += 1;
        if (1..=4).contains(&part) {
            l_tot += 1;
        } else {
            r_tot += 1;
        }
        let entry = part_acc.entry(part).or_insert((0, 0, 0, 0));
        entry.0 += 1;
        if let Some((chosen, is_corr, el_ms)) = ans {
            if chosen.is_some() {
                answered_q += 1;
                entry.1 += 1;
            }
            if is_corr == 1 {
                correct_q += 1;
                entry.2 += 1;
                if (1..=4).contains(&part) {
                    l_corr += 1;
                } else {
                    r_corr += 1;
                }
            }
            entry.3 += el_ms;
        }
    }

    let mut part_breakdown = Vec::new();
    for (p, redline) in [
        (1i64, 20.0_f64),
        (2i64, 18.0_f64),
        (3i64, 25.0_f64),
        (4i64, 25.0_f64),
        (5i64, 25.0_f64),
        (6i64, 35.0_f64),
        (7i64, 55.0_f64),
    ] {
        if let Some((tot, ans, corr, sum_ms)) = part_acc.get(&p) {
            let denom = (*ans).max(1) as f64;
            let avg_sec = ((*sum_ms as f64) / 1000.0) / denom;
            part_breakdown.push(PartTimingStatDto {
                part: p,
                total: *tot,
                answered: *ans,
                correct: *corr,
                avg_sec: (avg_sec * 10.0).round() / 10.0,
                redline_sec: redline,
                over_redline: *ans > 0 && avg_sec > redline,
            });
        }
    }

    let listening_score_est = if l_tot > 0 {
        Some(estimate_toeic_listening_score(l_corr, l_tot))
    } else {
        None
    };
    let reading_score_est = if r_tot > 0 {
        Some(estimate_toeic_reading_score(r_corr, r_tot))
    } else {
        None
    };
    let computed_score = listening_score_est.unwrap_or(0) + reading_score_est.unwrap_or(0);
    let final_score = score_est.unwrap_or(computed_score.max(5));
    let (low, high) = if listening_score_est.is_some() && reading_score_est.is_some() {
        ((final_score - 25).max(10), (final_score + 25).min(990))
    } else {
        ((final_score - 15).max(5), (final_score + 15).min(495))
    };
    let accuracy_pct = if total_q > 0 {
        ((correct_q as f64 / total_q as f64) * 100.0).round() as i64
    } else {
        0
    };

    Ok(MockReportDto {
        session_id: session_id.to_string(),
        title,
        mode,
        total_questions: total_q,
        answered_count: answered_q,
        correct_count: correct_q,
        wrong_count: total_q - correct_q,
        accuracy_pct,
        score_est: final_score,
        listening_score_est,
        reading_score_est,
        score_range: format!("{} – {}", low, high),
        elapsed_total_sec,
        part_breakdown,
        started_at,
        finished_at,
    })
}

#[tauri::command]
pub fn start_session_wrong_review(
    db: State<'_, DbState>,
    source_session_id: String,
) -> Result<String, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "
            SELECT a.question_id
            FROM answers a
            INNER JOIN bank.questions q ON a.question_id = q.id
            WHERE a.session_id = ?1 AND a.is_correct = 0
            ORDER BY q.q_no ASC
            ",
        )
        .map_err(|e| e.to_string())?;
    let qids: Vec<String> = stmt
        .query_map([&source_session_id], |r| r.get(0))
        .map_err(|e| e.to_string())?
        .filter_map(|r| r.ok())
        .collect();
    if qids.is_empty() {
        return Err("本套模考全对，没有错题需要复盘！".to_string());
    }
    let title = format!("模考错题复盘 ({} 题)", qids.len());
    let cfg = serde_json::json!({ "source_mock": source_session_id }).to_string();
    create_session_record(&conn, "wrong_book", &title, &cfg, &qids)
}

// ---------- Stats Dashboard (F6) ----------

#[derive(Serialize)]
pub struct DailyPointDto {
    pub date: String,
    pub done: i64,
    pub goal: i64,
}

#[derive(Serialize)]
pub struct WeakCategoryDto {
    pub part: i64,
    pub category: String,
    pub attempts: i64,
    pub correct: i64,
    pub accuracy_pct: i64,
    pub is_weak: bool,
}

#[derive(Serialize)]
pub struct DashboardStatsDto {
    pub total_attempts: i64,
    pub unique_answered: i64,
    pub overall_accuracy_pct: i64,
    pub today_done: i64,
    pub daily_goal: i64,
    pub daily_14d: Vec<DailyPointDto>,
    pub part_stats: Vec<PartTimingStatDto>,
    pub weak_categories: Vec<WeakCategoryDto>,
    pub wrong_unmastered: i64,
    pub wrong_mastered: i64,
    pub vocab_unmastered: i64,
    pub vocab_mastered: i64,
    pub recent_mocks: Vec<MockSessionSummaryDto>,
}

#[tauri::command]
pub fn get_dashboard_stats(db: State<'_, DbState>) -> Result<DashboardStatsDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let today = today_str();
    let daily_goal = get_daily_goal(&conn);

    let (total_attempts, total_correct): (i64, i64) = conn
        .query_row(
            "SELECT COUNT(*), COALESCE(SUM(CASE WHEN is_correct = 1 THEN 1 ELSE 0 END), 0) FROM answers WHERE chosen IS NOT NULL",
            [],
            |r| Ok((r.get(0)?, r.get(1)?)),
        )
        .unwrap_or((0, 0));

    let unique_answered: i64 = conn
        .query_row(
            "SELECT COUNT(DISTINCT question_id) FROM answers WHERE chosen IS NOT NULL",
            [],
            |r| r.get(0),
        )
        .unwrap_or(0);

    let overall_accuracy_pct = if total_attempts > 0 {
        ((total_correct as f64 / total_attempts as f64) * 100.0).round() as i64
    } else {
        0
    };

    let today_done: i64 = conn
        .query_row(
            "SELECT questions_done FROM daily_stats WHERE date = ?1",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    // Build continuous 14-day series
    let mut daily_map: HashMap<String, (i64, i64)> = HashMap::new();
    {
        let mut stmt = conn
            .prepare("SELECT date, questions_done, goal FROM daily_stats ORDER BY date DESC LIMIT 30")
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| Ok((r.get::<_, String>(0)?, r.get::<_, i64>(1)?, r.get::<_, i64>(2)?)))
            .map_err(|e| e.to_string())?;
        for item in rows.flatten() {
            daily_map.insert(item.0, (item.1, item.2));
        }
    }
    let mut daily_14d = Vec::with_capacity(14);
    let now_date = Local::now().date_naive();
    for offset in (0..14).rev() {
        let d = (now_date - chrono::Duration::days(offset))
            .format("%Y-%m-%d")
            .to_string();
        let (done, goal) = daily_map.get(&d).copied().unwrap_or((0, daily_goal));
        daily_14d.push(DailyPointDto { date: d, done, goal });
    }

    // Per-Part stats with speed redlines (include Parts 1..4 only when bank contains them)
    let mut part_stats = Vec::new();
    for (p, redline) in [
        (1i64, 20.0_f64),
        (2i64, 18.0_f64),
        (3i64, 25.0_f64),
        (4i64, 25.0_f64),
        (5i64, 25.0_f64),
        (6i64, 35.0_f64),
        (7i64, 55.0_f64),
    ] {
        let (tot, ans, corr, avg_ms): (i64, i64, i64, f64) = conn
            .query_row(
                "
                SELECT
                    (SELECT COUNT(*) FROM bank.questions WHERE part = ?1),
                    COUNT(a.id),
                    COALESCE(SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END), 0),
                    COALESCE(AVG(CASE WHEN a.elapsed_ms > 0 THEN a.elapsed_ms END), 0)
                FROM answers a
                INNER JOIN bank.questions q ON a.question_id = q.id
                WHERE q.part = ?1 AND a.chosen IS NOT NULL
                ",
                [p],
                |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?, r.get(3)?)),
            )
            .unwrap_or((0, 0, 0, 0.0));
        if tot == 0 && p <= 4 {
            continue;
        }
        let avg_sec = ((avg_ms / 1000.0) * 10.0).round() / 10.0;
        part_stats.push(PartTimingStatDto {
            part: p,
            total: tot,
            answered: ans,
            correct: corr,
            avg_sec,
            redline_sec: redline,
            over_redline: ans > 0 && avg_sec > redline,
        });
    }

    // Weak categories (<60% & >=3 attempts flagged as weak)
    let mut weak_categories = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "
                SELECT
                    q.part,
                    q.category,
                    COUNT(a.id) AS attempts,
                    COALESCE(SUM(CASE WHEN a.is_correct = 1 THEN 1 ELSE 0 END), 0) AS correct
                FROM answers a
                INNER JOIN bank.questions q ON a.question_id = q.id
                WHERE a.chosen IS NOT NULL
                GROUP BY q.part, q.category
                HAVING COUNT(a.id) > 0
                ORDER BY (CAST(correct AS REAL) / COUNT(a.id)) ASC, attempts DESC
                ",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                let part: i64 = r.get(0)?;
                let category: String = r.get(1)?;
                let attempts: i64 = r.get(2)?;
                let correct: i64 = r.get(3)?;
                let acc = ((correct as f64 / attempts.max(1) as f64) * 100.0).round() as i64;
                Ok(WeakCategoryDto {
                    part,
                    category,
                    attempts,
                    correct,
                    accuracy_pct: acc,
                    is_weak: attempts >= 3 && acc < 60,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows.flatten() {
            weak_categories.push(item);
        }
    }

    let wrong_unmastered: i64 = conn
        .query_row("SELECT COUNT(*) FROM wrong_book WHERE mastered = 0", [], |r| r.get(0))
        .unwrap_or(0);
    let wrong_mastered: i64 = conn
        .query_row("SELECT COUNT(*) FROM wrong_book WHERE mastered = 1", [], |r| r.get(0))
        .unwrap_or(0);
    let vocab_unmastered: i64 = conn
        .query_row("SELECT COUNT(*) FROM vocab_book WHERE mastered = 0", [], |r| r.get(0))
        .unwrap_or(0);
    let vocab_mastered: i64 = conn
        .query_row("SELECT COUNT(*) FROM vocab_book WHERE mastered = 1", [], |r| r.get(0))
        .unwrap_or(0);

    let mut recent_mocks = Vec::new();
    {
        let mut stmt = conn
            .prepare(
                "
                SELECT
                    s.id, s.mode, s.title, s.status, s.question_ids_json, s.remaining_ms,
                    s.score_est, s.started_at, s.finished_at,
                    (SELECT COUNT(*) FROM answers a WHERE a.session_id = s.id AND a.chosen IS NOT NULL) AS ans_cnt
                FROM practice_sessions s
                WHERE s.mode LIKE 'mock_%' AND s.status = 'completed'
                ORDER BY s.finished_at DESC
                LIMIT 10
                ",
            )
            .map_err(|e| e.to_string())?;
        let rows = stmt
            .query_map([], |r| {
                let qids_json: String = r.get(4)?;
                let qids: Vec<String> = serde_json::from_str(&qids_json).unwrap_or_default();
                Ok(MockSessionSummaryDto {
                    id: r.get(0)?,
                    mode: r.get(1)?,
                    title: r.get(2)?,
                    status: r.get(3)?,
                    total_count: qids.len(),
                    answered_count: r.get(9)?,
                    remaining_ms: r.get(5)?,
                    score_est: r.get(6)?,
                    started_at: r.get(7)?,
                    finished_at: r.get(8)?,
                })
            })
            .map_err(|e| e.to_string())?;
        for item in rows.flatten() {
            recent_mocks.push(item);
        }
    }

    Ok(DashboardStatsDto {
        total_attempts,
        unique_answered,
        overall_accuracy_pct,
        today_done,
        daily_goal,
        daily_14d,
        part_stats,
        weak_categories,
        wrong_unmastered,
        wrong_mastered,
        vocab_unmastered,
        vocab_mastered,
        recent_mocks,
    })
}

// ---------- Core Vocabulary (6,200+ NGSL / TSL / BSL / NAWL) ----------

#[derive(Serialize)]
pub struct CoreVocabListSummaryDto {
    pub list_name: String,
    pub label: String,
    pub total: i64,
    pub known: i64,
}

#[derive(Serialize)]
pub struct CoreVocabItemDto {
    pub word_lower: String,
    pub word: String,
    pub phonetic: String,
    pub meaning: String,
    pub definition_en: String,
    pub lists: Vec<String>,
    pub band: i64,
    pub status: String, // "unseen" | "learning" | "known"
    pub in_vocab_book: bool,
}

#[derive(Serialize)]
pub struct CoreVocabPageDto {
    pub total: i64,
    pub known_in_filter: i64,
    pub items: Vec<CoreVocabItemDto>,
}

#[tauri::command]
pub fn get_core_vocab_summary(db: State<'_, DbState>) -> Result<Vec<CoreVocabListSummaryDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let specs = [
        ("TSL", "TSL 托业专项"),
        ("BSL", "BSL 商务核心"),
        ("NGSL", "NGSL 通用核心"),
        ("NAWL", "NAWL 学术进阶"),
        ("ALL", "全部核心词表"),
    ];
    let mut out = Vec::new();
    for (code, label) in specs {
        let where_clause = if code == "ALL" {
            String::from("1=1")
        } else {
            format!("c.lists LIKE '%,{},%'", code)
        };
        let sql = format!(
            "
            SELECT
                COUNT(*),
                COALESCE(SUM(CASE WHEN p.status = 'known' THEN 1 ELSE 0 END), 0)
            FROM bank.core_vocab c
            LEFT JOIN core_vocab_progress p ON c.word_lower = p.word_lower
            WHERE {}
            ",
            where_clause
        );
        let (total, known): (i64, i64) = conn
            .query_row(&sql, [], |r| Ok((r.get(0)?, r.get(1)?)))
            .unwrap_or((0, 0));
        out.push(CoreVocabListSummaryDto {
            list_name: code.to_string(),
            label: label.to_string(),
            total,
            known,
        });
    }
    Ok(out)
}

#[tauri::command]
pub fn list_core_vocab(
    db: State<'_, DbState>,
    list_filter: Option<String>, // "TSL" | "BSL" | "NGSL" | "NAWL" | "ALL"
    band: Option<i64>,           // 1..12
    status: Option<String>,      // "unseen" | "known" | "all"
    query: Option<String>,
    limit: Option<usize>,
    offset: Option<usize>,
) -> Result<CoreVocabPageDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut cond = String::from("1=1");

    if let Some(ref lf) = list_filter {
        if !lf.is_empty() && lf != "ALL" {
            let safe = lf.replace('\'', "");
            cond.push_str(&format!(" AND c.lists LIKE '%,{},%'", safe));
        }
    }
    if let Some(b) = band {
        if (1..=12).contains(&b) {
            cond.push_str(&format!(" AND c.band = {}", b));
        }
    }
    if let Some(ref q) = query {
        let trimmed = q.trim().to_lowercase();
        if !trimmed.is_empty() {
            let esc = trimmed.replace('\'', "''");
            cond.push_str(&format!(
                " AND (c.word_lower LIKE '%{0}%' OR lower(c.meaning) LIKE '%{0}%')",
                esc
            ));
        }
    }

    let base_count_sql = format!(
        "
        SELECT
            COUNT(*),
            COALESCE(SUM(CASE WHEN p.status = 'known' THEN 1 ELSE 0 END), 0)
        FROM bank.core_vocab c
        LEFT JOIN core_vocab_progress p ON c.word_lower = p.word_lower
        WHERE {}
        ",
        cond
    );
    let (all_matching, known_in_filter): (i64, i64) = conn
        .query_row(&base_count_sql, [], |r| Ok((r.get(0)?, r.get(1)?)))
        .unwrap_or((0, 0));

    let mut status_cond = cond.clone();
    match status.as_deref() {
        Some("known") => status_cond.push_str(" AND p.status = 'known'"),
        Some("unseen") => status_cond.push_str(" AND (p.status IS NULL OR p.status != 'known')"),
        _ => {}
    }

    let total: i64 = conn
        .query_row(
            &format!(
                "SELECT COUNT(*) FROM bank.core_vocab c LEFT JOIN core_vocab_progress p ON c.word_lower = p.word_lower WHERE {}",
                status_cond
            ),
            [],
            |r| r.get(0),
        )
        .unwrap_or(all_matching);

    let lim = limit.unwrap_or(50).clamp(1, 200) as i64;
    let off = offset.unwrap_or(0) as i64;

    let sql = format!(
        "
        SELECT
            c.word_lower, c.word, c.phonetic, c.meaning, c.definition_en, c.lists, c.band,
            COALESCE(p.status, 'unseen') AS st,
            CASE WHEN vb.id IS NOT NULL THEN 1 ELSE 0 END AS in_vb
        FROM bank.core_vocab c
        LEFT JOIN core_vocab_progress p ON c.word_lower = p.word_lower
        LEFT JOIN vocab_book vb ON c.word_lower = vb.word_lower
        WHERE {}
        ORDER BY c.band ASC, c.rank_order ASC, c.word_lower ASC
        LIMIT ?1 OFFSET ?2
        ",
        status_cond
    );

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map(params![lim, off], |r| {
            let lists_raw: String = r.get(5)?;
            let lists: Vec<String> = lists_raw
                .split(',')
                .filter(|s| !s.is_empty())
                .map(|s| s.to_string())
                .collect();
            Ok(CoreVocabItemDto {
                word_lower: r.get(0)?,
                word: r.get(1)?,
                phonetic: r.get(2)?,
                meaning: r.get(3)?,
                definition_en: r.get(4)?,
                lists,
                band: r.get(6)?,
                status: r.get(7)?,
                in_vocab_book: r.get::<_, i64>(8)? == 1,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut items = Vec::new();
    for item in rows {
        items.push(item.map_err(|e| e.to_string())?);
    }

    Ok(CoreVocabPageDto {
        total,
        known_in_filter,
        items,
    })
}

#[tauri::command]
pub fn set_core_vocab_status(
    db: State<'_, DbState>,
    word_lower: String,
    status: String,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let clean = word_lower.trim().to_lowercase();
    conn.execute(
        "
        INSERT INTO core_vocab_progress (word_lower, status, updated_at) VALUES (?1, ?2, ?3)
        ON CONFLICT(word_lower) DO UPDATE SET status = excluded.status, updated_at = excluded.updated_at
        ",
        params![clean, status, now_iso()],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

// ---------- Personal Study Notes (我的笔记) ----------

#[derive(Serialize)]
pub struct UserNoteDto {
    pub id: i64,
    pub title: String,
    pub category: String,
    pub content_md: String,
    pub question_id: Option<String>,
    pub pinned: bool,
    pub created_at: String,
    pub updated_at: String,
}

fn fetch_note_by_id(conn: &rusqlite::Connection, id: i64) -> Result<UserNoteDto, String> {
    conn.query_row(
        "SELECT id, title, category, content_md, question_id, pinned, created_at, updated_at FROM user_notes WHERE id = ?1",
        [id],
        |r| {
            Ok(UserNoteDto {
                id: r.get(0)?,
                title: r.get(1)?,
                category: r.get(2)?,
                content_md: r.get(3)?,
                question_id: r.get(4)?,
                pinned: r.get::<_, i64>(5)? == 1,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        },
    )
    .map_err(|e| format!("读取笔记失败: {}", e))
}

#[tauri::command]
pub fn list_notes(
    db: State<'_, DbState>,
    category: Option<String>,
    query: Option<String>,
    question_id: Option<String>,
) -> Result<Vec<UserNoteDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut sql = String::from(
        "SELECT id, title, category, content_md, question_id, pinned, created_at, updated_at FROM user_notes WHERE 1=1",
    );
    if let Some(ref cat) = category {
        if !cat.is_empty() && cat != "全部" {
            sql.push_str(&format!(" AND category = '{}'", cat.replace('\'', "''")));
        }
    }
    if let Some(ref qid) = question_id {
        if !qid.is_empty() {
            sql.push_str(&format!(" AND question_id = '{}'", qid.replace('\'', "''")));
        }
    }
    if let Some(ref q) = query {
        let trimmed = q.trim().to_lowercase();
        if !trimmed.is_empty() {
            let esc = trimmed.replace('\'', "''");
            sql.push_str(&format!(
                " AND (lower(title) LIKE '%{0}%' OR lower(content_md) LIKE '%{0}%' OR lower(COALESCE(question_id, '')) LIKE '%{0}%')",
                esc
            ));
        }
    }
    sql.push_str(" ORDER BY pinned DESC, updated_at DESC, id DESC");

    let mut stmt = conn.prepare(&sql).map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            Ok(UserNoteDto {
                id: r.get(0)?,
                title: r.get(1)?,
                category: r.get(2)?,
                content_md: r.get(3)?,
                question_id: r.get(4)?,
                pinned: r.get::<_, i64>(5)? == 1,
                created_at: r.get(6)?,
                updated_at: r.get(7)?,
            })
        })
        .map_err(|e| e.to_string())?;

    let mut out = Vec::new();
    for item in rows {
        out.push(item.map_err(|e| e.to_string())?);
    }
    Ok(out)
}

#[tauri::command]
pub fn create_note(
    db: State<'_, DbState>,
    title: String,
    category: Option<String>,
    content_md: String,
    question_id: Option<String>,
) -> Result<UserNoteDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    let final_title = if title.trim().is_empty() {
        "未命名笔记".to_string()
    } else {
        title.trim().to_string()
    };
    let final_cat = category
        .as_deref()
        .map(|s| s.trim())
        .filter(|s| !s.is_empty())
        .unwrap_or("刷题笔记")
        .to_string();

    conn.execute(
        "
        INSERT INTO user_notes (title, category, content_md, question_id, pinned, created_at, updated_at)
        VALUES (?1, ?2, ?3, ?4, 0, ?5, ?5)
        ",
        params![final_title, final_cat, content_md, question_id, &now],
    )
    .map_err(|e| format!("创建笔记失败: {}", e))?;

    let id = conn.last_insert_rowid();
    fetch_note_by_id(&conn, id)
}

#[tauri::command]
pub fn update_note(
    db: State<'_, DbState>,
    id: i64,
    title: String,
    category: String,
    content_md: String,
) -> Result<UserNoteDto, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let final_title = if title.trim().is_empty() {
        "未命名笔记".to_string()
    } else {
        title.trim().to_string()
    };
    conn.execute(
        "UPDATE user_notes SET title = ?1, category = ?2, content_md = ?3, updated_at = ?4 WHERE id = ?5",
        params![final_title, category.trim(), content_md, now_iso(), id],
    )
    .map_err(|e| format!("更新笔记失败: {}", e))?;
    fetch_note_by_id(&conn, id)
}

#[tauri::command]
pub fn toggle_note_pin(db: State<'_, DbState>, id: i64, pinned: bool) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute(
        "UPDATE user_notes SET pinned = ?1 WHERE id = ?2",
        params![if pinned { 1 } else { 0 }, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_note(db: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM user_notes WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}
