use reqwest::{Client, ClientBuilder, NoProxy, Proxy, Url};
use serde::Serialize;
use std::collections::HashSet;
use std::time::{Duration, Instant};
use tauri::State;

use crate::db::DbState;

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyFeature {
    Ai,
    Gist,
    Resources,
}

#[derive(Debug, Clone, Copy, PartialEq, Eq)]
pub enum ProxyMode {
    Off,
    System,
    Custom,
}

impl ProxyMode {
    pub fn from_str(s: &str) -> Self {
        match s.trim().to_ascii_lowercase().as_str() {
            "off" | "none" | "direct" => Self::Off,
            "custom" | "manual" => Self::Custom,
            _ => Self::System,
        }
    }
}

#[derive(Debug, Clone)]
pub struct ProxyConfig {
    pub mode: ProxyMode,
    pub custom_url: String,
    pub no_proxy: String,
    pub use_for_ai: bool,
    pub use_for_gist: bool,
    pub use_for_resources: bool,
}

impl ProxyConfig {
    pub fn is_enabled_for(&self, feature: ProxyFeature) -> bool {
        if self.mode == ProxyMode::Off {
            return false;
        }
        match feature {
            ProxyFeature::Ai => self.use_for_ai,
            ProxyFeature::Gist => self.use_for_gist,
            ProxyFeature::Resources => self.use_for_resources,
        }
    }
}

#[derive(Debug, Clone, Serialize)]
pub struct SystemProxyInfoDto {
    pub detected: bool,
    pub http: Option<String>,
    pub https: Option<String>,
    pub socks: Option<String>,
    pub no_proxy: Option<String>,
    pub pac_url: Option<String>,
    pub source: String,
    pub summary: String,
}

#[derive(Debug, Clone, Serialize)]
pub struct ProxyTestResultDto {
    pub ok: bool,
    pub status_code: u16,
    pub latency_ms: u64,
    pub via: String,
    pub message: String,
}

pub fn load_proxy_config(db: &DbState) -> Result<ProxyConfig, String> {
    let conn = db.conn.lock().map_err(|e| e.to_string())?;
    let get = |k: &str, default: &str| -> String {
        conn.query_row("SELECT value FROM settings WHERE key = ?1", [k], |r| {
            r.get::<_, String>(0)
        })
        .unwrap_or_else(|_| default.to_string())
    };
    Ok(ProxyConfig {
        mode: ProxyMode::from_str(&get("proxy_mode", "system")),
        custom_url: get("proxy_url", "").trim().to_string(),
        no_proxy: get("proxy_no_proxy", "localhost,127.0.0.1")
            .trim()
            .to_string(),
        use_for_ai: get("proxy_use_ai", "1") != "0",
        use_for_gist: get("proxy_use_gist", "1") != "0",
        use_for_resources: get("proxy_use_resources", "0") == "1",
    })
}

/// Validate and normalize a user-configured proxy URL.
/// Supports http://, https://, socks4://, socks4a://, socks5://, socks5h://.
/// If scheme is omitted (e.g. `127.0.0.1:7890`), defaults to `http://`.
pub fn normalize_proxy_url(raw: &str) -> Result<String, String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return Err(
            "已启用自定义代理，请先在「设置 → 网络代理」中填写代理地址（如 http://127.0.0.1:7890 或 socks5://127.0.0.1:7890）"
                .to_string(),
        );
    }

    let candidate = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("http://{}", trimmed)
    };

    let parsed = Url::parse(&candidate)
        .map_err(|e| format!("代理地址格式无效（{}）：{}", trimmed, e))?;

    match parsed.scheme() {
        "http" | "https" | "socks4" | "socks4a" | "socks5" | "socks5h" => {}
        other => {
            return Err(format!(
                "不支持的代理协议 `{}`，仅支持 http / https / socks4 / socks5 / socks5h",
                other
            ));
        }
    }

    if parsed.host_str().map(|h| h.is_empty()).unwrap_or(true) {
        return Err(format!("代理地址缺少主机名：{}", trimmed));
    }

    Ok(candidate)
}

