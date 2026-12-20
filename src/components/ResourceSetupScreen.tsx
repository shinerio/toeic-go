import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import {
  Download,
  FolderArchive,
  Globe,
  Loader2,
  RefreshCw,
  Upload,
} from "lucide-react";
import { api } from "../lib/api";
import { isIOS, useIsMobileLayout } from "../lib/platform";
import type { InboxZipDto, ResourceStatusDto } from "../lib/types";

interface ResourceSetupScreenProps {
  status: ResourceStatusDto;
  onImported: () => Promise<void>;
}

function fmtSize(bytes: number): string {
  if (bytes >= 1024 * 1024) return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
  if (bytes >= 1024) return `${Math.round(bytes / 1024)} KB`;
  return `${bytes} B`;
}

export function ResourceSetupScreen({
  status,
  onImported,
}: ResourceSetupScreenProps) {
  const isMobile = useIsMobileLayout();
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  // Mobile / iOS inbox scan + URL download
  const [inboxZips, setInboxZips] = useState<InboxZipDto[]>([]);
  const [scanning, setScanning] = useState(false);
  const [zipUrl, setZipUrl] = useState("");
  const [dlProgress, setDlProgress] = useState<{
    downloaded: number;
    total: number | null;
  } | null>(null);

  const scanInbox = useCallback(async () => {
    setScanning(true);
    try {
      const list = await api.listInboxZips();
      setInboxZips(list);
    } catch {
      // ignore
    } finally {
      setScanning(false);
    }
  }, []);

  useEffect(() => {
    if (isIOS || isMobile) {
      void scanInbox();
    }
  }, [isMobile, scanInbox]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<{ downloaded_bytes: number; total_bytes: number | null }>(
      "resources:download-progress",
      (ev) => {
        setDlProgress({
          downloaded: ev.payload.downloaded_bytes,
          total: ev.payload.total_bytes,
        });
      }
    ).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const runImport = async (zipPath: string) => {
    setImporting(true);
    setError(null);
    setDlProgress(null);
    setInfo("正在校验并解压素材包，请稍候…");
    try {
      const next = await api.importResourcesZip(zipPath);
      setInfo(
        `导入成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}`
      );
      await onImported();
    } catch (e) {
      setError(String(e));
      setInfo(null);
    } finally {
      setImporting(false);
    }
  };

  const runUrlImport = async () => {
    const trimmed = zipUrl.trim();
    if (!trimmed) return;
    setImporting(true);
    setError(null);
    setDlProgress({ downloaded: 0, total: null });
    setInfo("正在下载素材包…");
    try {
      const next = await api.importResourcesFromUrl(trimmed);
      setDlProgress(null);
      setInfo(
        `导入成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}`
      );
      await onImported();
    } catch (e) {
      setError(String(e));
      setInfo(null);
      setDlProgress(null);
    } finally {
      setImporting(false);
    }
  };

  const handlePick = async () => {
    setError(null);
    try {
      const chosen = await api.pickResourcesZip();
      if (chosen) {
        await runImport(chosen);
      }
    } catch (e) {
      setError(String(e));
    }
  };

  useEffect(() => {
    if (isIOS) return;
    let unlisten: (() => void) | undefined;
    void getCurrentWebview()
      .onDragDropEvent((event) => {
        if (event.payload.type === "over") {
          setDragging(true);
        } else if (event.payload.type === "drop") {
          setDragging(false);
          const zip = event.payload.paths.find((p) =>
            p.toLowerCase().endsWith(".zip")
          );
          if (zip) {
            void runImport(zip);
          } else {
            setError("请拖入 .zip 格式的素材包（如 resources.zip）");
          }
        } else {
          setDragging(false);
        }
      })
      .then((fn) => {
        unlisten = fn;
      })
      .catch(() => {});
    return () => unlisten?.();
  }, []);

  const dlPct =
    dlProgress && dlProgress.total && dlProgress.total > 0
      ? Math.min(100, Math.round((dlProgress.downloaded / dlProgress.total) * 100))
      : null;

  return (
    <div className="safe-bottom flex h-full w-full items-start justify-center overflow-y-auto p-4 text-[var(--text-primary)] sm:items-center sm:p-6">
      <div className="glass-panel my-auto w-full max-w-lg space-y-5 rounded-2xl border border-[var(--border-strong)] p-5 sm:p-7">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
            <FolderArchive size={20} />
          </div>
          <div>
            <h1 className="text-[17px] font-semibold tracking-tight sm:text-[18px]">
              欢迎使用 TOEIC Go
            </h1>
            <p className="text-[12px] text-[var(--text-secondary)] sm:text-[12.5px]">
              尚未检测到离线素材包（resources/bank.db）
            </p>
          </div>
        </div>

        {importing ? (
          <div className="rounded-xl border border-dashed border-[var(--border-strong)] bg-[var(--bg-canvas)] p-6 text-center">
            <div className="flex flex-col items-center gap-2.5 py-2">
              <Loader2 size={24} className="animate-spin text-[var(--text-secondary)]" />
              <div className="text-[13.5px] font-medium">
                {dlProgress
                  ? dlPct !== null
                    ? `正在下载素材包… ${dlPct}% (${fmtSize(dlProgress.downloaded)} / ${fmtSize(dlProgress.total!)})`
                    : `正在下载素材包… ${fmtSize(dlProgress.downloaded)}`
                  : info ?? "正在校验并解压…"}
              </div>
              {dlPct !== null && (
                <div className="mt-1 h-1.5 w-full max-w-xs overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                  <div
                    style={{ width: `${dlPct}%`, backgroundColor: "var(--accent-bg)" }}
                    className="h-full rounded-full transition-[width] duration-200"
                  />
                </div>
              )}
              <p className="text-[11.5px] text-[var(--text-muted)]">
                解压期间请保持 App 处于前台，勿锁屏
              </p>
            </div>
          </div>
        ) : isIOS || isMobile ? (
          <div className="space-y-4">
            {/* Method 1: iPhone Files App / AirDrop Inbox */}
            <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
              <div className="flex items-center justify-between gap-2">
                <span className="text-[13px] font-semibold">
                  方式 1：通过「文件」App / AirDrop 导入
                </span>
                <button
                  type="button"
                  onClick={() => void scanInbox()}
                  disabled={scanning}
                  className="btn-press inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)]"
                >
                  <RefreshCw size={12} className={scanning ? "animate-spin" : ""} />
                  <span>刷新扫描</span>
                </button>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                将 <span className="font-mono-num">resources-full.zip</span> 或{" "}
                <span className="font-mono-num">resources-reading.zip</span> 放入 iPhone「文件 → 我的 iPhone → TOEIC Go」文件夹后，点右上角刷新即可一键导入。
              </p>

              {inboxZips.length > 0 ? (
                <div className="space-y-2 pt-1">
                  {inboxZips.map((z) => (
                    <div
                      key={z.path}
                      className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-2"
                    >
                      <div className="min-w-0">
                        <div className="truncate text-[12.5px] font-medium">{z.name}</div>
                        <div className="font-mono-num text-[11px] text-[var(--text-muted)]">
                          {fmtSize(z.size_bytes)}
                        </div>
                      </div>
                      <button
                        type="button"
                        onClick={() => void runImport(z.path)}
                        style={{
                          backgroundColor: "var(--accent-bg)",
                          color: "var(--accent-fg)",
                        }}
                        className="btn-press shrink-0 rounded-lg px-3 py-1.5 text-[12px] font-semibold"
                      >
                        导入
                      </button>
                    </div>
                  ))}
                </div>
              ) : (
                <div className="rounded-lg border border-dashed border-[var(--border-subtle)] py-3 text-center text-[11.5px] text-[var(--text-muted)]">
                  暂未在 TOEIC Go 文件夹中发现 .zip 素材包
                </div>
              )}
            </div>

            {/* Method 2: LAN / Direct URL download */}
            <div className="space-y-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4">
              <div className="flex items-center gap-1.5 text-[13px] font-semibold">
                <Globe size={14} />
                <span>方式 2：局域网 / URL 直链下载</span>
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                可在同一 Wi-Fi 下的 Mac 终端运行{" "}
                <span className="font-mono-num">python3 -m http.server 8080</span> 共享素材包，再在此填入链接直接下载解压。
              </p>
              <div className="flex flex-col gap-2 sm:flex-row">
                <input
                  type="url"
                  value={zipUrl}
                  onChange={(e) => setZipUrl(e.target.value)}
                  placeholder="http://192.168.x.x:8080/resources-full.zip"
                  className="min-w-0 flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
                />
                <button
                  type="button"
                  disabled={!zipUrl.trim()}
                  onClick={() => void runUrlImport()}
                  style={{
                    backgroundColor: "var(--accent-bg)",
                    color: "var(--accent-fg)",
                  }}
                  className="btn-press inline-flex shrink-0 items-center justify-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold disabled:opacity-45"
                >
                  <Download size={14} />
                  <span>下载导入</span>
                </button>
              </div>
            </div>
          </div>
        ) : (
          <div
            style={{
              borderColor: dragging ? "var(--text-primary)" : "var(--border-strong)",
              backgroundColor: dragging ? "var(--bg-elevated)" : "var(--bg-canvas)",
            }}
            className="rounded-xl border border-dashed p-6 text-center transition-colors"
          >
            <div className="space-y-3">
              <div className="text-[13.5px] font-medium">
                将 <span className="font-mono-num">resources-full.zip</span> 或{" "}
                <span className="font-mono-num">resources-reading.zip</span> 拖拽到此处，或点击下方按钮选择
              </div>
              <p className="text-[12px] leading-relaxed text-[var(--text-muted)]">
                支持导入「听力+阅读完整包」或「仅阅读轻量包」（后续也可在设置中随时热切换）。导入不会影响个人数据{" "}
                <span className="font-mono-num">data/user.db</span>。
              </p>
              <button
                onClick={() => void handlePick()}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90"
              >
                <Upload size={14} />
                <span>选择 resources.zip 导入</span>
              </button>
            </div>
          </div>
        )}

        {error && (
          <div className="rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--wrong-fg)]">
            {error}
          </div>
        )}

        {!isIOS && (
          <div className="space-y-1 rounded-lg bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[11.5px] text-[var(--text-muted)]">
            <div>目标素材目录</div>
            <div className="selectable-text font-mono-num break-all text-[var(--text-secondary)]">
              {status.resources_dir}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
