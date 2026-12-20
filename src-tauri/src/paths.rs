use std::fs;
use std::path::{Path, PathBuf};

#[allow(dead_code)]
#[derive(Debug, Clone)]
pub struct AppPaths {
    pub root_dir: PathBuf,
    pub resources_dir: PathBuf,
    pub bundled_resources_dir: Option<PathBuf>,
    pub data_dir: PathBuf,
    pub bank_db: PathBuf,
    pub user_db: PathBuf,
    pub images_dir: PathBuf,
    pub guides_dir: PathBuf,
    pub audio_dir: PathBuf,
}

impl AppPaths {
    /// Resolve application root directory:
    /// - Explicit `TOEIC_GO_HOME` override on all platforms.
    /// - Dev layout when executable lives under Cargo's `target/`.
    /// - Windows: strictly portable (`current_exe().parent()`).
    /// - macOS: standard `~/Library/Application Support/TOEIC Go/` so upgrading `.app`
    ///   preserves `data/user.db` untouched, while falling back to bundled
    ///   `TOEIC Go.app/Contents/Resources/resources/` when user has not imported a custom pack.
    /// Does NOT fail if `resources/bank.db` is missing so standalone app can boot into the resource importer.
    #[allow(dead_code)]
    pub fn resolve() -> Result<Self, String> {
        let root_dir = Self::detect_root()?;
        Self::resolve_from_root(root_dir)
    }

    /// Resolve application paths under an explicit root directory (used by iOS sandbox Documents/).
    pub fn resolve_from_root(root_dir: PathBuf) -> Result<Self, String> {
        let resources_dir = root_dir.join("resources");
        let bundled_resources_dir = Self::detect_bundled_resources_dir();
        let data_dir = root_dir.join("data");
        let bank_db = resources_dir.join("bank.db");
        let user_db = data_dir.join("user.db");
        let images_dir = resources_dir.join("images");
        let guides_dir = resources_dir.join("guides");
        let audio_dir = resources_dir.join("audio");

        // Ensure data/ exists and is writable
        #[cfg(target_os = "macos")]
        let dir_hint = "~/Library/Application Support/TOEIC Go";
        #[cfg(target_os = "ios")]
        let dir_hint = "App Sandbox Documents/";
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        let dir_hint = r"D:\Tools\toeic-go";

        fs::create_dir_all(&data_dir).map_err(|e| {
            format!(
                "无法创建用户数据目录 {}（{}）。请检查目录权限或通过 TOEIC_GO_HOME 指定可写目录（如 {}）。",
                data_dir.display(),
                e,
                dir_hint
            )
        })?;
        Self::check_writable(&data_dir)?;

        Ok(Self {
            root_dir,
            resources_dir,
            bundled_resources_dir,
            data_dir,
            bank_db,
            user_db,
            images_dir,
            guides_dir,
            audio_dir,
        })
    }

    /// Returns the currently active read-only resources directory.
    /// Prefers user-imported `root_dir/resources` when `bank.db` is present,
    /// falling back to macOS `.app/Contents/Resources/resources` when bundled.
    pub fn active_resources_dir(&self) -> PathBuf {
        if self.resources_dir.join("bank.db").exists() {
            return self.resources_dir.clone();
        }
        if let Some(ref bundled) = self.bundled_resources_dir {
            if bundled.join("bank.db").exists() {
                return bundled.clone();
            }
        }
        self.resources_dir.clone()
    }

    pub fn active_bank_db(&self) -> PathBuf {
        self.active_resources_dir().join("bank.db")
    }

    pub fn active_images_dir(&self) -> PathBuf {
        self.active_resources_dir().join("images")
    }

    pub fn active_guides_dir(&self) -> PathBuf {
        self.active_resources_dir().join("guides")
    }

    pub fn active_audio_dir(&self) -> PathBuf {
        self.active_resources_dir().join("audio")
    }

    fn detect_bundled_resources_dir() -> Option<PathBuf> {
        #[cfg(target_os = "macos")]
        {
            let exe_path = std::env::current_exe().ok()?;
            // Inside TOEIC Go.app/Contents/MacOS/toeic-go -> Contents/Resources/resources
            let contents_dir = exe_path.parent()?.parent()?;
            let candidate = contents_dir.join("Resources").join("resources");
            if candidate.exists() {
                return Some(candidate);
            }
            None
        }
        #[cfg(target_os = "ios")]
        {
            let exe_path = std::env::current_exe().ok()?;
            // Inside TOEIC Go.app/toeic-go -> TOEIC Go.app/resources
            let app_bundle = exe_path.parent()?;
            let candidate = app_bundle.join("resources");
            if candidate.exists() {
                return Some(candidate);
            }
            None
        }
        #[cfg(not(any(target_os = "macos", target_os = "ios")))]
        {
            None
        }
    }

    #[allow(dead_code)]
    fn detect_root() -> Result<PathBuf, String> {
        // 1. Explicit override (works on all OSes)
        if let Ok(home) = std::env::var("TOEIC_GO_HOME") {
            let trimmed = home.trim();
            if !trimmed.is_empty() {
                let p = PathBuf::from(trimmed);
                if p.exists() {
                    return Ok(p);
                }
            }
        }

        let exe_path = std::env::current_exe()
            .map_err(|e| format!("无法获取可执行文件路径: {}", e))?;
        let exe_dir = exe_path
            .parent()
            .ok_or_else(|| "无法解析可执行文件所在目录".to_string())?
            .to_path_buf();

        // 2. Portable layout next to exe (Windows default)
        #[cfg(not(target_os = "macos"))]
        if exe_dir.join("resources").join("bank.db").exists() {
            return Ok(exe_dir);
        }

        // 3. Dev layout (when exe lives inside Cargo's target/ directory)
        let in_cargo_target = exe_dir
            .components()
            .any(|c| c.as_os_str().eq_ignore_ascii_case("target"));
        if in_cargo_target {
            let mut cursor: Option<&Path> = Some(exe_dir.as_path());
            for _ in 0..6 {
                if let Some(dir) = cursor {
                    if dir.join("resources").join("bank.db").exists()
                        || dir.join("src-tauri").join("Cargo.toml").exists()
                    {
                        return Ok(dir.to_path_buf());
                    }
                    cursor = dir.parent();
                } else {
                    break;
                }
            }
        }

        // 4. macOS standard Application Support directory
        #[cfg(target_os = "macos")]
        {
            if let Ok(home) = std::env::var("HOME") {
                let app_support = PathBuf::from(home)
                    .join("Library")
                    .join("Application Support")
                    .join("TOEIC Go");
                return Ok(app_support);
            }
        }

        Ok(exe_dir)
    }

    fn check_writable(dir: &Path) -> Result<(), String> {
        let probe = dir.join(".write_probe");
        fs::write(&probe, b"ok").map_err(|e| {
            format!(
                "数据目录 {} 不可写（{}）。请检查目录权限或移至可写路径。",
                dir.display(),
                e
            )
        })?;
        let _ = fs::remove_file(&probe);
        Ok(())
    }
}