/// Mask credentials in a proxy URL before showing it in UI status or error messages.
pub fn redact_proxy_url(raw: &str) -> String {
    if let Ok(mut parsed) = Url::parse(raw) {
        if !parsed.username().is_empty() || parsed.password().is_some() {
            let _ = parsed.set_username("***");
            let _ = parsed.set_password(None);
            return parsed.to_string().trim_end_matches('/').to_string();
        }
    }
    raw.trim_end_matches('/').to_string()
}

/// Convert OS-style bypass entries (Windows semicolons, `<local>`, `*.domain`, `127.*`, `192.168.*`)
/// into a comma-separated list understood by `reqwest::NoProxy::from_string`.
pub fn normalize_no_proxy_list(raw: &str) -> String {
    let mut seen = HashSet::new();
    let mut out = Vec::new();

    for token in raw.split(|c| c == ',' || c == ';' || c == '\n' || c == '\r') {
        let entry = token.trim();
        if entry.is_empty() || entry.eq_ignore_ascii_case("<local>") {
            continue;
        }
        let normalized = if entry == "*" {
            "*".to_string()
        } else if let Some(cidr) = wildcard_ipv4_to_cidr(entry) {
            cidr
        } else if let Some(stripped) = entry.strip_prefix("*.") {
            format!(".{}", stripped)
        } else if let Some(stripped) = entry.strip_prefix('*') {
            stripped.to_string()
        } else {
            entry.to_string()
        };

        if !normalized.is_empty() && seen.insert(normalized.to_ascii_lowercase()) {
            out.push(normalized);
        }
    }

    out.join(",")
}

fn wildcard_ipv4_to_cidr(entry: &str) -> Option<String> {
    let prefix = entry.strip_suffix(".*")?;
    let parts: Vec<&str> = prefix.split('.').collect();
    if parts.is_empty() || parts.len() > 3 {
        return None;
    }
    let mut octets = [0u8; 4];
    for (idx, p) in parts.iter().enumerate() {
        octets[idx] = p.parse::<u8>().ok()?;
    }
    let mask = (parts.len() as u8) * 8;
    Some(format!(
        "{}.{}.{}.{}/{}",
        octets[0], octets[1], octets[2], octets[3], mask
    ))
}

fn merge_no_proxy(a: Option<&str>, b: &str) -> Option<NoProxy> {
    let mut combined = String::new();
    if let Some(first) = a {
        if !first.trim().is_empty() {
            combined.push_str(first);
        }
    }
    if !b.trim().is_empty() {
        if !combined.is_empty() {
            combined.push(',');
        }
        combined.push_str(b);
    }
    let cleaned = normalize_no_proxy_list(&combined);
    if cleaned.is_empty() {
        None
    } else {
        NoProxy::from_string(&cleaned)
    }
}

fn read_env_ci(upper: &str, lower: &str) -> Option<String> {
    std::env::var(upper)
        .ok()
        .or_else(|| std::env::var(lower).ok())
        .map(|v| v.trim().to_string())
        .filter(|v| !v.is_empty())
}

fn normalize_detected_url(raw: &str, default_scheme: &str) -> Option<String> {
    let trimmed = raw.trim();
    if trimmed.is_empty() {
        return None;
    }
    let candidate = if trimmed.contains("://") {
        trimmed.to_string()
    } else {
        format!("{}://{}", default_scheme, trimmed)
    };
    Url::parse(&candidate).ok().map(|_| candidate)
}

fn format_host_port_url(scheme: &str, host: &str, port: Option<&str>) -> Option<String> {
    let h = host.trim();
    if h.is_empty() {
        return None;
    }
    let formatted_host = if h.contains(':') && !h.starts_with('[') {
        format!("[{}]", h)
    } else {
        h.to_string()
    };
    let candidate = match port.map(str::trim).filter(|p| !p.is_empty() && *p != "0") {
        Some(p) => format!("{}://{}:{}", scheme, formatted_host, p),
        None => format!("{}://{}", scheme, formatted_host),
    };
    Url::parse(&candidate).ok().map(|_| candidate)
}

#[derive(Default)]
struct RawSystemProxy {
    http: Option<String>,
    https: Option<String>,
    socks: Option<String>,
    no_proxy: Option<String>,
    pac_url: Option<String>,
}

