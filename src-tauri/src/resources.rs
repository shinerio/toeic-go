use futures_util::StreamExt;
use rusqlite::Connection;
use serde::Serialize;
use std::fs;
use std::io::{self, Write};
use std::path::{Component, Path, PathBuf};
#[cfg(target_os = "macos")]
use std::process::Command;
use std::time::{Duration, UNIX_EPOCH};
use tauri::{AppHandle, Emitter, State};
#[cfg(target_os = "windows")]
use tauri::Manager;

use crate::db::DbState;
use crate::paths::AppPaths;
use crate::proxy::{build_client_for_feature, ProxyFeature};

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

fn extract_zip_normalized(src_zip: &Path, dst_dir: &Path) -> Result<(), String> {
    let file = fs::File::open(src_zip).map_err(|e| format!("无法打开压缩包: {}", e))?;
    let mut archive =
        zip::ZipArchive::new(file).map_err(|e| format!("压缩包损坏或格式无效: {}", e))?;

    for i in 0..archive.len() {
        let mut entry = archive
            .by_index(i)
            .map_err(|e| format!("读取压缩包条目失败: {}", e))?;
        // Normalize Windows backslash separators so Windows-built zips extract properly on macOS/Linux
        let normalized = entry.name().replace('\\', "/");
        if normalized.is_empty()
            || normalized.starts_with("__MACOSX/")
            || normalized == "__MACOSX"
        {
            continue;
        }
        let is_dir = normalized.ends_with('/') || entry.is_dir();

        // Guard against Zip Slip path traversal
        let mut rel = PathBuf::new();
        for comp in Path::new(&normalized).components() {
            match comp {
                Component::Normal(part) => rel.push(part),
                Component::CurDir => {}
                Component::ParentDir | Component::RootDir | Component::Prefix(_) => {
                    return Err(format!("压缩包包含非法路径条目: {}", normalized));
                }
            }
        }
        if rel.as_os_str().is_empty() {
            continue;
        }

        let out_path = dst_dir.join(&rel);
        if is_dir {
            fs::create_dir_all(&out_path)
                .map_err(|e| format!("创建目录 {} 失败: {}", out_path.display(), e))?;
        } else {
            if let Some(parent) = out_path.parent() {
                fs::create_dir_all(parent)
                    .map_err(|e| format!("创建目录 {} 失败: {}", parent.display(), e))?;
            }
            let mut out_file = fs::File::create(&out_path)
                .map_err(|e| format!("写入文件 {} 失败: {}", out_path.display(), e))?;
            io::copy(&mut entry, &mut out_file)
                .map_err(|e| format!("解压文件 {} 失败: {}", out_path.display(), e))?;
        }
    }
    Ok(())
}

#[derive(Serialize, Clone)]
pub struct InboxZipDto {
    pub name: String,
    pub path: String,
    pub size_bytes: u64,
}

#[derive(Serialize, Clone)]
struct DownloadProgressPayload {
    pub downloaded_bytes: u64,
    pub total_bytes: Option<u64>,
}

/// Scan `root_dir` (on iOS: App Sandbox `Documents/`) and `root_dir/Inbox`
/// for `.zip` resource packs placed via iPhone Files app, AirDrop, or Finder.
#[tauri::command]
pub fn list_inbox_zips(paths: State<'_, AppPaths>) -> Result<Vec<InboxZipDto>, String> {
    let mut found: Vec<(u64, InboxZipDto)> = Vec::new();
    let dirs = [paths.root_dir.clone(), paths.root_dir.join("Inbox")];
    for dir in dirs {
        let Ok(entries) = fs::read_dir(&dir) else { continue };
        for entry in entries.flatten() {
            let p = entry.path();
            if !p.is_file() {
                continue;
            }
            let Some(fname) = p.file_name().and_then(|n| n.to_str()) else {
                continue;
            };
            if fname.starts_with('.') {
                continue;
            }
            let is_zip = p
                .extension()
                .and_then(|e| e.to_str())
                .map(|s| s.eq_ignore_ascii_case("zip"))
                .unwrap_or(false);
            if !is_zip {
                continue;
            }
            let meta = match entry.metadata() {
                Ok(m) => m,
                Err(_) => continue,
            };
            let mtime = meta
                .modified()
                .ok()
                .and_then(|t| t.duration_since(UNIX_EPOCH).ok())
                .map(|d| d.as_secs())
                .unwrap_or(0);
            found.push((
                mtime,
                InboxZipDto {
                    name: fname.to_string(),
                    path: p.display().to_string(),
                    size_bytes: meta.len(),
                },
            ));
        }
    }
    found.sort_by(|a, b| b.0.cmp(&a.0));
    Ok(found.into_iter().map(|(_, item)| item).collect())
}

