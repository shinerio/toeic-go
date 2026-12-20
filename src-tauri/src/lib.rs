mod ai;
#[cfg(any(target_os = "macos", target_os = "ios", test))]
mod audio_remux;
mod backup;
mod commands;
mod db;
mod dict;
mod paths;
mod proxy;
mod reminder;
mod resources;

use std::fs;
#[cfg(not(target_os = "ios"))]
use std::sync::atomic::{AtomicBool, Ordering};
#[cfg(any(target_os = "macos", target_os = "ios"))]
use std::sync::{Arc, Mutex};
use tauri::{
    http::{header::CONTENT_TYPE, Response, StatusCode},
    Manager,
};
#[cfg(not(target_os = "ios"))]
use tauri::{
    menu::{Menu, MenuItem},
    tray::TrayIconBuilder,
    Emitter, WindowEvent,
};
#[cfg(not(any(target_os = "macos", target_os = "ios")))]
use tauri::tray::{MouseButton, MouseButtonState, TrayIconEvent};
#[cfg(target_os = "macos")]
use tauri::menu::{PredefinedMenuItem, Submenu};

use db::DbState;
use paths::AppPaths;
use reminder::ReminderRuntimeState;

#[cfg(not(target_os = "ios"))]
static IS_QUITTING: AtomicBool = AtomicBool::new(false);

#[cfg(not(target_os = "ios"))]
fn show_main_window(app: &tauri::AppHandle) {
    if let Some(win) = app.get_webview_window("main") {
        let _ = win.unminimize();
        let _ = win.show();
        let _ = win.set_focus();
    }
}

#[cfg(not(target_os = "ios"))]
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
    #[cfg(not(target_os = "ios"))]
    force_clean_quit(&app);
    #[cfg(target_os = "ios")]
    {
        if let Some(db) = app.try_state::<DbState>() {
            if let Ok(conn) = db.conn.lock() {
                let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
            }
        }
    }
}

#[cfg(target_os = "windows")]
const AUTOSTART_REG_KEY: &str = r"HKCU\Software\Microsoft\Windows\CurrentVersion\Run";
#[cfg(target_os = "windows")]
const AUTOSTART_REG_NAME: &str = "TOEICGo";

#[cfg(target_os = "macos")]
const MACOS_LAUNCH_AGENT_LABEL: &str = "local.toeic.go";

#[cfg(target_os = "macos")]
fn macos_launch_agent_plist_path() -> Result<std::path::PathBuf, String> {
    let home = std::env::var("HOME").map_err(|_| "无法解析当前用户 HOME 目录".to_string())?;
    Ok(std::path::PathBuf::from(home)
        .join("Library")
        .join("LaunchAgents")
        .join(format!("{}.plist", MACOS_LAUNCH_AGENT_LABEL)))
}

#[cfg(target_os = "macos")]
fn xml_escape(input: &str) -> String {
    input
        .replace('&', "&amp;")
        .replace('<', "&lt;")
        .replace('>', "&gt;")
        .replace('"', "&quot;")
        .replace('\'', "&apos;")
}

fn percent_decode_utf8(input: &str) -> String {
    let bytes = input.as_bytes();
    let mut out = Vec::with_capacity(bytes.len());
    let mut i = 0;
    while i < bytes.len() {
        if bytes[i] == b'%' && i + 2 < bytes.len() {
            let hi = (bytes[i + 1] as char).to_digit(16);
            let lo = (bytes[i + 2] as char).to_digit(16);
            if let (Some(h), Some(l)) = (hi, lo) {
                out.push(((h << 4) | l) as u8);
                i += 3;
                continue;
            }
        }
        out.push(bytes[i]);
        i += 1;
    }
    String::from_utf8(out).unwrap_or_else(|_| input.to_string())
}

#[tauri::command]
fn get_autostart_enabled() -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        let output = std::process::Command::new("reg")
            .args(["query", AUTOSTART_REG_KEY, "/v", AUTOSTART_REG_NAME])
            .creation_flags(CREATE_NO_WINDOW)
            .output()
            .map_err(|e| format!("查询开机自启状态失败: {}", e))?;
        Ok(output.status.success())
    }
    #[cfg(target_os = "macos")]
    {
        let plist = macos_launch_agent_plist_path()?;
        Ok(plist.is_file())
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        Ok(false)
    }
}