fn detect_env_proxy() -> Option<RawSystemProxy> {
    let all = read_env_ci("ALL_PROXY", "all_proxy");
    let http = read_env_ci("HTTP_PROXY", "http_proxy");
    let https = read_env_ci("HTTPS_PROXY", "https_proxy");
    let no_proxy = read_env_ci("NO_PROXY", "no_proxy");

    if all.is_none() && http.is_none() && https.is_none() {
        return None;
    }

    let mut raw = RawSystemProxy {
        no_proxy,
        ..Default::default()
    };

    if let Some(h) = http.as_deref().and_then(|v| normalize_detected_url(v, "http")) {
        raw.http = Some(h);
    }
    if let Some(hs) = https.as_deref().and_then(|v| normalize_detected_url(v, "http")) {
        raw.https = Some(hs);
    }
    if let Some(a) = all.as_deref().and_then(|v| normalize_detected_url(v, "http")) {
        if a.starts_with("socks") {
            raw.socks = Some(a.clone());
        }
        if raw.http.is_none() {
            raw.http = Some(a.clone());
        }
        if raw.https.is_none() {
            raw.https = Some(a);
        }
    }

    if raw.http.is_some() || raw.https.is_some() || raw.socks.is_some() {
        Some(raw)
    } else {
        None
    }
}

#[cfg(any(target_os = "macos", test))]
fn parse_macos_scutil_output(output: &str) -> RawSystemProxy {
    let mut http_enable = false;
    let mut http_host = String::new();
    let mut http_port = String::new();
    let mut https_enable = false;
    let mut https_host = String::new();
    let mut https_port = String::new();
    let mut socks_enable = false;
    let mut socks_host = String::new();
    let mut socks_port = String::new();
    let mut pac_enable = false;
    let mut pac_url = String::new();
    let mut exceptions: Vec<String> = Vec::new();
    let mut in_exceptions = false;

    for raw_line in output.lines() {
        let line = raw_line.trim();
        if in_exceptions {
            if line == "}" {
                in_exceptions = false;
                continue;
            }
            if let Some((_, val)) = line.split_once(':') {
                let item = val.trim();
                if !item.is_empty() {
                    exceptions.push(item.to_string());
                }
            }
            continue;
        }

        if line.starts_with("ExceptionsList") && line.contains('<') {
            in_exceptions = true;
            continue;
        }

        let Some((k, v)) = line.split_once(':') else {
            continue;
        };
        let key = k.trim();
        let val = v.trim();
        match key {
            "HTTPEnable" => http_enable = val == "1",
            "HTTPProxy" => http_host = val.to_string(),
            "HTTPPort" => http_port = val.to_string(),
            "HTTPSEnable" => https_enable = val == "1",
            "HTTPSProxy" => https_host = val.to_string(),
            "HTTPSPort" => https_port = val.to_string(),
            "SOCKSEnable" => socks_enable = val == "1",
            "SOCKSProxy" => socks_host = val.to_string(),
            "SOCKSPort" => socks_port = val.to_string(),
            "ProxyAutoConfigEnable" => pac_enable = val == "1",
            "ProxyAutoConfigURLString" => pac_url = val.to_string(),
            _ => {}
        }
    }

    let mut raw = RawSystemProxy::default();
    if http_enable {
        raw.http = format_host_port_url("http", &http_host, Some(&http_port));
    }
    if https_enable {
        raw.https = format_host_port_url("http", &https_host, Some(&https_port));
    }
    if socks_enable {
        raw.socks = format_host_port_url("socks5h", &socks_host, Some(&socks_port));
    }
    if pac_enable && !pac_url.is_empty() {
        raw.pac_url = Some(pac_url);
    }
    if !exceptions.is_empty() {
        raw.no_proxy = Some(exceptions.join(","));
    }
    raw
}

