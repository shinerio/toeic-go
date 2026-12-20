import { useEffect, useState } from "react";
import { getCurrentWindow } from "@tauri-apps/api/window";
import { Copy, Minus, Search, Square, X } from "lucide-react";
import { isIOS, isMacDesktop, MOD_KEY_LABEL, useIsMobileLayout } from "../lib/platform";

interface TitleBarProps {
  contextLabel?: string;
  showCommandTrigger?: boolean;
  onOpenCommandPalette?: () => void;
}

export function TitleBar({
  contextLabel,
  showCommandTrigger = true,
  onOpenCommandPalette,
}: TitleBarProps) {
  const isMobile = useIsMobileLayout();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => {
    if (isIOS) return;
    let unlisten: (() => void) | undefined;
    try {
      const win = getCurrentWindow();
      void win.isMaximized().then(setMaximized).catch(() => {});
      void win
        .onResized(() => {
          void win.isMaximized().then(setMaximized).catch(() => {});
        })
        .then((fn) => {
          unlisten = fn;
        })
        .catch(() => {});
    } catch {
      // Non-Tauri browser preview
    }
    return () => unlisten?.();
  }, []);

  if (isMobile) {
    return (
      <div
        style={{ borderBottom: "1px solid var(--border-subtle)" }}
        className="glass-chrome safe-top safe-x shrink-0 select-none"
      >
        <div className="flex h-11 items-center justify-between px-3.5">
          <div className="flex min-w-0 items-center gap-2 text-[13px] text-[var(--text-secondary)]">
            <span
              style={{
                backgroundColor: "var(--accent-bg)",
                color: "var(--accent-fg)",
              }}
              className="flex h-5 w-5 shrink-0 items-center justify-center rounded-[6px] text-[11px] font-bold"
            >
              T
            </span>
            <span className="font-semibold tracking-tight text-[var(--text-primary)]">
              TOEIC Go
            </span>
            {contextLabel && (
              <>
                <span className="text-[var(--text-muted)]">/</span>
                <span className="truncate text-[12px] text-[var(--text-muted)]">
                  {contextLabel}
                </span>
              </>
            )}
          </div>

          {showCommandTrigger && onOpenCommandPalette && (
            <button
              type="button"
              onClick={onOpenCommandPalette}
              aria-label="快速搜索与跳转"
              className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] text-[var(--text-secondary)]"
            >
              <Search size={14} />
            </button>
          )}
        </div>
      </div>
    );
  }

  const handleMinimize = () => {
    try {
      void getCurrentWindow().minimize();
    } catch {
      // ignore
    }
  };

  const handleToggleMaximize = () => {
    try {
      const win = getCurrentWindow();
      void win.toggleMaximize().then(() => win.isMaximized().then(setMaximized));
    } catch {
      // ignore
    }
  };

  const handleClose = () => {
    try {
      void getCurrentWindow().close();
    } catch {
      // ignore
    }
  };

  const handleStartDrag = (e: React.MouseEvent<HTMLDivElement>) => {
    if (e.button !== 0) return;
    if ((e.target as HTMLElement).closest("button")) return;
    if (e.detail === 2) {
      handleToggleMaximize();
      return;
    }
    try {
      void getCurrentWindow().startDragging();
    } catch {
      // ignore
    }
  };

  return (
    <div
      data-tauri-drag-region
      onMouseDown={handleStartDrag}
      style={{
        borderBottom: "1px solid var(--border-subtle)",
      }}
      className={`glass-chrome flex shrink-0 select-none items-center justify-between ${
        isMacDesktop ? "h-[38px] pl-[78px] pr-3" : "h-9 pl-3 pr-0"
      }`}
    >
      {/* Left app monogram + context */}
      <div
        data-tauri-drag-region
        className="flex min-w-0 items-center gap-2 text-[12px] text-[var(--text-secondary)]"
      >
        <span
          style={{
            backgroundColor: "var(--accent-bg)",
            color: "var(--accent-fg)",
          }}
          className="flex h-[18px] w-[18px] shrink-0 items-center justify-center rounded-[5px] text-[10.5px] font-bold"
        >
          T
        </span>
        <span className="font-semibold tracking-tight text-[var(--text-primary)]">
          TOEIC Go
        </span>
        {contextLabel && (
          <>
            <span className="text-[var(--text-muted)]">/</span>
            <span className="truncate text-[11.5px] text-[var(--text-muted)]">
              {contextLabel}
            </span>
          </>
        )}
      </div>

      {/* Center Command Palette Trigger */}
      {showCommandTrigger && onOpenCommandPalette && (
        <button
          type="button"
          onClick={onOpenCommandPalette}
          className="btn-press flex h-6 w-[260px] items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 text-[11.5px] text-[var(--text-muted)] backdrop-blur-md hover:border-[var(--border-strong)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-secondary)]"
        >
          <span className="flex items-center gap-1.5 truncate">
            <Search size={11.5} />
            <span>快速跳转套卷、功能或备份…</span>
          </span>
          <span className="font-mono-num shrink-0 rounded bg-[var(--bg-subtle)] px-1 py-0.5 text-[10px] leading-none text-[var(--text-muted)]">
            {MOD_KEY_LABEL} K
          </span>
        </button>
      )}

      {/* Right window controls: Windows renders custom buttons; macOS uses native Overlay traffic lights on left */}
      {isMacDesktop ? (
        <div data-tauri-drag-region className="h-full w-16 shrink-0" />
      ) : (
        <div className="flex h-full items-center">
          <button
            type="button"
            onClick={handleMinimize}
            title="最小化"
            className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <Minus size={13} strokeWidth={1.7} />
          </button>
          <button
            type="button"
            onClick={handleToggleMaximize}
            title={maximized ? "还原" : "最大化"}
            className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            {maximized ? (
              <Copy size={11.5} strokeWidth={1.7} />
            ) : (
              <Square size={11} strokeWidth={1.7} />
            )}
          </button>
          <button
            type="button"
            onClick={handleClose}
            title="关闭（若已开启托盘则隐藏至右下角）"
            className="flex h-full w-11 items-center justify-center text-[var(--text-secondary)] transition-colors hover:bg-[#dc2626] hover:text-white"
          >
            <X size={14} strokeWidth={1.7} />
          </button>
        </div>
      )}
    </div>
  );
}
