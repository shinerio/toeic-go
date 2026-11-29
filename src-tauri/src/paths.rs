use std::fs;
use std::path::{Path, PathBuf};

#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root_dir: PathBuf,
    pub resources_dir: PathBuf,
    pub data_dir: PathBuf,
    pub bank_db: PathBuf,
    pub user_db: PathBuf,
    pub images_dir: PathBuf,
    pub guides_dir: PathBuf,
    pub audio_dir: PathBuf,
}

impl AppPaths {
    /// Resolve portable root directory strictly from `current_exe().parent()` (never `current_dir()`),
    /// with explicit `TOEIC_GO_HOME` override and dev-mode ancestor fallback.
    /// Does NOT fail if `resources/bank.db` is missing so standalone exe can boot into the resource importer.
    pub fn resolve() -> Result<Self, String> {
        let root_dir = Self::detect_root()?;
        let resources_dir = root_dir.join("resources");
        let data_dir = root_dir.join("data");
        let bank_db = resources_dir.join("bank.db");
        let user_db = data_dir.join("user.db");
        let images_dir = resources_dir.join("images");
        let guides_dir = resources_dir.join("guides");
        let audio_dir = resources_dir.join("audio");

        // Ensure data/ exists and is writable (guards against Program Files placement)
        fs::create_dir_all(&data_dir).map_err(|e| {
            format!(
                "无法创建用户数据目录 {}（{}）。请将软件目录移至非系统保护路径（如 D:\\Tools\\toeic-go）。",
                data_dir.display(),
                e
            )
        })?;
        Self::check_writable(&data_dir)?;

        Ok(Self {
            root_dir,
            resources_dir,
            data_dir,
            bank_db,
            user_db,
            images_dir,
            guides_dir,
            audio_dir,
        })
    }

    fn detect_root() -> Result<PathBuf, String> {
        // 1. Explicit override
        if let Ok(home) = std::env::var("TOEIC_GO_HOME") {
            let p = PathBuf::from(home);
            if p.exists() {
                return Ok(p);
            }
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("无法获取可执行文件路径: {}", e))?;
        let exe_dir = exe_path
            .parent()
            .ok_or_else(|| "无法解析可执行文件所在目录".to_string())?
            .to_path_buf();

        // 2. Portable layout: <exe_dir>/resources/bank.db
        if exe_dir.join("resources").join("bank.db").exists() {
            return Ok(exe_dir);
        }

        // 3. Dev layout only (when exe lives inside Cargo's target/ directory)
        let in_cargo_target = exe_dir
            .components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case("target"));
        if in_cargo_target {
            let mut cursor: Option<&Path> = Some(exe_dir.as_path());
            for _ in 0..6 {
                if let Some(dir) = cursor {
                    if dir.join("resources").join("bank.db").exists() {
                        return Ok(dir.to_path_buf());
                    }
                    cursor = dir.parent();
                } else {
                    break;
                }
            }
        }

        Ok(exe_dir)
    }

    fn check_writable(dir: &Path) -> Result<(), String> {
        let probe = dir.join(".write_probe");
        fs::write(&probe, b"ok").map_err(|e| {
            format!(
                "数据目录 {} 不可写（{}）。请将软件文件夹移至普通目录（如 D:\\Tools\\toeic-go）。",
                dir.display(),
                e
            )
        })?;
        let _ = fs::remove_file(&probe);
        Ok(())
    }
}
