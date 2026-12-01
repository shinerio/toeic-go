use rusqlite::Connection;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::{AppHandle, State};
#[cfg(target_os = "windows")]
use tauri::Manager;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::db::DbState;
use crate::paths::AppPaths;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[cfg(target_os = "windows")]
#[repr(C)]
struct OpenFileNameW {
    l_struct_size: u32,
    hwnd_owner: isize,
    h_instance: isize,
    lpstr_filter: *const u16,
    lpstr_custom_filter: *mut u16,
    n_max_cust_filter: u32,
    n_filter_index: u32,
    lpstr_file: *mut u16,
    n_max_file: u32,
    lpstr_file_title: *mut u16,
    n_max_file_title: u32,
    lpstr_initial_dir: *const u16,
    lpstr_title: *const u16,
    flags: u32,
    n_file_offset: u16,
    n_file_extension: u16,
    lpstr_def_ext: *const u16,
    l_cust_data: isize,
    lpfn_hook: isize,
    lp_template_name: *const u16,
    pv_reserved: *mut std::ffi::c_void,
    dw_reserved: u32,
    flags_ex: u32,
}

#[cfg(target_os = "windows")]
#[link(name = "comdlg32")]
extern "system" {
    fn GetOpenFileNameW(lpofn: *mut OpenFileNameW) -> i32;
}

#[cfg(target_os = "windows")]
fn open_native_zip_dialog(hwnd_owner: isize) -> Option<String> {
    use std::ffi::OsString;
    use std::os::windows::ffi::OsStringExt;

    let filter: Vec<u16> = "素材压缩包 (*.zip)\0*.zip\0所有文件 (*.*)\0*.*\0\0"
        .encode_utf16()
        .collect();
    let title: Vec<u16> = "选择 TOEIC Go 素材包 (resources.zip)\0"
        .encode_utf16()
        .collect();
    let mut file_buf = vec![0u16; 32768];

    // OFN_EXPLORER | OFN_FILEMUSTEXIST | OFN_PATHMUSTEXIST | OFN_NOCHANGEDIR
    const OFN_FLAGS: u32 = 0x0008_0000 | 0x0000_1000 | 0x0000_0800 | 0x0000_0008;

    let mut ofn = OpenFileNameW {
        l_struct_size: std::mem::size_of::<OpenFileNameW>() as u32,
        hwnd_owner,
        h_instance: 0,
        lpstr_filter: filter.as_ptr(),
        lpstr_custom_filter: std::ptr::null_mut(),
        n_max_cust_filter: 0,
        n_filter_index: 1,
        lpstr_file: file_buf.as_mut_ptr(),
        n_max_file: file_buf.len() as u32,
        lpstr_file_title: std::ptr::null_mut(),
        n_max_file_title: 0,
        lpstr_initial_dir: std::ptr::null(),
        lpstr_title: title.as_ptr(),
        flags: OFN_FLAGS,
        n_file_offset: 0,
        n_file_extension: 0,
        lpstr_def_ext: std::ptr::null(),
        l_cust_data: 0,
        lpfn_hook: 0,
        lp_template_name: std::ptr::null(),
        pv_reserved: std::ptr::null_mut(),
        dw_reserved: 0,
        flags_ex: 0,
    };

    let ok = unsafe { GetOpenFileNameW(&mut ofn) };
    if ok == 0 {
        return None;
    }
    let len = file_buf.iter().position(|&c| c == 0).unwrap_or(file_buf.len());
    if len == 0 {
        return None;
    }
    let path = OsString::from_wide(&file_buf[..len])
        .to_string_lossy()
        .into_owned();
    Some(path)
}

#[derive(Serialize, Clone)]
pub struct ResourceStatusDto {
    pub ready: bool,
    pub edition: String, // "full" | "reading" | "none"
    pub has_listening: bool,
    pub resources_dir: String,
    pub bank_exists: bool,
    pub question_count: i64,
    pub listening_count: i64,
    pub reading_count: i64,
    pub guide_count: i64,
    pub image_count: i64,
    pub audio_count: i64,
}

fn count_files_with_ext(dir: &Path, exts: &[&str]) -> i64 {
    fn walk(d: &Path, exts: &[&str], acc: &mut i64) {
        let Ok(entries) = fs::read_dir(d) else { return };
        for entry in entries.flatten() {
            let p = entry.path();
            if p.is_dir() {
                walk(&p, exts, acc);
            } else if let Some(ext) = p.extension().and_then(|e| e.to_str()) {
                let lower = ext.to_ascii_lowercase();
                if exts.iter().any(|e| *e == lower) {
                    *acc += 1;
                }
            }
        }
    }
    let mut total = 0;
    walk(dir, exts, &mut total);
    total
}

