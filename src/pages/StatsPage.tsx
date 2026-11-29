import { useEffect, useState } from "react";
import { AlertCircle, ArrowRight, CheckCircle2, Flame, Target } from "lucide-react";
import { api } from "../lib/api";
import type { DashboardStatsDto } from "../lib/types";

interface StatsPageProps {
  onDrillWeakCategory: (part: number, category: string) => Promise<void>;
  onOpenMockReport: (sessionId: string) => Promise<void>;
}

export function StatsPage({
  onDrillWeakCategory,
  onOpenMockReport,
}: StatsPageProps) {
  const [stats, setStats] = useState<DashboardStatsDto | null>(null);
  const [loading, setLoading] = useState(true);

  useEffect(() => {
    api
      .getDashboardStats()
      .then(setStats)
      .finally(() => setLoading(false));
  }, []);

  if (loading || !stats) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        正在汇总学习数据…
      </div>
    );
  }

  const maxDaily = Math.max(
    stats.daily_goal,
    ...stats.daily_14d.map((d) => d.done),
    1
  );
  const wrongTotal = stats.wrong_unmastered + stats.wrong_mastered;
  const wrongRate = wrongTotal > 0 ? Math.round((stats.wrong_mastered / wrongTotal) * 100) : 0;
  const vocabTotal = stats.vocab_unmastered + stats.vocab_mastered;
  const vocabRate = vocabTotal > 0 ? Math.round((stats.vocab_mastered / vocabTotal) * 100) : 0;

  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">统计看板与弱项诊断</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
            追踪每日坚持度、各 Part 答题速度红线与薄弱语法/阅读考点
          </p>
        </div>

        {/* Top KPI Cards */}
        <div className="grid grid-cols-4 gap-3.5">
          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>累计作答</span>
              <Target size={14} />
            </div>
            <div className="font-mono-num mt-2 text-2xl font-semibold">
              {stats.total_attempts}
            </div>
            <div className="font-mono-num mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              覆盖 {stats.unique_answered} 题
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center justify-between text-[12px] text-[var(--text-secondary)]">
              <span>综合正确率</span>
              <Flame size={14} />
            </div>
            <div className="font-mono-num mt-2 text-2xl font-semibold">
              {stats.overall_accuracy_pct}%
            </div>
            <div className="font-mono-num mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              今日 {stats.today_done} / {stats.daily_goal} 题
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="text-[12px] text-[var(--text-secondary)]">错题掌握率</div>
            <div className="font-mono-num mt-2 text-2xl font-semibold">{wrongRate}%</div>
            <div className="font-mono-num mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              已掌握 {stats.wrong_mastered} · 未掌握 {stats.wrong_unmastered}
            </div>
          </div>

          <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="text-[12px] text-[var(--text-secondary)]">陌生词掌握率</div>
            <div className="font-mono-num mt-2 text-2xl font-semibold">{vocabRate}%</div>
            <div className="font-mono-num mt-0.5 text-[11.5px] text-[var(--text-muted)]">
              已掌握 {stats.vocab_mastered} · 未掌握 {stats.vocab_unmastered}
            </div>
          </div>
        </div>

        {/* 14-Day Activity Bar Chart */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <h2 className="text-[14.5px] font-semibold">近 14 天刷题量</h2>
            <span className="font-mono-num text-[12px] text-[var(--text-muted)]">
              每日目标：{stats.daily_goal} 题（绿柱 = 已达标）
            </span>
          </div>
          <div className="mt-5 flex h-36 items-end gap-2">
            {stats.daily_14d.map((d) => {
              const hPct = Math.max(d.done > 0 ? 8 : 2, Math.round((d.done / maxDaily) * 100));
              const hitGoal = d.done >= d.goal && d.goal > 0;
              return (
                <div key={d.date} className="flex flex-1 flex-col items-center gap-1.5">
                  <span className="font-mono-num text-[10.5px] text-[var(--text-muted)]">
                    {d.done > 0 ? d.done : ""}
                  </span>
                  <div className="flex h-24 w-full items-end">
                    <div
                      title={`${d.date}: ${d.done} 题`}
                      style={{
                        height: `${hPct}%`,
                        backgroundColor:
                          d.done === 0
                            ? "var(--bg-subtle)"
                            : hitGoal
                              ? "var(--correct-fg)"
                              : "var(--accent-bg)",
                      }}
                      className="w-full rounded-t-md transition-all"
                    />
                  </div>
                  <span className="font-mono-num text-[10px] text-[var(--text-muted)]">
                    {d.date.slice(5)}
                  </span>
                </div>
              );
            })}
          </div>
        </div>

        {/* Per-Part Accuracy & Speed Redline */}
        <div
          className={
            stats.part_stats.length > 3 ? "grid grid-cols-4 gap-3.5" : "grid grid-cols-3 gap-3.5"
          }
        >
          {stats.part_stats.map((p) => {
            const acc = p.answered > 0 ? Math.round((p.correct / p.answered) * 100) : 0;
            return (
              <div
                key={p.part}
                className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4"
              >
                <div className="flex items-center justify-between">
                  <span className="font-mono-num text-[14px] font-semibold">Part {p.part}</span>
                  {p.answered > 0 &&
                    (p.over_redline ? (
                      <span className="flex items-center gap-1 rounded bg-[var(--wrong-bg)] px-1.5 py-0.5 text-[11px] text-[var(--wrong-fg)]">
                        <AlertCircle size={11} />
                        <span>超红线</span>
                      </span>
                    ) : (
                      <span className="flex items-center gap-1 rounded bg-[var(--correct-bg)] px-1.5 py-0.5 text-[11px] text-[var(--correct-fg)]">
                        <CheckCircle2 size={11} />
                        <span>达标</span>
                      </span>
                    ))}
                </div>
                <div className="font-mono-num mt-2 text-2xl font-semibold">{acc}%</div>
                <div className="font-mono-num mt-1 text-[12px] text-[var(--text-secondary)]">
                  作答 {p.answered} 次 · 均耗 {p.avg_sec}s (红线 {p.redline_sec}s)
                </div>
              </div>
            );
          })}
        </div>

        {/* Weak Categories */}
        <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-[14.5px] font-semibold">考点薄弱度排行</h2>
              <p className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                正确率 &lt; 60% 且作答 ≥ 3 次自动标红为弱项，点击右侧直接专项刷题
              </p>
            </div>
          </div>

          {stats.weak_categories.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              暂无作答记录，刷几道题后这里会自动定位你的弱项考点
            </div>
          ) : (
            <div className="mt-4 space-y-2">
              {stats.weak_categories.slice(0, 12).map((c) => (
                <div
                  key={`${c.part}-${c.category}`}
                  className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11.5px] text-[var(--text-secondary)]">
                      P{c.part}
                    </span>
                    <span className="truncate text-[13.5px] font-medium">{c.category}</span>
                    {c.is_weak && (
                      <span className="rounded bg-[var(--wrong-bg)] px-1.5 py-0.5 text-[11px] font-medium text-[var(--wrong-fg)]">
                        弱项
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-4">
                    <span className="font-mono-num text-[12.5px] text-[var(--text-secondary)]">
                      {c.correct}/{c.attempts} ({c.accuracy_pct}%)
                    </span>
                    <button
                      onClick={() => void onDrillWeakCategory(c.part, c.category)}
                      className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
                    >
                      <span>专项突破</span>
                      <ArrowRight size={12} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* Recent Mock Exams */}
        {stats.recent_mocks.length > 0 && (
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <h2 className="text-[14.5px] font-semibold">最近模考估分走势</h2>
            <div className="mt-3 space-y-2">
              {stats.recent_mocks.map((m) => (
                <div
                  key={m.id}
                  className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5"
                >
                  <div>
                    <div className="text-[13px] font-medium">{m.title}</div>
                    <div className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                      {m.finished_at?.replace("T", " ")}
                    </div>
                  </div>
                  <div className="flex items-center gap-3">
                    <span className="font-mono-num text-[15px] font-bold">
                      {m.score_est ?? "-"} 分
                    </span>
                    <button
                      onClick={() => void onOpenMockReport(m.id)}
                      className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      诊断报告
                    </button>
                  </div>
                </div>
              ))}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
