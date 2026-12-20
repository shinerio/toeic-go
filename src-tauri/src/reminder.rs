#[cfg(not(target_os = "ios"))]
use chrono::Duration as ChronoDuration;
use chrono::{Local, NaiveDateTime};
use rusqlite::params;
use serde::{Deserialize, Serialize};
use std::sync::Mutex;
#[cfg(not(target_os = "ios"))]
use std::time::Duration;
#[cfg(not(target_os = "ios"))]
use tauri::{
    AppHandle, Emitter, Manager, PhysicalPosition, State, WebviewUrl, WebviewWindowBuilder,
};
#[cfg(target_os = "ios")]
use tauri::{AppHandle, State};

#[cfg(not(target_os = "ios"))]
use crate::commands;
use crate::db::DbState;

fn today_str() -> String {
    Local::now().format("%Y-%m-%d").to_string()
}

fn now_iso() -> String {
    Local::now().format("%Y-%m-%dT%H:%M:%S").to_string()
}

#[allow(dead_code)]
fn now_hhmm() -> String {
    Local::now().format("%H:%M").to_string()
}

#[allow(dead_code)]
fn parse_iso(s: &str) -> Option<NaiveDateTime> {
    NaiveDateTime::parse_from_str(s, "%Y-%m-%dT%H:%M:%S").ok()
}

fn sanitize_parts(parts: &[i64]) -> Vec<i64> {
    let mut clean: Vec<i64> = parts.iter().copied().filter(|p| (1..=7).contains(p)).collect();
    clean.sort_unstable();
    clean.dedup();
    if clean.is_empty() {
        clean.push(5);
    }
    clean
}

fn parse_target_parts(parts_json: &str, legacy_part: Option<i64>) -> Vec<i64> {
    if !parts_json.trim().is_empty() {
        if let Ok(parsed) = serde_json::from_str::<Vec<i64>>(parts_json) {
            let valid: Vec<i64> = parsed
                .into_iter()
                .filter(|p| (1..=7).contains(p))
                .collect();
            if !valid.is_empty() {
                return sanitize_parts(&valid);
            }
        }
    }
    match legacy_part {
        Some(p) if (1..=7).contains(&p) => vec![p],
        _ => vec![5],
    }
}

#[derive(Serialize, Deserialize, Clone)]
pub struct ReminderRuleDto {
    pub id: i64,
    pub r#type: String, // "interval" | "daily"
    pub interval_minutes: Option<i64>,
    pub time_hhmm: Option<String>,
    pub question_count: i64,
    pub target_part: Option<i64>,
    pub target_parts: Vec<i64>,
    pub prefer_wrong: bool,
    pub enabled: bool,
    pub last_fired_at: Option<String>,
    pub snooze_until: Option<String>,
}

#[derive(Serialize, Clone)]
pub struct ActivePopupPayload {
    pub reminder_id: i64,
    pub question_count: i64,
    pub target_part: Option<i64>,
    pub target_parts: Vec<i64>,
    pub prefer_wrong: bool,
    pub today_done: i64,
    pub daily_goal: i64,
    pub wrong_ready_count: i64,
}

pub struct ReminderRuntimeState {
    pub pending_popup: Mutex<Option<ActivePopupPayload>>,
    pub busy_in_session: Mutex<bool>,
}

impl Default for ReminderRuntimeState {
    fn default() -> Self {
        Self {
            pending_popup: Mutex::new(None),
            busy_in_session: Mutex::new(false),
        }
    }
}

#[tauri::command]
pub fn set_active_session_busy(
    rt: State<'_, ReminderRuntimeState>,
    busy: bool,
) -> Result<(), String> {
    if let Ok(mut guard) = rt.busy_in_session.lock() {
        *guard = busy;
    }
    Ok(())
}