#[cfg(any(target_os = "windows", test))]
fn parse_windows_proxy_server(server: &str) -> (Option<String>, Option<String>, Option<String>) {
    let trimmed = server.trim();
    if trimmed.is_empty() {
        return (None, None, None);
    }

    if trimmed.contains('=') {
        let mut http = None;
        let mut https = None;
        let mut socks = None;
        for part in trimmed.split(';') {
            let Some((k, v)) = part.split_once('=') else {
                continue;
            };
            let key = k.trim().to_ascii_lowercase();
            let val = v.trim();
            match key.as_str() {
                "http" => http = normalize_detected_url(val, "http"),
                "https" => https = normalize_detected_url(val, "http"),
                "socks" | "socks5" => socks = normalize_detected_url(val, "socks5h"),
                _ => {}
            }
        }
        (http, https, socks)
    } else if trimmed.to_ascii_lowercase().starts_with("socks") {
        let socks = normalize_detected_url(trimmed, "socks5h");
        (None, None, socks)
    } else {
        let addr = normalize_detected_url(trimmed, "http");
        (addr.clone(), addr, None)
    }
}

#[cfg(any(target_os = "windows", test))]
fn parse_windows_reg_query_output(output: &str) -> RawSystemProxy {
    let mut enabled = false;
    let mut server = String::new();
    let mut override_list = String::new();
    let mut pac_url = String::new();

    for line in output.lines() {
        let trimmed = line.trim();
        let mut tokens = trimmed.split_whitespace();
        let Some(name) = tokens.next() else { continue };
        let Some(reg_type) = tokens.next() else {
            continue;
        };
        if !reg_type.starts_with("REG_") {
            continue;
        }
        // Extract everything after the reg_type token so spaces in values stay intact
        let after_type = trimmed
            .find(reg_type)
            .map(|idx| trimmed[idx + reg_type.len()..].trim())
            .unwrap_or("");
        match name {
            "ProxyEnable" => {
                enabled = after_type == "0x1" || after_type == "1";
            }
            "ProxyServer" => server = after_type.to_string(),
            "ProxyOverride" => override_list = after_type.to_string(),
            "AutoConfigURL" => pac_url = after_type.to_string(),
            _ => {}
        }
    }

    let mut raw = RawSystemProxy::default();
    if enabled {
        let (http, https, socks) = parse_windows_proxy_server(&server);
        raw.http = http;
        raw.https = https;
        raw.socks = socks;
        if !override_list.is_empty() {
            raw.no_proxy = Some(override_list);
        }
    }
    if !pac_url.is_empty() {
        raw.pac_url = Some(pac_url);
    }
    raw
}

#[cfg(target_os = "macos")]
fn detect_os_proxy() -> (String, RawSystemProxy) {
    let output = std::process::Command::new("/usr/sbin/scutil")
        .arg("--proxy")
        .output();
    match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            ("macos".to_string(), parse_macos_scutil_output(&text))
        }
        _ => ("none".to_string(), RawSystemProxy::default()),
    }
}

#[cfg(target_os = "windows")]
fn detect_os_proxy() -> (String, RawSystemProxy) {
    use std::os::windows::process::CommandExt;
    const CREATE_NO_WINDOW: u32 = 0x08000000;
    let output = std::process::Command::new("reg")
        .args([
            "query",
            r"HKCU\Software\Microsoft\Windows\CurrentVersion\Internet Settings",
        ])
        .creation_flags(CREATE_NO_WINDOW)
        .output();
    match output {
        Ok(out) if out.status.success() => {
            let text = String::from_utf8_lossy(&out.stdout);
            ("windows".to_string(), parse_windows_reg_query_output(&text))
        }
        _ => ("none".to_string(), RawSystemProxy::default()),
    }
}

#[cfg(not(any(target_os = "macos", target_os = "windows")))]
fn detect_os_proxy() -> (String, RawSystemProxy) {
    ("none".to_string(), RawSystemProxy::default())
}

