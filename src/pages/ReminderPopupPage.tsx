import { useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Clock, Play, X } from "lucide-react";
import { api } from "../lib/api";
import type { ActivePopupPayload } from "../lib/types";

export function ReminderPopupPage() {
  const [payload, setPayload] = useState<ActivePopupPayload | null>(null);

  useEffect(() => {
    void api.getSettings().then((s) => {
      document.documentElement.setAttribute("data-theme", s.theme || "dark");
    });
    void api.getActiveReminderPopup().then(setPayload);
    let unlisten: (() => void) | undefined;
    void listen<ActivePopupPayload>("reminder:popup-refresh", (ev) => {
      setPayload(ev.payload);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const done = payload?.today_done ?? 0;
  const goal = Math.max(1, payload?.daily_goal ?? 20);
  const pct = Math.min(100, Math.round((done / goal) * 100));
  const preferWrong = payload?.prefer_wrong ?? true;
  const qCount = payload?.question_count ?? 5;
  const parts =
    payload?.target_parts && payload.target_parts.length > 0
      ? payload.target_parts
      : payload?.target_part
        ? [payload.target_part]
        : [];
  const partLabel =
    parts.length > 1
      ? `Part ${parts.join("+")} 混合`
      : parts.length === 1
        ? `Part ${parts[0]}`
        : "综合";

  const trigger = (action: "start" | "snooze" | "skip") => {
    void api.handleReminderAction(action);
  };

  return (
    <div className="app-glass-shell h-screen w-screen overflow-hidden rounded-xl text-[var(--text-primary)]">
      <div
        style={{
          borderColor: "var(--border-strong)",
        }}
        className="glass-panel flex h-full w-full overflow-hidden rounded-xl border"
      >
        {/* Left 3px accent strip: Amber for wrong-book priority, crisp white for new drills */}
        <div
          style={{
            backgroundColor: preferWrong ? "var(--guess-fg)" : "var(--accent-bg)",
          }}
          className="w-1 shrink-0"
        />

        <div className="flex flex-1 flex-col justify-between px-4 py-3">
          <div>
            <div className="flex items-center justify-between">
              <span className="text-[11.5px] font-medium text-[var(--text-secondary)]">
                TOEIC 碎片刷题 · {preferWrong ? "错题优先" : "新题速刷"}
              </span>
              <button
                onClick={() => trigger("skip")}
                className="flex h-5 w-5 items-center justify-center rounded text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                title="跳过本次"
              >
                <X size={13} />
              </button>
            </div>

            <div className="mt-1.5 text-[14.5px] font-semibold tracking-tight">
              该做 {qCount} 道 {partLabel} 啦（约 2 分钟）
            </div>

            <div className="mt-2.5 flex items-center gap-2.5 text-[11.5px] text-[var(--text-secondary)]">
              <span className="font-mono-num shrink-0">
                今日 {done} / {goal}
              </span>
              <div className="h-1.5 flex-1 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  style={{
                    width: `${pct}%`,
                    backgroundColor: pct >= 100 ? "var(--correct-fg)" : "var(--accent-bg)",
                  }}
                  className="h-full rounded-full"
                />
              </div>
            </div>
          </div>

          <div className="flex items-center gap-2 pt-2">
            <button
              onClick={() => trigger("start")}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="btn-press flex flex-1 items-center justify-center gap-1.5 rounded-lg py-1.5 text-[12.5px] font-semibold hover:opacity-90"
            >
              <Play size={12} />
              <span>立刻开始</span>
            </button>
            <button
              onClick={() => trigger("snooze")}
              className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <Clock size={12} />
              <span>10 分钟后</span>
            </button>
            <button
              onClick={() => trigger("skip")}
              className="btn-press rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[12px] text-[var(--text-muted)] hover:text-[var(--text-primary)]"
            >
              跳过
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