#[tauri::command]
fn set_autostart_enabled(enabled: bool) -> Result<bool, String> {
    #[cfg(target_os = "windows")]
    {
        use std::os::windows::process::CommandExt;
        const CREATE_NO_WINDOW: u32 = 0x08000000;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("获取当前程序路径失败: {}", e))?;
            let exe_str = exe
                .to_str()
                .ok_or_else(|| "程序路径包含非法 UTF-8 字符".to_string())?;
            let cmd_val = format!("\"{}\" --autostart", exe_str);
            let output = std::process::Command::new("reg")
                .args([
                    "add",
                    AUTOSTART_REG_KEY,
                    "/v",
                    AUTOSTART_REG_NAME,
                    "/t",
                    "REG_SZ",
                    "/d",
                    &cmd_val,
                    "/f",
                ])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("写入开机自启注册表失败: {}", e))?;
            if !output.status.success() {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("开启开机自启失败: {}", stderr.trim()));
            }
            Ok(true)
        } else {
            let output = std::process::Command::new("reg")
                .args(["delete", AUTOSTART_REG_KEY, "/v", AUTOSTART_REG_NAME, "/f"])
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("移除开机自启注册表失败: {}", e))?;
            if !output.status.success() && get_autostart_enabled().unwrap_or(false) {
                let stderr = String::from_utf8_lossy(&output.stderr);
                return Err(format!("关闭开机自启失败: {}", stderr.trim()));
            }
            Ok(false)
        }
    }
    #[cfg(target_os = "macos")]
    {
        let plist_path = macos_launch_agent_plist_path()?;
        if enabled {
            let exe = std::env::current_exe()
                .map_err(|e| format!("获取当前程序路径失败: {}", e))?;
            let exe_str = exe
                .to_str()
                .ok_or_else(|| "程序路径包含非法 UTF-8 字符".to_string())?;
            if let Some(parent) = plist_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("创建 LaunchAgents 目录失败: {}", e))?;
            }
            let plist_content = format!(
                r#"<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0">
<dict>
    <key>Label</key>
    <string>{label}</string>
    <key>ProgramArguments</key>
    <array>
        <string>{exe}</string>
        <string>--autostart</string>
    </array>
    <key>RunAtLoad</key>
    <true/>
    <key>KeepAlive</key>
    <false/>
</dict>
</plist>
"#,
                label = MACOS_LAUNCH_AGENT_LABEL,
                exe = xml_escape(exe_str),
            );
            fs::write(&plist_path, plist_content)
                .map_err(|e| format!("写入 macOS LaunchAgent 失败: {}", e))?;
            Ok(true)
        } else {
            match fs::remove_file(&plist_path) {
                Ok(()) => Ok(false),
                Err(e) if e.kind() == std::io::ErrorKind::NotFound => Ok(false),
                Err(e) => Err(format!("移除 macOS LaunchAgent 失败: {}", e)),
            }
        }
    }
    #[cfg(not(any(target_os = "windows", target_os = "macos")))]
    {
        let _ = enabled;
        Err("当前系统暂不支持开机自启".to_string())
    }
}

#[cfg(any(target_os = "macos", target_os = "ios"))]
fn load_audio_for_apple(
    audio_dir: &std::path::Path,
    fname: &str,
    cache: &Mutex<Option<(std::path::PathBuf, u64, Vec<u8>)>>,
) -> Option<(Vec<u8>, &'static str)> {
    let lower = fname.to_ascii_lowercase();
    let remux_ogg = |src_path: std::path::PathBuf| -> Option<(Vec<u8>, &'static str)> {
        let meta_len = fs::metadata(&src_path).ok()?.len();
        if let Ok(guard) = cache.lock() {
            if let Some((ref cached_path, cached_len, ref cached_bytes)) = *guard {
                if *cached_path == src_path && cached_len == meta_len {
                    return Some((cached_bytes.clone(), "audio/x-caf"));
                }
            }
        }
        let raw = fs::read(&src_path).ok()?;
        let caf = audio_remux::ogg_opus_to_caf(&raw).ok()?;
        if let Ok(mut guard) = cache.lock() {
            *guard = Some((src_path, meta_len, caf.clone()));
        }
        Some((caf, "audio/x-caf"))
    };

    if lower.ends_with(".caf") {
        let direct = audio_dir.join(fname);
        if let Ok(bytes) = fs::read(&direct) {
            return Some((bytes, "audio/x-caf"));
        }
        if let Some(stem) = std::path::Path::new(fname).file_stem().and_then(|s| s.to_str()) {
            let ogg_path = audio_dir.join(format!("{}.ogg", stem));
            if ogg_path.is_file() {
                return remux_ogg(ogg_path);
            }
            let opus_path = audio_dir.join(format!("{}.opus", stem));
            if opus_path.is_file() {
                return remux_ogg(opus_path);
            }
        }
        return None;
    }

    if lower.ends_with(".ogg") || lower.ends_with(".opus") {
        let src_path = audio_dir.join(fname);
        if src_path.is_file() {
            return remux_ogg(src_path);
        }
        return None;
    }

    let mime = if lower.ends_with(".mp3") {
        "audio/mpeg"
    } else if lower.ends_with(".m4a") {
        "audio/mp4"
    } else if lower.ends_with(".wav") {
        "audio/wav"
    } else {
        return None;
    };
    let bytes = fs::read(audio_dir.join(fname)).ok()?;
    Some((bytes, mime))
}

