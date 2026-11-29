import { useEffect, useState } from "react";
import { getCurrentWebview } from "@tauri-apps/api/webview";
import { FolderArchive, Loader2, Upload } from "lucide-react";
import { api } from "../lib/api";
import type { ResourceStatusDto } from "../lib/types";

interface ResourceSetupScreenProps {
  status: ResourceStatusDto;
  onImported: () => Promise<void>;
}

export function ResourceSetupScreen({
  status,
  onImported,
}: ResourceSetupScreenProps) {
  const [importing, setImporting] = useState(false);
  const [dragging, setDragging] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [info, setInfo] = useState<string | null>(null);

  const runImport = async (zipPath: string) => {
    setImporting(true);
    setError(null);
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
      });
    return () => unlisten?.();
  }, []);

  return (
    <div className="flex h-full w-full items-center justify-center bg-[var(--bg-canvas)] p-6 text-[var(--text-primary)]">
      <div className="w-full max-w-lg space-y-5 rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7">
        <div className="flex items-center gap-3">
          <div className="flex h-11 w-11 items-center justify-center rounded-xl border border-[var(--border-strong)] bg-[var(--bg-elevated)]">
            <FolderArchive size={20} />
          </div>
          <div>
            <h1 className="text-[18px] font-semibold tracking-tight">
              欢迎使用 TOEIC Go
            </h1>
            <p className="text-[12.5px] text-[var(--text-secondary)]">
              当前目录尚未检测到离线素材包（resources/bank.db）
            </p>
          </div>
        </div>

        <div
          style={{
            borderColor: dragging ? "var(--text-primary)" : "var(--border-strong)",
            backgroundColor: dragging ? "var(--bg-elevated)" : "var(--bg-canvas)",
          }}
          className="rounded-xl border border-dashed p-6 text-center transition-colors"
        >
          {importing ? (
            <div className="flex flex-col items-center gap-2.5 py-3">
              <Loader2 size={22} className="animate-spin text-[var(--text-secondary)]" />
              <div className="text-[13px] font-medium">{info ?? "正在导入…"}</div>
            </div>
          ) : (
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
          )}
        </div>

        {error && (
          <div className="rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] px-3.5 py-2.5 text-[12.5px] text-[var(--wrong-fg)]">
            {error}
          </div>
        )}

        <div className="space-y-1 rounded-lg bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[11.5px] text-[var(--text-muted)]">
          <div>目标素材目录</div>
          <div className="selectable-text font-mono-num break-all text-[var(--text-secondary)]">
            {status.resources_dir}
          </div>
        </div>
      </div>
    </div>
  );
}