fn summarize_system_proxy(source: &str, raw: &RawSystemProxy) -> String {
    let src_label = match source {
        "env" => "环境变量",
        "macos" => "macOS 系统设置",
        "windows" => "Windows 系统代理",
        _ => "",
    };

    let mut parts = Vec::new();
    match (&raw.http, &raw.https) {
        (Some(h), Some(hs)) if h == hs => {
            parts.push(format!("HTTP/HTTPS {}", redact_proxy_url(h)));
        }
        (http, https) => {
            if let Some(h) = http {
                parts.push(format!("HTTP {}", redact_proxy_url(h)));
            }
            if let Some(hs) = https {
                parts.push(format!("HTTPS {}", redact_proxy_url(hs)));
            }
        }
    }
    if let Some(s) = &raw.socks {
        let redacted = redact_proxy_url(s);
        if parts.is_empty() || !parts.iter().any(|p| p.contains(&redacted)) {
            parts.push(format!("SOCKS {}", redacted));
        }
    }

    if !parts.is_empty() {
        if src_label.is_empty() {
            parts.join(" · ")
        } else {
            format!("{}（来源：{}）", parts.join(" · "), src_label)
        }
    } else if let Some(pac) = &raw.pac_url {
        format!(
            "检测到系统 PAC 脚本（{}），静态代理未开启；如需代理建议改用「自定义代理」",
            pac
        )
    } else {
        "未检测到系统代理（当前将直连网络）".to_string()
    }
}

pub fn detect_system_proxy() -> SystemProxyInfoDto {
    let (source, raw) = if let Some(env_raw) = detect_env_proxy() {
        ("env".to_string(), env_raw)
    } else {
        detect_os_proxy()
    };

    let detected = raw.http.is_some() || raw.https.is_some() || raw.socks.is_some();
    let summary = summarize_system_proxy(&source, &raw);

    SystemProxyInfoDto {
        detected,
        http: raw.http,
        https: raw.https,
        socks: raw.socks,
        no_proxy: raw.no_proxy,
        pac_url: raw.pac_url,
        source: if detected { source } else { "none".to_string() },
        summary,
    }
}

/// Apply proxy settings to a `reqwest::ClientBuilder`.
/// Returns `(configured_builder, human_readable_via_description)`.
pub fn apply_proxy_to_builder(
    builder: ClientBuilder,
    cfg: &ProxyConfig,
    use_proxy: bool,
) -> Result<(ClientBuilder, String), String> {
    if !use_proxy || cfg.mode == ProxyMode::Off {
        return Ok((builder.no_proxy(), "直连（未启用代理）".to_string()));
    }

    match cfg.mode {
        ProxyMode::Off => Ok((builder.no_proxy(), "直连（全局代理已关闭）".to_string())),
        ProxyMode::Custom => {
            let normalized = normalize_proxy_url(&cfg.custom_url)?;
            let mut proxy = Proxy::all(&normalized)
                .map_err(|e| format!("初始化自定义代理失败: {}", e))?;
            if let Some(np) = merge_no_proxy(None, &cfg.no_proxy) {
                proxy = proxy.no_proxy(Some(np));
            }
            let via = format!("自定义代理 {}", redact_proxy_url(&normalized));
            Ok((builder.proxy(proxy), via))
        }
        ProxyMode::System => {
            let sys = detect_system_proxy();
            let merged_np = merge_no_proxy(sys.no_proxy.as_deref(), &cfg.no_proxy);

            let mut b = builder;
            if let (Some(h), Some(hs)) = (&sys.http, &sys.https) {
                if h == hs {
                    let mut p = Proxy::all(h)
                        .map_err(|e| format!("初始化系统代理失败: {}", e))?;
                    if let Some(np) = merged_np {
                        p = p.no_proxy(Some(np));
                    }
                    b = b.proxy(p);
                } else {
                    let mut ph = Proxy::http(h)
                        .map_err(|e| format!("初始化系统 HTTP 代理失败: {}", e))?;
                    let mut phs = Proxy::https(hs)
                        .map_err(|e| format!("初始化系统 HTTPS 代理失败: {}", e))?;
                    if let Some(np) = merged_np.clone() {
                        ph = ph.no_proxy(Some(np));
                    }
                    if let Some(np) = merged_np {
                        phs = phs.no_proxy(Some(np));
                    }
                    b = b.proxy(ph).proxy(phs);
                }
                return Ok((b, format!("系统代理（{}）", sys.summary)));
            }

            if sys.http.is_some() || sys.https.is_some() {
                if let Some(h) = sys.http.as_deref().or(sys.socks.as_deref()) {
                    let mut ph = Proxy::http(h)
                        .map_err(|e| format!("初始化系统 HTTP 代理失败: {}", e))?;
                    if let Some(np) = merged_np.clone() {
                        ph = ph.no_proxy(Some(np));
                    }
                    b = b.proxy(ph);
                }
                if let Some(hs) = sys.https.as_deref().or(sys.socks.as_deref()) {
                    let mut phs = Proxy::https(hs)
                        .map_err(|e| format!("初始化系统 HTTPS 代理失败: {}", e))?;
                    if let Some(np) = merged_np {
                        phs = phs.no_proxy(Some(np));
                    }
                    b = b.proxy(phs);
                }
                return Ok((b, format!("系统代理（{}）", sys.summary)));
            }

            if let Some(s) = &sys.socks {
                let mut ps = Proxy::all(s)
                    .map_err(|e| format!("初始化系统 SOCKS 代理失败: {}", e))?;
                if let Some(np) = merged_np {
                    ps = ps.no_proxy(Some(np));
                }
                return Ok((b.proxy(ps), format!("系统代理（{}）", sys.summary)));
            }

            // No explicit system proxy detected — leave reqwest's built-in system-proxy fallback active
            Ok((b, "系统代理（未检测到代理，将直连）".to_string()))
        }
    }
}