fn build_status(paths: &AppPaths, db: &DbState) -> ResourceStatusDto {
    let active_res_dir = paths.active_resources_dir();
    let active_bank_db = paths.active_bank_db();
    let active_guides_dir = paths.active_guides_dir();
    let active_images_dir = paths.active_images_dir();
    let active_audio_dir = paths.active_audio_dir();

    let ready = db.is_bank_ready() && active_bank_db.exists();
    let (question_count, listening_count, reading_count) = if ready {
        db.conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row(
                    "SELECT COUNT(*), COALESCE(SUM(CASE WHEN part IN (1,2,3,4) THEN 1 ELSE 0 END), 0), COALESCE(SUM(CASE WHEN part IN (5,6,7) THEN 1 ELSE 0 END), 0) FROM bank.questions",
                    [],
                    |r| Ok((r.get(0)?, r.get(1)?, r.get(2)?)),
                )
                .ok()
            })
            .unwrap_or((0, 0, 0))
    } else {
        (0, 0, 0)
    };
    let guide_count = count_files_with_ext(&active_guides_dir, &["md"]);
    let image_count = count_files_with_ext(&active_images_dir, &["png", "jpg", "jpeg", "webp"]);
    let audio_count = count_files_with_ext(&active_audio_dir, &["ogg", "opus", "mp3", "m4a", "wav", "caf"]);
    let has_listening = ready && listening_count > 0 && audio_count > 0;
    let edition = if !ready {
        "none".to_string()
    } else if has_listening {
        "full".to_string()
    } else {
        "reading".to_string()
    };

    ResourceStatusDto {
        ready,
        edition,
        has_listening,
        resources_dir: active_res_dir.display().to_string(),
        bank_exists: active_bank_db.exists(),
        question_count,
        listening_count,
        reading_count,
        guide_count,
        image_count,
        audio_count,
    }
}

#[tauri::command]
pub fn get_resource_status(
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
) -> Result<ResourceStatusDto, String> {
    Ok(build_status(&paths, &db))
}

#[cfg(target_os = "macos")]
fn open_native_zip_dialog_macos() -> Result<Option<String>, String> {
    let script = r#"POSIX path of (choose file with prompt "选择 TOEIC Go 素材包 (resources.zip)" of type {"public.zip-archive", "zip"})"#;
    let output = Command::new("/usr/bin/osascript")
        .args(["-e", script])
        .output()
        .map_err(|e| format!("无法打开 macOS 文件选择器: {}", e))?;
    if !output.status.success() {
        // User clicked Cancel (AppleScript error -128)
        let stderr = String::from_utf8_lossy(&output.stderr);
        if stderr.contains("-128") || stderr.to_ascii_lowercase().contains("cancel") {
            return Ok(None);
        }
        return Err(format!("文件选择器失败: {}", stderr.trim()));
    }
    let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
    if chosen.is_empty() {
        Ok(None)
    } else {
        Ok(Some(chosen))
    }
}

#[tauri::command]
pub async fn pick_resources_zip(app: AppHandle) -> Result<Option<String>, String> {
    #[cfg(target_os = "windows")]
    let hwnd_owner: isize = app
        .get_webview_window("main")
        .and_then(|w| w.hwnd().ok())
        .map(|h| h.0 as isize)
        .unwrap_or(0);
    #[cfg(not(target_os = "windows"))]
    let _ = app;

    tokio::task::spawn_blocking(move || {
        #[cfg(target_os = "windows")]
        {
            Ok(open_native_zip_dialog(hwnd_owner))
        }
        #[cfg(target_os = "macos")]
        {
            open_native_zip_dialog_macos()
        }
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        {
            Err("当前系统暂不支持原生文件选择器".to_string())
        }
    })
    .await
    .map_err(|e| format!("选择器任务中断: {}", e))?
}

fn find_extracted_resources_root(staging: &Path) -> Option<PathBuf> {
    // Layout A: <staging>/resources/bank.db
    let direct_res = staging.join("resources");
    if direct_res.join("bank.db").is_file() {
        return Some(direct_res);
    }
    // Layout B: <staging>/bank.db (zip root is resources contents)
    if staging.join("bank.db").is_file() {
        return Some(staging.to_path_buf());
    }
    // Layout C: <staging>/<single_folder>/resources/bank.db (e.g. full.zip or wrapped zip)
    if let Ok(entries) = fs::read_dir(staging) {
        for entry in entries.flatten() {
            let p = entry.path();
            if p.file_name().and_then(|n| n.to_str()) == Some("__MACOSX") {
                continue;
            }
            if p.is_dir() {
                if p.join("bank.db").is_file() {
                    return Some(p);
                }
                let nested = p.join("resources");
                if nested.join("bank.db").is_file() {
                    return Some(nested);
                }
            }
        }
    }
    None
}

