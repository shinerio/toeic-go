import { useEffect, useState } from "react";

/**
 * Lightweight runtime OS detection for sharing a single frontend bundle
 * cleanly across Windows (WebView2), macOS (WKWebView), and iOS (WKWebView).
 */

const ua = typeof navigator !== "undefined" ? navigator.userAgent || "" : "";
const plat = typeof navigator !== "undefined" ? navigator.platform || "" : "";
const maxTouch =
  typeof navigator !== "undefined" ? navigator.maxTouchPoints || 0 : 0;

export const isIOS: boolean =
  /iPhone|iPad|iPod/i.test(ua) ||
  /iPhone|iPad|iPod/i.test(plat) ||
  (plat === "MacIntel" && maxTouch > 1);

export const isMacDesktop: boolean =
  !isIOS && /Mac/i.test(plat || ua);

export const isAppleWebKit: boolean = isIOS || isMacDesktop;

/** Backward-compatible alias used by macOS desktop components (true only on macOS desktop). */
export const isMac: boolean = isMacDesktop;

export const isDesktop: boolean = !isIOS;

/**
 * Tauri 2 custom URI scheme base URL:
 * - Windows WebView2 serves registered scheme `toeicres` at `http://toeicres.localhost/...`
 * - macOS & iOS WKWebView serve registered scheme `toeicres` at `toeicres://localhost/...`
 */
export const TOEICRES_BASE: string = isAppleWebKit
  ? "toeicres://localhost"
  : "http://toeicres.localhost";

export const MOD_KEY_LABEL: string = isMacDesktop ? "⌘" : "Ctrl";
export const OS_NAME: string = isIOS ? "iOS" : isMacDesktop ? "macOS" : "Windows";
export const TRAY_NAME: string = isMacDesktop ? "顶部菜单栏" : "系统托盘";

/**
 * Reactive viewport hook: returns true on iPhone / compact mobile screens (< 768px)
 * or whenever running inside the iOS iPhone app.
 */
export function useIsMobileLayout(): boolean {
  const [compact, setCompact] = useState<boolean>(() => {
    if (isIOS) return true;
    if (typeof window === "undefined") return false;
    return window.innerWidth < 768;
  });

  useEffect(() => {
    if (isIOS || typeof window === "undefined") return;
    const mq = window.matchMedia("(max-width: 767px)");
    const update = () => setCompact(mq.matches);
    update();
    mq.addEventListener("change", update);
    return () => mq.removeEventListener("change", update);
  }, []);

  return compact;
}
