mod ai;
mod commands;
mod db;
mod dict;
mod paths;
mod reminder;
mod resources;

use std::fs;
use std::sync::atomic::{AtomicBool, Ordering};
use tauri::{
    http::{header::CONTENT_TYPE, Response, StatusCode},
    menu::{Menu, MenuItem},
    tray::{MouseButton, MouseButtonState, TrayIconBuilder, TrayIconEvent},
    Emitter, Manager, WindowEvent,
};

use db::DbState;
use paths::AppPaths;
use reminder::ReminderRuntimeState;

static IS_QUITTING: AtomicBool = AtomicBool::new(false);

fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

fn force_clean_quit(app: &tauri::AppHandle) {
    IS_QUITTING.store(true, Ordering::SeqCst);
    // Flush SQLite WAL cleanly before exit
    if let Some(db) = app.try_state::<DbState>() {
        if let Ok(conn) = db.conn.lock() {
            let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
        }
    }
    // Remove tray icon so no ghost icon stays in Windows taskbar
    let _ = app.remove_tray_by_id("main-tray");
    // Close any popup windows
    if let Some(pop) = app.get_webview_window("reminder-popup") {
        let _ = pop.destroy();
    }
    if let Some(main) = app.get_webview_window("main") {
        let _ = main.destroy();
    }
    app.exit(0);
    std::process::exit(0);
}