async fn import_resources_zip_inner(
    paths: &AppPaths,
    db: &DbState,
    src_zip: &Path,
) -> Result<ResourceStatusDto, String> {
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

    // 1. Extract zip into staging folder on a blocking worker thread (pure Rust, handles Windows `\` & POSIX `/`)
    let src_clone = src_zip.to_path_buf();
    let staging_clone = staging_dir.clone();
    let extracted_res_dir = tokio::task::spawn_blocking(move || -> Result<PathBuf, String> {
        if staging_clone.exists() {
            let _ = fs::remove_dir_all(&staging_clone);
        }
        fs::create_dir_all(&staging_clone)
            .map_err(|e| format!("创建临时解压目录失败: {}", e))?;

        if let Err(err) = extract_zip_normalized(&src_clone, &staging_clone) {
            let _ = fs::remove_dir_all(&staging_clone);
            return Err(format!("解压失败（请确认压缩包完整未损坏）: {}", err));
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
    Ok(build_status(paths, db))
}

#[tauri::command]
pub async fn import_resources_zip(
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
    zip_path: String,
) -> Result<ResourceStatusDto, String> {
    let src_zip = PathBuf::from(zip_path.trim());
    import_resources_zip_inner(&paths, &db, &src_zip).await
}

/// Download a `.zip` resource pack over HTTP/HTTPS (e.g. LAN server from Mac or direct URL),
/// validate & import it atomically, then delete the temporary archive.
#[tauri::command]
pub async fn import_resources_from_url(
    app: AppHandle,
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
    url: String,
) -> Result<ResourceStatusDto, String> {
    let trimmed = url.trim();
    if !(trimmed.starts_with("http://") || trimmed.starts_with("https://")) {
        return Err("请输入以 http:// 或 https:// 开头的素材包直链地址".to_string());
    }

    let client = build_client_for_feature(&db, ProxyFeature::Resources, |b| {
        b.connect_timeout(Duration::from_secs(15))
    })?;

    let resp = client
        .get(trimmed)
        .send()
        .await
        .map_err(|e| format!("下载素材包失败（请检查网络或局域网地址是否可达）: {}", e))?;

    if !resp.status().is_success() {
        return Err(format!("服务器返回错误状态码：HTTP {}", resp.status().as_u16()));
    }

    let total_bytes = resp.content_length();
    let tmp_zip = paths.root_dir.join(".resources_download.zip");
    if tmp_zip.exists() {
        let _ = fs::remove_file(&tmp_zip);
    }

    let mut file = fs::File::create(&tmp_zip)
        .map_err(|e| format!("创建临时下载文件失败: {}", e))?;
    let mut stream = resp.bytes_stream();
    let mut downloaded: u64 = 0;
    let mut last_emit: u64 = 0;

    while let Some(chunk_res) = stream.next().await {
        let chunk = match chunk_res {
            Ok(c) => c,
            Err(e) => {
                drop(file);
                let _ = fs::remove_file(&tmp_zip);
                return Err(format!("下载中断: {}", e));
            }
        };
        if let Err(e) = file.write_all(&chunk) {
            drop(file);
            let _ = fs::remove_file(&tmp_zip);
            return Err(format!("写入临时文件失败（请检查手机剩余空间）: {}", e));
        }
        downloaded += chunk.len() as u64;
        if downloaded - last_emit >= 256 * 1024 || total_bytes == Some(downloaded) {
            last_emit = downloaded;
            let _ = app.emit(
                "resources:download-progress",
                DownloadProgressPayload {
                    downloaded_bytes: downloaded,
                    total_bytes,
                },
            );
        }
    }
    let _ = file.flush();
    drop(file);

    let res = import_resources_zip_inner(&paths, &db, &tmp_zip).await;
    let _ = fs::remove_file(&tmp_zip);
    res
}

#[cfg(test)]
mod tests {
    use super::*;
    use std::io::Write;

    #[test]
    fn extract_windows_backslash_zip_entries() {
        let tmp = std::env::temp_dir().join(format!(
            "toeic_go_zip_test_{}",
            std::process::id()
        ));
        let _ = fs::remove_dir_all(&tmp);
        fs::create_dir_all(&tmp).unwrap();
        let zip_path = tmp.join("win_pack.zip");
        let out_dir = tmp.join("out");
        fs::create_dir_all(&out_dir).unwrap();

        {
            let f = fs::File::create(&zip_path).unwrap();
            let mut zw = zip::ZipWriter::new(f);
            let opts = zip::write::SimpleFileOptions::default();
            zw.start_file("resources\\bank.db", opts).unwrap();
            zw.write_all(b"sqlite-placeholder").unwrap();
            zw.start_file("resources\\images\\p1.webp", opts).unwrap();
            zw.write_all(b"webp-placeholder").unwrap();
            zw.finish().unwrap();
        }

        extract_zip_normalized(&zip_path, &out_dir).expect("extract should succeed");
        assert!(out_dir.join("resources").join("bank.db").is_file());
        assert!(out_dir.join("resources").join("images").join("p1.webp").is_file());
        let found = find_extracted_resources_root(&out_dir);
        assert_eq!(found, Some(out_dir.join("resources")));

        let _ = fs::remove_dir_all(&tmp);
    }
}