fn validate_bank_db_file(bank_db: &Path) -> Result<i64, String> {
    let conn = Connection::open(bank_db).map_err(|e| format!("无法打开压缩包中的 bank.db: {}", e))?;
    let count: i64 = conn
        .query_row("SELECT COUNT(*) FROM questions", [], |r| r.get(0))
        .map_err(|e| format!("bank.db 缺少有效的 questions 表: {}", e))?;
    if count <= 0 {
        return Err("压缩包中的 bank.db 题库为空".to_string());
    }
    Ok(count)
}

#[tauri::command]
pub async fn import_resources_zip(
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
    zip_path: String,
) -> Result<ResourceStatusDto, String> {
    let src_zip = PathBuf::from(zip_path.trim());
    if !src_zip.is_file() {
        return Err(format!("找不到文件：{}", src_zip.display()));
    }
    let is_zip = src_zip
        .extension()
        .and_then(|e| e.to_str())
        .map(|s| s.eq_ignore_ascii_case("zip"))
        .unwrap_or(false);
    if !is_zip {
        return Err("请选择有效的 .zip 格式素材包（例如 resources.zip）".to_string());
    }

    let root_dir = paths.root_dir.clone();
    let staging_dir = root_dir.join(".resources_staging");
    let backup_dir = root_dir.join(".resources_backup");

    // 1. Extract zip into staging folder on a blocking worker thread
    let src_clone = src_zip.clone();
    let staging_clone = staging_dir.clone();
    let extracted_res_dir = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        if staging_clone.exists() {
            let _ = fs::remove_dir_all(&staging_clone);
        }
        fs::create_dir_all(&staging_clone)
            .map_err(|e| format!("创建临时解压目录失败: {}", e))?;

        #[cfg(target_os = "windows")]
        let output = {
            let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($env:TOEIC_ZIP_SRC, $env:TOEIC_ZIP_DST)
"#;
            Command::new("powershell")
                .args(["-NoProfile", "-NonInteractive", "-Command", script])
                .env("TOEIC_ZIP_SRC", &src_clone)
                .env("TOEIC_ZIP_DST", &staging_clone)
                .creation_flags(CREATE_NO_WINDOW)
                .output()
                .map_err(|e| format!("解压素材包失败: {}", e))?
        };
        #[cfg(target_os = "macos")]
        let output = Command::new("/usr/bin/ditto")
            .args(["-x", "-k"])
            .arg(&src_clone)
            .arg(&staging_clone)
            .output()
            .map_err(|e| format!("解压素材包失败: {}", e))?;
        #[cfg(not(any(target_os = "windows", target_os = "macos")))]
        let output = Command::new("unzip")
            .args(["-o", "-q"])
            .arg(&src_clone)
            .arg("-d")
            .arg(&staging_clone)
            .output()
            .map_err(|e| format!("解压素材包失败: {}", e))?;

        if !output.status.success() {
            let _ = fs::remove_dir_all(&staging_clone);
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("解压失败（请确认压缩包完整未损坏）: {}", err.trim()));
        }

        let Some(res_root) = find_extracted_resources_root(&staging_clone) else {
            let _ = fs::remove_dir_all(&staging_clone);
            return Err(
                "压缩包中未找到 resources/bank.db，请确认选择的是正确的 TOEIC Go 素材包。"
                    .to_string(),
            );
        };

        // Validate SQLite bank.db BEFORE touching current resources/
        validate_bank_db_file(&res_root.join("bank.db"))?;
        Ok(res_root)
    })
    .await
    .map_err(|e| format!("解压任务中断: {}", e))??;

    // 2. Detach existing bank.db so OS releases file lock before swapping resources/
    let had_old_bank = db.is_bank_ready();
    let prev_active_bank = paths.active_bank_db();
    db.detach_bank()?;

    // 3. Atomic-like swap with automatic rollback on failure
    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    let had_old_dir = paths.resources_dir.exists();
    if had_old_dir {
        if let Err(e) = fs::rename(&paths.resources_dir, &backup_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            if had_old_bank && prev_active_bank.exists() {
                let _ = db.attach_bank(&prev_active_bank);
            }
            return Err(format!(
                "无法替换旧素材目录（可能有文件被占用）: {}",
                e
            ));
        }
    }

    if let Err(e) = fs::rename(&extracted_res_dir, &paths.resources_dir) {
        // Rollback old resources/
        if had_old_dir && backup_dir.exists() {
            let _ = fs::rename(&backup_dir, &paths.resources_dir);
        }
        let _ = fs::remove_dir_all(&staging_dir);
        if had_old_bank && prev_active_bank.exists() {
            let _ = db.attach_bank(&prev_active_bank);
        }
        return Err(format!("移动新素材目录失败，已回滚旧素材: {}", e));
    }

    // 4. Clean up temporary directories & attach new bank.db
    let _ = fs::remove_dir_all(&staging_dir);
    let _ = fs::remove_dir_all(&backup_dir);

    db.attach_bank(&paths.bank_db)?;
    Ok(build_status(&paths, &db))
}
