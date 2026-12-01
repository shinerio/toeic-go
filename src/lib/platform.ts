/**
 * Lightweight runtime OS detection for sharing a single frontend bundle
 * cleanly across Windows (WebView2) and macOS (WKWebView).
 */

export const isMac: boolean =
  typeof navigator !== "undefined" &&
  /Mac|iPhone|iPad|iPod/i.test(navigator.platform || navigator.userAgent);

/**
 * Tauri 2 custom URI scheme base URL:
 * - Windows WebView2 serves registered scheme `toeicres` at `http://toeicres.localhost/...`
 * - macOS WKWebView serves registered scheme `toeicres` at `toeicres://localhost/...`
 */
export const TOEICRES_BASE: string = isMac
  ? "toeicres://localhost"
  : "http://toeicres.localhost";

export const MOD_KEY_LABEL: string = isMac ? "⌘" : "Ctrl";
export const OS_NAME: string = isMac ? "macOS" : "Windows";
export const TRAY_NAME: string = isMac ? "顶部菜单栏" : "系统托盘";