#[tauri::command]
fn quit_app(app: tauri::AppHandle) {
    force_clean_quit(&app);
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    let app_paths = AppPaths::resolve().expect("初始化便携目录失败");
    let db_state = DbState::init(&app_paths).expect("初始化 SQLite 双库失败");
    let images_dir_for_proto = app_paths.images_dir.clone();

    tauri::Builder::default()
        .manage(app_paths)
        .manage(db_state)
        .manage(ReminderRuntimeState::default())
        .register_uri_scheme_protocol("toeicres", move |_ctx, request| {
            let path = request.uri().path().trim_start_matches('/');
            // Safely serve any image inside resources/images/ (read_page_*.png, test1_*.png, etc.)
            if let Some(fname) = path.strip_prefix("images/") {
                let lower = fname.to_ascii_lowercase();
                let mime = if lower.ends_with(".png") {
                    Some("image/png")
                } else if lower.ends_with(".jpg") || lower.ends_with(".jpeg") {
                    Some("image/jpeg")
                } else if lower.ends_with(".webp") {
                    Some("image/webp")
                } else {
                    None
                };
                let valid = mime.is_some()
                    && !fname.contains("..")
                    && !fname.contains('/')
                    && !fname.contains('\\');
                if valid {
                    let full = images_dir_for_proto.join(fname);
                    if let Ok(bytes) = fs::read(&full) {
                        return Response::builder()
                            .status(StatusCode::OK)
                            .header(CONTENT_TYPE, mime.unwrap())
                            .header("Cache-Control", "public, max-age=86400")
                            .body(bytes)
                            .unwrap();
                    }
                }
            }
            Response::builder()
                .status(StatusCode::NOT_FOUND)
                .header(CONTENT_TYPE, "text/plain")
                .body(b"Not Found".to_vec())
                .unwrap()
        })
        .setup(|app| {
            // System Tray with context menu
            let show_i = MenuItem::with_id(app, "tray_show", "打开 TOEIC Go", true, None::<&str>)?;
            let quick5_i =
                MenuItem::with_id(app, "tray_quick5", "碎片刷 5 题 (错题优先)", true, None::<&str>)?;
            let quit_i = MenuItem::with_id(app, "tray_quit", "退出程序", true, None::<&str>)?;
            let menu = Menu::with_items(app, &[&show_i, &quick5_i, &quit_i])?;

            let mut builder = TrayIconBuilder::with_id("main-tray")
                .tooltip("TOEIC Go · 托业备考")
                .menu(&menu)
                .show_menu_on_left_click(false)
                .on_menu_event(|app, event| match event.id.as_ref() {
                    "tray_show" => show_main_window(app),
                    "tray_quick5" => {
                        let db = app.state::<DbState>();
                        let sid_res = {
                            let Ok(conn) = db.conn.lock() else { return };
                            commands::create_reminder_session(&conn, 5, Some(5), true, None)
                        };
                        show_main_window(app);
                        if let Ok(sid) = sid_res {
                            let _ = app.emit("reminder:open-session", sid);
                        }
                    }
                    "tray_quit" => {
                        force_clean_quit(app);
                    }
                    _ => {}
                })
                .on_tray_icon_event(|tray, event| {
                    if let TrayIconEvent::Click {
                        button: MouseButton::Left,
                        button_state: MouseButtonState::Up,
                        ..
                    } = event
                    {
                        show_main_window(tray.app_handle());
                    }
                });

            if let Some(icon) = app.default_window_icon() {
                builder = builder.icon(icon.clone());
            }
            let _tray = builder.build(app)?;

            // Spawn Rust-side reminder scheduler
            reminder::spawn_scheduler(app.handle().clone());
            Ok(())
        })
        .on_window_event(|window, event| {
            if window.label() == "main" {
                if let WindowEvent::CloseRequested { api, .. } = event {
                    // Never block close when user explicitly requested quit
                    if IS_QUITTING.load(Ordering::SeqCst) {
                        return;
                    }
                    let close_to_tray = {
                        let db = window.app_handle().state::<DbState>();
                        db.conn
                            .lock()
                            .ok()
                            .and_then(|conn| {
                                conn.query_row(
                                    "SELECT value FROM settings WHERE key = 'close_to_tray'",
                                    [],
                                    |r| r.get::<_, String>(0),
                                )
                                .ok()
                            })
                            .map(|v| v == "1")
                            .unwrap_or(true)
                    };
                    if close_to_tray {
                        api.prevent_close();
                        let _ = window.hide();
                        reminder::on_enter_tray(window.app_handle());
                    } else {
                        force_clean_quit(window.app_handle());
                    }
                }
            }
        })
        .invoke_handler(tauri::generate_handler![
            quit_app,
            resources::get_resource_status,
            resources::pick_resources_zip,
            resources::import_resources_zip,
            commands::get_app_overview,
            commands::list_tests_progress,
            commands::list_categories,
            commands::start_set_session,
            commands::start_drill_session,
            commands::start_wrong_book_session,
            commands::get_session_detail,
            commands::submit_answer,
            commands::toggle_guess_flag,
            commands::list_wrong_book,
            commands::toggle_wrong_mastered,
            commands::list_guides,
            commands::read_guide,
            commands::get_settings,
            commands::set_setting,
            commands::lookup_word,
            commands::add_vocab_word,
            commands::list_vocab_book,
            commands::update_vocab_word,
            commands::review_vocab_word,
            commands::toggle_vocab_mastered,
            commands::delete_vocab_word,
            commands::list_mock_sessions,
            commands::start_mock_session,
            commands::save_mock_answer,
            commands::pause_mock_session,
            commands::submit_mock_session,
            commands::get_mock_report,
            commands::start_session_wrong_review,
            commands::get_dashboard_stats,
            commands::get_core_vocab_summary,
            commands::list_core_vocab,
            commands::set_core_vocab_status,
            commands::list_notes,
            commands::create_note,
            commands::update_note,
            commands::toggle_note_pin,
            commands::delete_note,
            ai::list_ai_notes,
            ai::clear_ai_notes,
            ai::test_ai_connection,
            ai::ai_explain_stream,
            ai::ai_teach_word_stream,
            reminder::set_active_session_busy,
            reminder::list_reminders,
            reminder::create_reminder,
            reminder::toggle_reminder,
            reminder::delete_reminder,
            reminder::get_active_reminder_popup,
            reminder::test_reminder_popup,
            reminder::handle_reminder_action,
        ])
        .run(tauri::generate_context!())
        .expect("运行 TOEIC Go 失败");
}