/// Build a `reqwest::Client` configured according to the user's proxy settings for a given feature.
pub fn build_client_for_feature(
    db: &DbState,
    feature: ProxyFeature,
    configure: impl FnOnce(ClientBuilder) -> ClientBuilder,
) -> Result<Client, String> {
    let cfg = load_proxy_config(db)?;
    let use_proxy = cfg.is_enabled_for(feature);
    let base = configure(Client::builder());
    let (builder, _via) = apply_proxy_to_builder(base, &cfg, use_proxy)?;
    builder
        .build()
        .map_err(|e| format!("初始化 HTTP 客户端失败: {}", e))
}

#[tauri::command]
pub fn get_system_proxy_info() -> SystemProxyInfoDto {
    detect_system_proxy()
}

#[tauri::command]
pub async fn test_proxy_connection(
    db: State<'_, DbState>,
    target_url: Option<String>,
) -> Result<ProxyTestResultDto, String> {
    let cfg = load_proxy_config(&db)?;
    let url = target_url
        .as_deref()
        .map(str::trim)
        .filter(|s| !s.is_empty())
        .unwrap_or("https://api.github.com")
        .to_string();

    if !(url.starts_with("http://") || url.starts_with("https://")) {
        return Err("测试目标地址必须以 http:// 或 https:// 开头".to_string());
    }

    let base = Client::builder()
        .connect_timeout(Duration::from_secs(10))
        .timeout(Duration::from_secs(15));
    let use_proxy = cfg.mode != ProxyMode::Off;
    let (builder, via) = apply_proxy_to_builder(base, &cfg, use_proxy)?;
    let client = builder
        .build()
        .map_err(|e| format!("初始化测试客户端失败: {}", e))?;

    let started = Instant::now();
    let resp = client
        .get(&url)
        .header(reqwest::header::USER_AGENT, "toeic-go-proxy-test")
        .send()
        .await
        .map_err(|e| format!("连接测试失败（{}）：{}", via, e))?;

    let latency_ms = started.elapsed().as_millis() as u64;
    let status_code = resp.status().as_u16();
    let message = format!(
        "连通正常 · {} · HTTP {} · {} ms",
        via, status_code, latency_ms
    );

    Ok(ProxyTestResultDto {
        ok: true,
        status_code,
        latency_ms,
        via,
        message,
    })
}

#[cfg(test)]
mod tests {
    use super::*;

    #[test]
    fn normalize_proxy_urls() {
        assert_eq!(
            normalize_proxy_url("127.0.0.1:7890").unwrap(),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            normalize_proxy_url("  http://127.0.0.1:7890  ").unwrap(),
            "http://127.0.0.1:7890"
        );
        assert_eq!(
            normalize_proxy_url("socks5://127.0.0.1:7891").unwrap(),
            "socks5://127.0.0.1:7891"
        );
        assert_eq!(
            normalize_proxy_url("socks5h://user:pass@127.0.0.1:1080").unwrap(),
            "socks5h://user:pass@127.0.0.1:1080"
        );
        assert!(normalize_proxy_url("").is_err());
        assert!(normalize_proxy_url("ftp://127.0.0.1:21").is_err());
    }

