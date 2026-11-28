use rusqlite::Connection;
use serde::Serialize;
use std::fs;
use std::path::{Path, PathBuf};
use std::process::Command;
use tauri::State;

#[cfg(target_os = "windows")]
use std::os::windows::process::CommandExt;

use crate::db::DbState;
use crate::paths::AppPaths;

#[cfg(target_os = "windows")]
const CREATE_NO_WINDOW: u32 = 0x08000000;

#[derive(Serialize, Clone)]
pub struct ResourceStatusDto {
    pub ready: bool,
    pub resources_dir: String,
    pub bank_exists: bool,
    pub question_count: i64,
    pub guide_count: i64,
    pub image_count: i64,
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
    let ready = db.is_bank_ready() && paths.bank_db.exists();
    let question_count = if ready {
        db.conn
            .lock()
            .ok()
            .and_then(|conn| {
                conn.query_row("SELECT COUNT(*) FROM bank.questions", [], |r| r.get(0))
                    .ok()
            })
            .unwrap_or(0)
    } else {
        0
    };
    let guide_count = count_files_with_ext(&paths.guides_dir, &["md"]);
    let image_count = count_files_with_ext(&paths.images_dir, &["png", "jpg", "jpeg", "webp"]);

    ResourceStatusDto {
        ready,
        resources_dir: paths.resources_dir.display().to_string(),
        bank_exists: paths.bank_db.exists(),
        question_count,
        guide_count,
        image_count,
    }
}

#[tauri::command]
pub fn get_resource_status(
    paths: State<'_, AppPaths>,
    db: State<'_, DbState>,
) -> Result<ResourceStatusDto, String> {
    Ok(build_status(&paths, &db))
}

#[tauri::command]
pub async fn pick_resources_zip() -> Result<Option<String>, String> {
    tokio::task::spawn_blocking(|| {
        let script = r#"
[Console]::OutputEncoding = [System.Text.Encoding]::UTF8
Add-Type -AssemblyName System.Windows.Forms
$dlg = New-Object System.Windows.Forms.OpenFileDialog
$dlg.Title = '选择 TOEIC Go 素材包 (resources.zip)'
$dlg.Filter = '素材压缩包 (*.zip)|*.zip|所有文件 (*.*)|*.*'
$dlg.Multiselect = $false
if ($dlg.ShowDialog() -eq [System.Windows.Forms.DialogResult]::OK) {
    Write-Output $dlg.FileName
}
"#;
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-STA", "-NonInteractive", "-Command", script]);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd
            .output()
            .map_err(|e| format!("打开系统文件选择器失败: {}", e))?;
        if !output.status.success() {
            let err = String::from_utf8_lossy(&output.stderr);
            return Err(format!("文件选择器异常: {}", err.trim()));
        }
        let chosen = String::from_utf8_lossy(&output.stdout).trim().to_string();
        if chosen.is_empty() {
            Ok(None)
        } else {
            Ok(Some(chosen))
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

        let script = r#"
$ErrorActionPreference = 'Stop'
Add-Type -AssemblyName System.IO.Compression.FileSystem
[System.IO.Compression.ZipFile]::ExtractToDirectory($env:TOEIC_ZIP_SRC, $env:TOEIC_ZIP_DST)
"#;
        let mut cmd = Command::new("powershell");
        cmd.args(["-NoProfile", "-NonInteractive", "-Command", script])
            .env("TOEIC_ZIP_SRC", &src_clone)
            .env("TOEIC_ZIP_DST", &staging_clone);
        #[cfg(target_os = "windows")]
        cmd.creation_flags(CREATE_NO_WINDOW);

        let output = cmd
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

    // 2. Detach existing bank.db so Windows releases file lock before swapping resources/
    let had_old_bank = db.is_bank_ready();
    db.detach_bank()?;

    // 3. Atomic-like swap with automatic rollback on failure
    if backup_dir.exists() {
        let _ = fs::remove_dir_all(&backup_dir);
    }
    let had_old_dir = paths.resources_dir.exists();
    if had_old_dir {
        if let Err(e) = fs::rename(&paths.resources_dir, &backup_dir) {
            let _ = fs::remove_dir_all(&staging_dir);
            if had_old_bank {
                let _ = db.attach_bank(&paths.bank_db);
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
        if had_old_bank {
            let _ = db.attach_bank(&paths.bank_db);
        }
        return Err(format!("移动新素材目录失败，已回滚旧素材: {}", e));
    }

    // 4. Clean up temporary directories & attach new bank.db
    let _ = fs::remove_dir_all(&staging_dir);
    let _ = fs::remove_dir_all(&backup_dir);

    db.attach_bank(&paths.bank_db)?;
    Ok(build_status(&paths, &db))
}