#[tauri::command]
pub fn list_reminders(db: State<'_, DbState>) -> Result<Vec<ReminderRuleDto>, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let mut stmt = conn
        .prepare(
            "SELECT id, type, interval_minutes, time_hhmm, question_count, target_part, target_parts_json, prefer_wrong, enabled, last_fired_at, snooze_until FROM reminders ORDER BY id ASC",
        )
        .map_err(|e| e.to_string())?;
    let rows = stmt
        .query_map([], |r| {
            let legacy_part: Option<i64> = r.get(5)?;
            let parts_json: String = r.get::<_, Option<String>>(6)?.unwrap_or_default();
            let target_parts = parse_target_parts(&parts_json, legacy_part);
            Ok(ReminderRuleDto {
                id: r.get(0)?,
                r#type: r.get(1)?,
                interval_minutes: r.get(2)?,
                time_hhmm: r.get(3)?,
                question_count: r.get(4)?,
                target_part: target_parts.first().copied(),
                target_parts,
                prefer_wrong: r.get::<_, i64>(7)? == 1,
                enabled: r.get::<_, i64>(8)? == 1,
                last_fired_at: r.get(9)?,
                snooze_until: r.get(10)?,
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
pub fn create_reminder(
    db: State<'_, DbState>,
    rule_type: String,
    interval_minutes: Option<i64>,
    time_hhmm: Option<String>,
    question_count: i64,
    target_part: Option<i64>,
    target_parts: Option<Vec<i64>>,
    prefer_wrong: bool,
) -> Result<i64, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    let count = question_count.clamp(1, 30);
    let parts = match target_parts {
        Some(tp) if !tp.is_empty() => sanitize_parts(&tp),
        _ => sanitize_parts(&target_part.map(|p| vec![p]).unwrap_or_else(|| vec![5])),
    };
    let primary_part = parts.first().copied();
    let parts_json = serde_json::to_string(&parts).map_err(|e| e.to_string())?;
    // For interval rules, set last_fired_at = now so it waits the first full interval instead of firing immediately
    let init_last = if rule_type == "interval" {
        Some(now.clone())
    } else {
        None
    };
    conn.execute(
        "
        INSERT INTO reminders (type, interval_minutes, time_hhmm, question_count, target_part, target_parts_json, prefer_wrong, enabled, last_fired_at, created_at)
        VALUES (?1, ?2, ?3, ?4, ?5, ?6, ?7, 1, ?8, ?9)
        ",
        params![
            rule_type,
            interval_minutes.map(|m| m.clamp(1, 720)),
            time_hhmm,
            count,
            primary_part,
            parts_json,
            if prefer_wrong { 1 } else { 0 },
            init_last,
            now
        ],
    )
    .map_err(|e| e.to_string())?;
    Ok(conn.last_insert_rowid())
}

#[tauri::command]
pub fn toggle_reminder(
    db: State<'_, DbState>,
    id: i64,
    enabled: bool,
) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let now = now_iso();
    conn.execute(
        "UPDATE reminders SET enabled = ?1, snooze_until = NULL, last_fired_at = CASE WHEN ?1 = 1 AND type = 'interval' THEN ?2 ELSE last_fired_at END WHERE id = ?3",
        params![if enabled { 1 } else { 0 }, now, id],
    )
    .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn delete_reminder(db: State<'_, DbState>, id: i64) -> Result<(), String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    conn.execute("DELETE FROM reminders WHERE id = ?1", [id])
        .map_err(|e| e.to_string())?;
    Ok(())
}

#[tauri::command]
pub fn get_active_reminder_popup(
    rt: State<'_, ReminderRuntimeState>,
) -> Result<Option<ActivePopupPayload>, String> {
    let guard = rt.pending_popup.lock().map_err(|e| e.to_string())?;
    Ok(guard.clone())
}

#[tauri::command]
pub async fn test_reminder_popup(
    app: AppHandle,
    db: State<'_, DbState>,
    rt: State<'_, ReminderRuntimeState>,
) -> Result<(), String> {
    let payload = {
        let conn = db.conn.lock().map_err(|e| e.to_string())?;
        // Preview the first enabled rule if one exists so users can test their multi-part rule directly
        let preview = conn
            .query_row(
                "SELECT question_count, target_part, target_parts_json, prefer_wrong FROM reminders WHERE enabled = 1 ORDER BY id ASC LIMIT 1",
                [],
                |r| {
                    let q_cnt: i64 = r.get(0)?;
                    let legacy: Option<i64> = r.get(1)?;
                    let parts_json: String = r.get::<_, Option<String>>(2)?.unwrap_or_default();
                    let pref: bool = r.get::<_, i64>(3)? == 1;
                    Ok((q_cnt, parse_target_parts(&parts_json, legacy), pref))
                },
            )
            .ok();
        let (q_cnt, parts, pref) = preview.unwrap_or((5, vec![5], true));
        build_popup_payload(&conn, 0, q_cnt, parts, pref)
    };
    show_popup_window(&app, &rt, payload)
}

#[tauri::command]
pub async fn handle_reminder_action(
    app: AppHandle,
    db: State<'_, DbState>,
    rt: State<'_, ReminderRuntimeState>,
    action: String, // "start" | "snooze" | "skip"
) -> Result<(), String> {
    #[cfg(target_os = "ios")]
    {
        let _ = (app, db, rt, action);
        return Ok(());
    }

    #[cfg(not(target_os = "ios"))]
    {
        let payload = {
            let mut guard = rt.pending_popup.lock().map_err(|e| e.to_string())?;
            guard.take()
        };

        // Close popup window first
        if let Some(win) = app.get_webview_window("reminder-popup") {
            let _ = win.close();
        }

        let Some(p) = payload else {
            return Ok(());
        };

        let now = now_iso();
        match action.as_str() {
            "snooze" => {
                if p.reminder_id > 0 {
                    let conn = db.conn.lock().map_err(|e| e.to_string())?;
                    let snooze_ts = (Local::now().naive_local() + ChronoDuration::minutes(10))
                        .format("%Y-%m-%dT%H:%M:%S")
                        .to_string();
                    let _ = conn.execute(
                        "UPDATE reminders SET snooze_until = ?1 WHERE id = ?2",
                        params![snooze_ts, p.reminder_id],
                    );
                    let _ = conn.execute(
                        "INSERT INTO reminder_log (reminder_id, fired_at, action) VALUES (?1, ?2, 'snoozed')",
                        params![p.reminder_id, &now],
                    );
                }
            }
            "start" => {
                let sid = {
                    let conn = db.conn.lock().map_err(|e| e.to_string())?;
                    if p.reminder_id > 0 {
                        let _ = conn.execute(
                            "UPDATE reminders SET snooze_until = NULL WHERE id = ?1",
                            [p.reminder_id],
                        );
                        let _ = conn.execute(
                            "INSERT INTO reminder_log (reminder_id, fired_at, action) VALUES (?1, ?2, 'started')",
                            params![p.reminder_id, &now],
                        );
                    }
                    commands::create_reminder_session(
                        &conn,
                        p.question_count as usize,
                        &p.target_parts,
                        p.prefer_wrong,
                        if p.reminder_id > 0 { Some(p.reminder_id) } else { None },
                    )?
                };
                if let Some(main_win) = app.get_webview_window("main") {
                    let _ = main_win.unminimize();
                    let _ = main_win.show();
                    let _ = main_win.set_focus();
                }
                let _ = app.emit("reminder:open-session", sid);
            }
            _ => {
                if p.reminder_id > 0 {
                    let conn = db.conn.lock().map_err(|e| e.to_string())?;
                    let _ = conn.execute(
                        "UPDATE reminders SET snooze_until = NULL WHERE id = ?1",
                        [p.reminder_id],
                    );
                    let _ = conn.execute(
                        "INSERT INTO reminder_log (reminder_id, fired_at, action) VALUES (?1, ?2, 'skipped')",
                        params![p.reminder_id, &now],
                    );
                }
            }
        }
        Ok(())
    }
}

fn build_popup_payload(
    conn: &rusqlite::Connection,
    reminder_id: i64,
    question_count: i64,
    target_parts: Vec<i64>,
    prefer_wrong: bool,
) -> ActivePopupPayload {
    let parts = sanitize_parts(&target_parts);
    let today = today_str();
    let daily_goal: i64 = conn
        .query_row(
            "SELECT value FROM settings WHERE key = 'daily_goal'",
            [],
            |r| r.get::<_, String>(0),
        )
        .ok()
        .and_then(|s| s.parse().ok())
        .unwrap_or(20);
    let today_done: i64 = conn
        .query_row(
            "SELECT questions_done FROM daily_stats WHERE date = ?1",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);
    let wrong_ready_count: i64 = conn
        .query_row(
            "SELECT COUNT(*) FROM wrong_book WHERE mastered = 0 AND (last_correct_at IS NULL OR substr(last_correct_at, 1, 10) < ?1)",
            [&today],
            |r| r.get(0),
        )
        .unwrap_or(0);

    ActivePopupPayload {
        reminder_id,
        question_count,
        target_part: parts.first().copied(),
        target_parts: parts,
        prefer_wrong,
        today_done,
        daily_goal,
        wrong_ready_count,
    }
}

#[cfg(target_os = "ios")]
pub fn show_popup_window(
    _app: &AppHandle,
    _rt: &ReminderRuntimeState,
    _payload: ActivePopupPayload,
) -> Result<(), String> {
    Err("iOS 端不支持桌面悬浮提醒小窗".to_string())
}

#[cfg(not(target_os = "ios"))]
pub fn show_popup_window(
    app: &AppHandle,
    rt: &ReminderRuntimeState,
    payload: ActivePopupPayload,
) -> Result<(), String> {
    if let Ok(mut guard) = rt.pending_popup.lock() {
        *guard = Some(payload.clone());
    }

    // If already open, refresh its data & show
    if let Some(existing) = app.get_webview_window("reminder-popup") {
        let _ = existing.show();
        let _ = app.emit("reminder:popup-refresh", payload);
        return Ok(());
    }

    let width = 360.0_f64;
    let height = 160.0_f64;

    let win = WebviewWindowBuilder::new(
        app,
        "reminder-popup",
        WebviewUrl::App("index.html".into()),
    )
    .initialization_script("window.__TOEIC_POPUP__ = true;")
    .title("TOEIC Go 提醒")
    .inner_size(width, height)
    .resizable(false)
    .decorations(false)
    .always_on_top(true)
    .skip_taskbar(true)
    .focused(false)
    .visible(false)
    .build()
    .map_err(|e| format!("创建提醒小窗失败: {}", e))?;

    // Position at bottom-right of primary monitor work area (automatically clears Windows taskbar & macOS Dock/menu bar)
    if let Ok(Some(monitor)) = win.primary_monitor() {
        let scale = monitor.scale_factor();
        let work = monitor.work_area();
        let pw = (width * scale) as i32;
        let ph = (height * scale) as i32;
        let margin_x = (20.0 * scale) as i32;
        let margin_y = (20.0 * scale) as i32;
        let x = work.position.x + (work.size.width as i32) - pw - margin_x;
        let y = work.position.y + (work.size.height as i32) - ph - margin_y;
        let _ = win.set_position(PhysicalPosition::new(x, y));
    }

    let _ = win.show();
    Ok(())
}

/// Spawn 10-second background scheduler in Rust (Single Owner, queries SQLite directly).
#[cfg(target_os = "ios")]
pub fn spawn_scheduler(_app: AppHandle) {}

/// Spawn 10-second background scheduler in Rust (Single Owner, queries SQLite directly).
#[cfg(not(target_os = "ios"))]
pub fn spawn_scheduler(app: AppHandle) {
    tauri::async_runtime::spawn(async move {
        let mut ticker = tokio::time::interval(Duration::from_secs(10));
        // Skip immediate startup tick
        ticker.tick().await;
        loop {
            ticker.tick().await;
            check_and_fire(&app);
        }
    });
}

/// Called when the main window hides into system tray.
/// Resets interval rules' countdown from now so reminders fire cleanly after the configured interval in tray.
#[cfg(target_os = "ios")]
#[allow(dead_code)]
pub fn on_enter_tray(_app: &AppHandle) {}

#[cfg(not(target_os = "ios"))]
pub fn on_enter_tray(app: &AppHandle) {
    let Some(db) = app.try_state::<DbState>() else {
        return;
    };
    let Ok(conn) = db.conn.lock() else { return };
    let now = now_iso();
    let _ = conn.execute(
        "UPDATE reminders SET last_fired_at = ?1, snooze_until = NULL WHERE enabled = 1 AND type = 'interval'",
        params![now],
    );
}

#[cfg(not(target_os = "ios"))]
fn check_and_fire(app: &AppHandle) {
    let db = app.state::<DbState>();
    let rt = app.state::<ReminderRuntimeState>();

    // Wait until static question bank is imported/attached
    if !db.is_bank_ready() {
        return;
    }

    // Only fire background reminders when the main window is not being actively used:
    // hidden in system tray, OR minimized to the taskbar (still visible to Windows,
    // but the user is not interacting with the app).
    // Whenever the main window is visible on screen (browsing, practicing, mock exam, etc.), stay quiet.
    let can_fire = app
        .get_webview_window("main")
        .map(|w| {
            let hidden_in_tray = !w.is_visible().unwrap_or(true);
            let minimized_to_taskbar = w.is_minimized().unwrap_or(false);
            hidden_in_tray || minimized_to_taskbar
        })
        .unwrap_or(false);
    if !can_fire {
        return;
    }

    // Already showing a popup? Skip.
    if app.get_webview_window("reminder-popup").is_some() {
        return;
    }

    let fired_payload: Option<ActivePopupPayload> = {
        let Ok(conn) = db.conn.lock() else { return };
        let today = today_str();
        let now_dt = Local::now().naive_local();
        let now_str = now_iso();
        let cur_hhmm = now_hhmm();

        // Check daily goal mute (controlled by `mute_after_goal`, default enabled)
        let mute_after_goal: bool = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'mute_after_goal'",
                [],
                |r| r.get::<_, String>(0),
            )
            .map(|v| v != "0")
            .unwrap_or(true);
        let daily_goal: i64 = conn
            .query_row(
                "SELECT value FROM settings WHERE key = 'daily_goal'",
                [],
                |r| r.get::<_, String>(0),
            )
            .ok()
            .and_then(|s| s.parse().ok())
            .unwrap_or(20);
        let today_done: i64 = conn
            .query_row(
                "SELECT questions_done FROM daily_stats WHERE date = ?1",
                [&today],
                |r| r.get(0),
            )
            .unwrap_or(0);
        if mute_after_goal && today_done >= daily_goal {
            return;
        }

        // Load enabled rules
        let mut stmt = match conn.prepare(
            "SELECT id, type, interval_minutes, time_hhmm, question_count, target_part, target_parts_json, prefer_wrong, last_fired_at, snooze_until FROM reminders WHERE enabled = 1 ORDER BY id ASC",
        ) {
            Ok(s) => s,
            Err(_) => return,
        };

        let rules: Vec<(i64, String, Option<i64>, Option<String>, i64, Vec<i64>, bool, Option<String>, Option<String>)> = stmt
            .query_map([], |r| {
                let legacy_part: Option<i64> = r.get(5)?;
                let parts_json: String = r.get::<_, Option<String>>(6)?.unwrap_or_default();
                let target_parts = parse_target_parts(&parts_json, legacy_part);
                Ok((
                    r.get(0)?,
                    r.get(1)?,
                    r.get(2)?,
                    r.get(3)?,
                    r.get(4)?,
                    target_parts,
                    r.get::<_, i64>(7)? == 1,
                    r.get(8)?,
                    r.get(9)?,
                ))
            })
            .ok()
            .into_iter()
            .flatten()
            .filter_map(|r| r.ok())
            .collect();

        let mut matched: Vec<(i64, i64, Vec<i64>, bool)> = Vec::new();
        for (id, rtype, interval_m, time_hhmm, q_count, target_parts, prefer_wrong, last_fired, snooze_until) in rules {
            // Check snooze first
            if let Some(ref snooze_s) = snooze_until {
                if let Some(snooze_dt) = parse_iso(snooze_s) {
                    if now_dt >= snooze_dt {
                        matched.push((id, q_count, target_parts, prefer_wrong));
                    }
                    continue;
                }
            }

            let due = if rtype == "interval" {
                let mins = interval_m.unwrap_or(60).max(1);
                match last_fired.as_deref().and_then(parse_iso) {
                    Some(prev) => (now_dt - prev).num_seconds() >= mins * 60,
                    None => true,
                }
            } else {
                // daily mode: HH:MM matches AND not fired today
                let target = time_hhmm.as_deref().unwrap_or("");
                let fired_today = last_fired
                    .as_deref()
                    .map(|s| s.starts_with(&today))
                    .unwrap_or(false);
                !target.is_empty() && target == cur_hhmm && !fired_today
            };

            if due {
                matched.push((id, q_count, target_parts, prefer_wrong));
            }
        }

        if matched.is_empty() {
            return;
        }

        // Mark all due rules as fired (merges simultaneous reminders into 1 popup)
        for (id, _, _, _) in &matched {
            let _ = conn.execute(
                "UPDATE reminders SET last_fired_at = ?1, snooze_until = NULL WHERE id = ?2",
                params![&now_str, id],
            );
        }

        let (id, q_count, target_parts, prefer_wrong) = matched.remove(0);
        Some(build_popup_payload(
            &conn,
            id,
            q_count,
            target_parts,
            prefer_wrong,
        ))
    };

    if let Some(payload) = fired_payload {
        let _ = show_popup_window(app, &rt, payload);
    }
}