#[cfg_attr(mobile, tauri::mobile_entry_point)]
pub fn run() {
    #[cfg(any(target_os = "macos", target_os = "ios"))]
    let caf_cache = Arc::new(Mutex::new(None::<(std::path::PathBuf, u64, Vec<u8>)>));

    let builder = tauri::Builder::default()
        .manage(ReminderRuntimeState::default())
        .register_uri_scheme_protocol("toeicres", move |ctx, request| {
            let Some(paths_for_proto) = ctx.app_handle().try_state::<AppPaths>() else {
                return Response::builder()
                    .status(StatusCode::SERVICE_UNAVAILABLE)
                    .header(CONTENT_TYPE, "text/plain")
                    .body(b"Initializing".to_vec())
                    .unwrap();
            };
            let path = request.uri().path().trim_start_matches('/');
            // 1. Safely serve images inside active resources/images/ with transparent .png/.jpg -> .webp fallback
            if let Some(raw_fname) = path.strip_prefix("images/") {
                let fname = percent_decode_utf8(raw_fname);
                let valid_name = !fname.is_empty()
                    && !fname.contains("..")
                    && !fname.contains('/')
                    && !fname.contains('\\');
                if valid_name {
                    let images_dir = paths_for_proto.active_images_dir();
                    let lower = fname.to_ascii_lowercase();
                    let mime_for = |name: &str| -> Option<&'static str> {
                        if name.ends_with(".webp") {
                            Some("image/webp")
                        } else if name.ends_with(".png") {
                            Some("image/png")
                        } else if name.ends_with(".jpg") || name.ends_with(".jpeg") {
                            Some("image/jpeg")
                        } else {
                            None
                        }
                    };
                    if let Some(primary_mime) = mime_for(&lower) {
                        let full = images_dir.join(&fname);
                        if let Ok(bytes) = fs::read(&full) {
                            return Response::builder()
                                .status(StatusCode::OK)
                                .header(CONTENT_TYPE, primary_mime)
                                .header("Access-Control-Allow-Origin", "*")
                                .header("Cache-Control", "public, max-age=86400")
                                .body(bytes)
                                .unwrap();
                        }
                        // Fallback: slimmed resource packs store book scans & photos as .webp
                        if !lower.ends_with(".webp") {
                            if let Some(stem) = std::path::Path::new(&fname).file_stem().and_then(|s| s.to_str()) {
                                let webp_full = images_dir.join(format!("{}.webp", stem));
                                if let Ok(bytes) = fs::read(&webp_full) {
                                    return Response::builder()
                                        .status(StatusCode::OK)
                                        .header(CONTENT_TYPE, "image/webp")
                                        .header("Access-Control-Allow-Origin", "*")
                                        .header("Cache-Control", "public, max-age=86400")
                                        .body(bytes)
                                        .unwrap();
                                }
                            }
                        }
                    }
                }
            }

            // 2. Safely serve listening audio inside active resources/audio/ with full HTTP 206 Range support
            if let Some(raw_fname) = path.strip_prefix("audio/") {
                let fname = percent_decode_utf8(raw_fname);
                let valid_name = !fname.is_empty()
                    && !fname.contains("..")
                    && !fname.contains('/')
                    && !fname.contains('\\');
                if valid_name {
                    let audio_dir = paths_for_proto.active_audio_dir();
                    #[cfg(any(target_os = "macos", target_os = "ios"))]
                    let loaded = load_audio_for_apple(&audio_dir, &fname, &caf_cache);
                    #[cfg(not(any(target_os = "macos", target_os = "ios")))]
                    let loaded: Option<(Vec<u8>, &'static str)> = {
                        let lower = fname.to_ascii_lowercase();
                        let mime = if lower.ends_with(".ogg") || lower.ends_with(".opus") {
                            Some("audio/ogg")
                        } else if lower.ends_with(".mp3") {
                            Some("audio/mpeg")
                        } else if lower.ends_with(".m4a") {
                            Some("audio/mp4")
                        } else if lower.ends_with(".wav") {
                            Some("audio/wav")
                        } else if lower.ends_with(".caf") {
                            Some("audio/x-caf")
                        } else {
                            None
                        };
                        mime.and_then(|m| fs::read(audio_dir.join(&fname)).ok().map(|b| (b, m)))
                    };

                    if let Some((bytes, content_type)) = loaded {
                        let total = bytes.len();
                        let range_hdr = request
                            .headers()
                            .get("range")
                            .and_then(|v| v.to_str().ok())
                            .unwrap_or("");
                        if let Some(spec) = range_hdr.strip_prefix("bytes=") {
                            let first_range = spec.split(',').next().unwrap_or("").trim();
                            let mut parts = first_range.splitn(2, '-');
                            let start_str = parts.next().unwrap_or("").trim();
                            let end_str = parts.next().unwrap_or("").trim();
                            if total > 0 {
                                let (start, end) = if start_str.is_empty() {
                                    let suffix: usize = end_str.parse().unwrap_or(0);
                                    (total.saturating_sub(suffix), total - 1)
                                } else {
                                    let s: usize = start_str.parse().unwrap_or(0);
                                    let e: usize = if end_str.is_empty() {
                                        total - 1
                                    } else {
                                        end_str.parse::<usize>().unwrap_or(total - 1).min(total - 1)
                                    };
                                    (s, e)
                                };
                                if start <= end && end < total {
                                    let slice = bytes[start..=end].to_vec();
                                    return Response::builder()
                                        .status(StatusCode::PARTIAL_CONTENT)
                                        .header(CONTENT_TYPE, content_type)
                                        .header("Access-Control-Allow-Origin", "*")
                                        .header("Accept-Ranges", "bytes")
                                        .header("Content-Range", format!("bytes {}-{}/{}", start, end, total))
                                        .header("Content-Length", slice.len().to_string())
                                        .header("Cache-Control", "public, max-age=86400")
                                        .body(slice)
                                        .unwrap();
                                }
                            }
                        }
                        return Response::builder()
                            .status(StatusCode::OK)
                            .header(CONTENT_TYPE, content_type)
                            .header("Access-Control-Allow-Origin", "*")
                            .header("Accept-Ranges", "bytes")
                            .header("Content-Length", total.to_string())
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
            #[cfg(target_os = "ios")]
            let app_paths = {
                let root = app
                    .path()
                    .document_dir()
                    .or_else(|_| app.path().app_data_dir())
                    .map_err(|e| format!("无法解析 iOS 沙盒目录: {}", e))?;
                AppPaths::resolve_from_root(root)?
            };
            #[cfg(not(target_os = "ios"))]
            let app_paths = AppPaths::resolve()?;

            let db_state = DbState::init(&app_paths)?;
            app.manage(app_paths);
            app.manage(db_state);

            // Native macOS application menu (enables Cmd+C/V/X/A/Z in WKWebView inputs + clean Cmd+Q exit)
            #[cfg(target_os = "macos")]
            {
                let quit_item = MenuItem::with_id(app, "app_quit", "退出 TOEIC Go", true, Some("CmdOrCtrl+Q"))?;
                let app_submenu = Submenu::with_items(
                    app,
                    "TOEIC Go",
                    true,
                    &[
                        &PredefinedMenuItem::about(app, Some("关于 TOEIC Go"), None)?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::hide(app, Some("隐藏 TOEIC Go"))?,
                        &PredefinedMenuItem::hide_others(app, Some("隐藏其他"))?,
                        &PredefinedMenuItem::show_all(app, Some("全部显示"))?,
                        &PredefinedMenuItem::separator(app)?,
                        &quit_item,
                    ],
                )?;
                let edit_submenu = Submenu::with_items(
                    app,
                    "编辑",
                    true,
                    &[
                        &PredefinedMenuItem::undo(app, Some("撤销"))?,
                        &PredefinedMenuItem::redo(app, Some("重做"))?,
                        &PredefinedMenuItem::separator(app)?,
                        &PredefinedMenuItem::cut(app, Some("剪切"))?,
                        &PredefinedMenuItem::copy(app, Some("拷贝"))?,
                        &PredefinedMenuItem::paste(app, Some("粘贴"))?,
                        &PredefinedMenuItem::select_all(app, Some("全选"))?,
                    ],
                )?;
                let window_submenu = Submenu::with_items(
                    app,
                    "窗口",
                    true,
                    &[
                        &PredefinedMenuItem::minimize(app, Some("最小化"))?,
                        &PredefinedMenuItem::close_window(app, Some("关闭窗口"))?,
                    ],
                )?;
                let app_menu = Menu::with_items(app, &[&app_submenu, &edit_submenu, &window_submenu])?;
                app.set_menu(app_menu)?;
            }

            // System Tray / macOS Menu Bar Icon with context menu (desktop only)
            #[cfg(not(target_os = "ios"))]
            {
                let show_i = MenuItem::with_id(app, "tray_show", "打开 TOEIC Go", true, None::<&str>)?;
                let quick5_i =
                    MenuItem::with_id(app, "tray_quick5", "碎片刷 5 题 (错题优先)", true, None::<&str>)?;
                let quit_i = MenuItem::with_id(app, "tray_quit", "退出程序", true, None::<&str>)?;
                let menu = Menu::with_items(app, &[&show_i, &quick5_i, &quit_i])?;

                let mut builder = TrayIconBuilder::with_id("main-tray")
                    .tooltip("TOEIC Go · 托业备考")
                    .menu(&menu)
                    .show_menu_on_left_click(cfg!(target_os = "macos"))
                    .on_menu_event(|app, event| match event.id.as_ref() {
                        "tray_show" => show_main_window(app),
                        "tray_quick5" => {
                            let db = app.state::<DbState>();
                            let sid_res = {
                                let Ok(conn) = db.conn.lock() else { return };
                                commands::create_reminder_session(&conn, 5, &[5], true, None)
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
                        #[cfg(not(target_os = "macos"))]
                        if let TrayIconEvent::Click {
                            button: MouseButton::Left,
                            button_state: MouseButtonState::Up,
                            ..
                        } = event
                        {
                            show_main_window(tray.app_handle());
                        }
                        #[cfg(target_os = "macos")]
                        {
                            let _ = (tray, event);
                        }
                    });

                if let Some(icon) = app.default_window_icon() {
                    builder = builder.icon(icon.clone());
                }
                let _tray = builder.build(app)?;

                // If launched via OS auto-start (--autostart), start silently in tray when close_to_tray is enabled
                let is_autostart = std::env::args().any(|a| a == "--autostart");
                if is_autostart {
                    let close_to_tray = {
                        let db = app.state::<DbState>();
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
                        if let Some(win) = app.get_webview_window("main") {
                            let _ = win.hide();
                        }
                        reminder::on_enter_tray(app.handle());
                    }
                }
            }

            // Spawn Rust-side reminder & auto-backup schedulers
            reminder::spawn_scheduler(app.handle().clone());
            backup::spawn_auto_backup_scheduler(app.handle().clone());
            Ok(())
        });

    #[cfg(not(target_os = "ios"))]
    let builder = builder
        .on_menu_event(|app, event| {
            if event.id.as_ref() == "app_quit" {
                force_clean_quit(app);
            }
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
        });

    let app = builder
        .invoke_handler(tauri::generate_handler![
            quit_app,
            get_autostart_enabled,
            set_autostart_enabled,
            resources::get_resource_status,
            resources::pick_resources_zip,
            resources::list_inbox_zips,
            resources::import_resources_zip,
            resources::import_resources_from_url,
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
            commands::save_guide_progress,
            commands::set_guide_read_status,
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
            commands::abort_mock_session,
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
            backup::get_gist_backup_status,
            backup::test_gist_connection,
            backup::backup_to_gist,
            backup::restore_from_gist,
            proxy::get_system_proxy_info,
            proxy::test_proxy_connection,
        ])
        .build(tauri::generate_context!())
        .expect("构建 TOEIC Go 应用失败");

    app.run(|app_handle, event| match event {
        #[cfg(target_os = "macos")]
        tauri::RunEvent::Reopen {
            has_visible_windows,
            ..
        } => {
            if !has_visible_windows {
                show_main_window(app_handle);
            }
        }
        #[cfg(not(target_os = "ios"))]
        tauri::RunEvent::ExitRequested { .. } => {
            if !IS_QUITTING.swap(true, Ordering::SeqCst) {
                if let Some(db) = app_handle.try_state::<DbState>() {
                    if let Ok(conn) = db.conn.lock() {
                        let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
                    }
                }
                let _ = app_handle.remove_tray_by_id("main-tray");
            }
        }
        #[cfg(target_os = "ios")]
        tauri::RunEvent::ExitRequested { .. } => {
            if let Some(db) = app_handle.try_state::<DbState>() {
                if let Ok(conn) = db.conn.lock() {
                    let _ = conn.execute_batch("PRAGMA wal_checkpoint(TRUNCATE);");
                }
            }
        }
        _ => {
            let _ = app_handle;
        }
    });
}