    #[test]
    fn redact_credentials_in_proxy_url() {
        assert_eq!(
            redact_proxy_url("http://alice:secret123@127.0.0.1:7890"),
            "http://***@127.0.0.1:7890"
        );
        assert_eq!(
            redact_proxy_url("socks5://127.0.0.1:7890"),
            "socks5://127.0.0.1:7890"
        );
    }

    #[test]
    fn normalize_no_proxy_handles_wildcards_and_semicolons() {
        let cleaned =
            normalize_no_proxy_list("localhost;127.*;*.local;*zhihu.com;192.168.*;<local>;10.0.1.*");
        assert_eq!(
            cleaned,
            "localhost,127.0.0.0/8,.local,zhihu.com,192.168.0.0/16,10.0.1.0/24"
        );
    }

    #[test]
    fn parse_macos_scutil_sample() {
        let sample = r#"<dictionary> {
  ExceptionsList : <array> {
    0 : localhost
    1 : *.local
    2 : 127.*
  }
  HTTPEnable : 1
  HTTPPort : 7890
  HTTPProxy : 127.0.0.1
  HTTPSEnable : 1
  HTTPSPort : 7890
  HTTPSProxy : 127.0.0.1
  SOCKSEnable : 1
  SOCKSPort : 7891
  SOCKSProxy : 127.0.0.1
}"#;
        let parsed = parse_macos_scutil_output(sample);
        assert_eq!(parsed.http.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(parsed.https.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(parsed.socks.as_deref(), Some("socks5h://127.0.0.1:7891"));
        assert_eq!(parsed.no_proxy.as_deref(), Some("localhost,*.local,127.*"));
    }

    #[test]
    fn parse_windows_registry_formats() {
        let reg_single = r#"
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    127.0.0.1:7890
    ProxyOverride    REG_SZ    localhost;127.*;<local>
"#;
        let p1 = parse_windows_reg_query_output(reg_single);
        assert_eq!(p1.http.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(p1.https.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(p1.no_proxy.as_deref(), Some("localhost;127.*;<local>"));

        let reg_multi = r#"
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Internet Settings
    ProxyEnable    REG_DWORD    0x1
    ProxyServer    REG_SZ    http=127.0.0.1:7890;https=127.0.0.1:7891;socks=127.0.0.1:7892
"#;
        let p2 = parse_windows_reg_query_output(reg_multi);
        assert_eq!(p2.http.as_deref(), Some("http://127.0.0.1:7890"));
        assert_eq!(p2.https.as_deref(), Some("http://127.0.0.1:7891"));
        assert_eq!(p2.socks.as_deref(), Some("socks5h://127.0.0.1:7892"));

        let reg_off = r#"
HKEY_CURRENT_USER\Software\Microsoft\Windows\CurrentVersion\Internet Settings
    ProxyEnable    REG_DWORD    0x0
    ProxyServer    REG_SZ    127.0.0.1:7890
"#;
        let p3 = parse_windows_reg_query_output(reg_off);
        assert!(p3.http.is_none());
        assert!(p3.https.is_none());
    }

    #[test]
    fn feature_proxy_switches_are_independent() {
        let cfg = ProxyConfig {
            mode: ProxyMode::Custom,
            custom_url: "http://127.0.0.1:7890".to_string(),
            no_proxy: "localhost,127.0.0.1".to_string(),
            use_for_ai: false,
            use_for_gist: true,
            use_for_resources: false,
        };
        assert!(!cfg.is_enabled_for(ProxyFeature::Ai));
        assert!(cfg.is_enabled_for(ProxyFeature::Gist));
        assert!(!cfg.is_enabled_for(ProxyFeature::Resources));

        let (b_ai, via_ai) =
            apply_proxy_to_builder(Client::builder(), &cfg, cfg.is_enabled_for(ProxyFeature::Ai))
                .unwrap();
        assert!(via_ai.contains("直连"));
        assert!(b_ai.build().is_ok());

        let (b_gist, via_gist) = apply_proxy_to_builder(
            Client::builder(),
            &cfg,
            cfg.is_enabled_for(ProxyFeature::Gist),
        )
        .unwrap();
        assert!(via_gist.contains("127.0.0.1:7890"));
        assert!(b_gist.build().is_ok());
    }
}
