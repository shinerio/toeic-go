import { useEffect, useState } from "react";
import { ArrowRight, BookMarked, Flame, Headphones, Play, RotateCcw, Target } from "lucide-react";
import type { AppOverview, CategoryStat, TestProgress } from "../lib/types";

interface HomePageProps {
  overview: AppOverview | null;
  tests: TestProgress[];
  categories: CategoryStat[];
  showListening: boolean;
  onStartSet: (
    testNo: number,
    part: number | null,
    onlyUnattempted: boolean,
    section?: "listening" | "reading" | "all" | null
  ) => Promise<void>;
  onStartDrill: (part: number, category: string | null, count: number) => Promise<void>;
  onOpenSession: (sessionId: string) => void;
  onStartWrongReview: () => Promise<void>;
}

const LISTENING_DRILL_PARTS = [
  { p: 1, title: "Part 1 · 照片描述", sub: "实景照片 · 盲听四选一" },
  { p: 2, title: "Part 2 · 问句应答", sub: "盲听三选一 · 高频反应" },
  { p: 3, title: "Part 3 · 简短对话", sub: "整篇不拆散 · 含图表题" },
  { p: 4, title: "Part 4 · 简短独白", sub: "整篇不拆散 · 含图表题" },
] as const;

const READING_DRILL_PARTS = [
  { p: 5, title: "Part 5 · 词法单句", sub: "极速键盘流" },
  { p: 6, title: "Part 6 · 篇章填空", sub: "整篇不拆散" },
  { p: 7, title: "Part 7 · 阅读理解", sub: "文本 + 原书页图" },
] as const;

export function HomePage({
  overview,
  tests,
  categories,
  showListening,
  onStartSet,
  onStartDrill,
  onOpenSession,
  onStartWrongReview,
}: HomePageProps) {
  const [tab, setTab] = useState<"set" | "drill">("set");
  const [setSeries, setSetSeries] = useState<"all" | "listening" | "classic" | "four" | "mock">("all");
  const [drillPart, setDrillPart] = useState<number>(5);
  const [drillCategory, setDrillCategory] = useState<string>("");
  const [drillCount, setDrillCount] = useState<number>(10);
  const [busy, setBusy] = useState(false);

  // If user switches to Reading-Only mode while a listening Part was selected, reset to Part 5
  useEffect(() => {
    if (!showListening && drillPart <= 4) {
      setDrillPart(5);
      setDrillCategory("");
    }
    if (!showListening && setSeries === "listening") {
      setSetSeries("all");
    }
  }, [showListening, drillPart, setSeries]);

  // In Reading-Only view, hide pure-listening tests (e.g. Test 25)
  const visibleTests = showListening ? tests : tests.filter((t) => t.reading_total > 0);
  const partCategories = categories.filter((c) => c.part === drillPart);
  const maxTestNo = visibleTests.reduce((m, t) => Math.max(m, t.test_no), 10);

  const filteredTests = visibleTests.filter((t) => {
    if (setSeries === "listening") return t.listening_total > 0;
    if (setSeries === "classic") return t.test_no <= 10;
    if (setSeries === "four") return t.test_no >= 11 && t.test_no <= 14;
    if (setSeries === "mock") return t.test_no >= 15 && t.test_no <= 24;
    return true;
  });

  const testSeriesBadge = (t: TestProgress): string => {
    if (t.test_no <= 10) return showListening && t.listening_total > 0 ? "经典听读" : "经典真题";
    if (t.test_no <= 14) return "全真四套";
    if (t.test_no <= 24) return "全真模拟";
    return "ETS 2026 听力";
  };

  const runAction = async (fn: () => Promise<void>) => {
    setBusy(true);
    try {
      await fn();
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-4 py-4 sm:px-8 sm:py-7">
      <div className="mx-auto max-w-5xl space-y-6">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">
              {showListening ? "听读备考工作台" : "阅读备考工作台"}
            </h1>
            <p style={{ color: "var(--text-secondary)" }} className="mt-1 text-[13.5px]">
              {showListening
                ? "TOEIC 听力 (Part 1–4) + 阅读 (Part 5–7) 离线便携版 · 盲听隐藏原文 · 点击即显原文并重播"
                : "TOEIC 阅读真题 + 扩展专项题库 · 离线便携版 · 支持键盘流与原书页图对照"}
            </p>
          </div>
          {overview?.active_session_id && (
            <button
              onClick={() => onOpenSession(overview.active_session_id!)}
              style={{
                backgroundColor: "var(--accent-bg)",
                color: "var(--accent-fg)",
              }}
              className="flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-medium transition-opacity hover:opacity-90"
            >
              <RotateCcw size={14} />
              <span>继续：{overview.active_session_title}</span>
            </button>
          )}
        </div>

        {/* Summary Metric Cards */}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-3 sm:gap-3.5">
          <div className="surface-card rounded-xl p-4">
            <div className="flex items-center justify-between text-[12.5px] text-[var(--text-secondary)]">
              <span>今日完成</span>
              <Flame
                size={15}
                strokeWidth={1.6}
                style={{
                  color:
                    (overview?.today_done ?? 0) >= (overview?.daily_goal ?? 20)
                      ? "var(--correct-fg)"
                      : undefined,
                }}
              />
            </div>
            <div className="font-mono-num mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold">{overview?.today_done ?? 0}</span>
              <span className="text-[13px] text-[var(--text-muted)]">
                / {overview?.daily_goal ?? 20} 题
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                style={{
                  width: `${Math.min(100, Math.round(((overview?.today_done ?? 0) / Math.max(1, overview?.daily_goal ?? 20)) * 100))}%`,
                  backgroundColor:
                    (overview?.today_done ?? 0) >= (overview?.daily_goal ?? 20)
                      ? "var(--correct-fg)"
                      : "var(--accent-bg)",
                }}
                className="h-full rounded-full transition-[width] duration-300"
              />
            </div>
          </div>

          <div className="surface-card rounded-xl p-4">
            <div className="flex items-center justify-between text-[12.5px] text-[var(--text-secondary)]">
              <span>题库进度</span>
              <Target size={15} strokeWidth={1.6} />
            </div>
            <div className="font-mono-num mt-2 flex items-baseline gap-1.5">
              <span className="text-2xl font-semibold">{overview?.answered_unique ?? 0}</span>
              <span className="text-[13px] text-[var(--text-muted)]">
                / {overview?.total_questions ?? 1000} 题
              </span>
            </div>
            <div className="mt-2.5 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                style={{
                  width: `${Math.min(100, Math.round(((overview?.answered_unique ?? 0) / Math.max(1, overview?.total_questions ?? 1000)) * 100))}%`,
                  backgroundColor: "var(--accent-bg)",
                }}
                className="h-full rounded-full transition-[width] duration-300"
              />
            </div>
          </div>

          <div className="surface-card flex items-center justify-between rounded-xl p-4">
            <div>
              <div className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-secondary)]">
                <BookMarked size={14} strokeWidth={1.6} />
                <span>待巩固错题</span>
              </div>
              <div className="font-mono-num mt-2 flex items-baseline gap-2">
                <span
                  style={{
                    color:
                      (overview?.wrong_ready_review ?? 0) > 0
                        ? "var(--guess-fg)"
                        : "var(--text-primary)",
                  }}
                  className="text-2xl font-semibold"
                >
                  {overview?.wrong_ready_review ?? 0}
                </span>
                <span className="text-[12px] text-[var(--text-muted)]">
                  未掌握 {overview?.wrong_unmastered ?? 0}
                </span>
              </div>
            </div>
            {(overview?.wrong_unmastered ?? 0) > 0 && (
              <button
                disabled={busy}
                onClick={() => runAction(onStartWrongReview)}
                className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12.5px] font-medium hover:border-[var(--text-secondary)]"
              >
                <span>立刻复盘</span>
                <ArrowRight size={13} />
              </button>
            )}
          </div>
        </div>

        {/* Mode Switcher */}
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
          <button
            onClick={() => setTab("set")}
            style={{
              backgroundColor: tab === "set" ? "var(--accent-bg)" : "var(--bg-surface)",
              color: tab === "set" ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
            className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] font-medium transition-colors"
          >
            按套刷题 (Test 01 – {String(maxTestNo).padStart(2, "0")})
          </button>
          <button
            onClick={() => setTab("drill")}
            style={{
              backgroundColor: tab === "drill" ? "var(--accent-bg)" : "var(--bg-surface)",
              color: tab === "drill" ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
            className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] font-medium transition-colors"
          >
            专项刷题 ({showListening ? "Part 1–7 / 考点" : "按 Part / 考点"})
          </button>
        </div>

        {/* Set Mode Grid */}
        {tab === "set" ? (
          <div className="space-y-3.5">
            {visibleTests.length > 10 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {(
                  [
                    { id: "all", label: `全部套卷 (${visibleTests.length})` },
                    ...(showListening
                      ? [
                          {
                            id: "listening" as const,
                            label: `含听力套卷 (${visibleTests.filter((t) => t.listening_total > 0).length})`,
                          },
                        ]
                      : []),
                    { id: "classic", label: "经典真题 (T01–10)" },
                    { id: "four", label: "全真四套 (T11–14)" },
                    { id: "mock", label: "全真模拟 (T15–24)" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => setSetSeries(opt.id)}
                    style={{
                      backgroundColor:
                        setSeries === opt.id ? "var(--accent-bg)" : "var(--bg-surface)",
                      color:
                        setSeries === opt.id ? "var(--accent-fg)" : "var(--text-secondary)",
                    }}
                    className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-[12px] font-medium transition-colors"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            )}

            <div className="grid grid-cols-2 gap-3.5">
              {filteredTests.map((t) => {
                const effTotal = showListening ? t.total : t.reading_total;
                const effDone = showListening ? t.done : t.reading_done;
                const pct = Math.round((effDone / Math.max(1, effTotal)) * 100);
                const acc = t.done > 0 ? Math.round((t.correct / t.done) * 100) : null;
                const hasL = showListening && t.listening_total > 0;
                const hasR = t.reading_total > 0;

                return (
                  <div
                    key={t.test_no}
                    className="surface-card surface-card-hover group rounded-xl p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2">
                        <span className="font-mono-num text-[15px] font-semibold">
                          Test {String(t.test_no).padStart(2, "0")}
                        </span>
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]">
                          {testSeriesBadge(t)}
                        </span>
                        <span className="font-mono-num text-[12px] text-[var(--text-muted)]">
                          {effDone} / {effTotal}
                        </span>
                      </div>
                      {acc !== null && (
                        <span
                          style={{
                            color: acc >= 75 ? "var(--correct-fg)" : "var(--text-secondary)",
                          }}
                          className="font-mono-num text-[12px]"
                        >
                          正确率 {acc}%
                        </span>
                      )}
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        style={{
                          width: `${pct}%`,
                          backgroundColor: pct === 100 ? "var(--correct-fg)" : "var(--accent-bg)",
                        }}
                        className="h-full rounded-full transition-[width] duration-300"
                      />
                    </div>

                    {/* Listening Row */}
                    {hasL && (
                      <div className="mt-3 flex flex-wrap items-center justify-between gap-1.5">
                        <div className="flex flex-wrap items-center gap-1">
                          {[
                            { p: 1, done: t.part1_done, total: 6 },
                            { p: 2, done: t.part2_done, total: 25 },
                            { p: 3, done: t.part3_done, total: 39 },
                            { p: 4, done: t.part4_done, total: 30 },
                          ].map((btn) => {
                            const completed = btn.done >= btn.total;
                            const started = btn.done > 0 && !completed;
                            return (
                              <button
                                key={btn.p}
                                disabled={busy}
                                onClick={() => runAction(() => onStartSet(t.test_no, btn.p, true))}
                                style={
                                  completed
                                    ? {
                                        backgroundColor: "var(--correct-bg)",
                                        borderColor: "var(--correct-border)",
                                        color: "var(--correct-fg)",
                                      }
                                    : started
                                      ? {
                                          backgroundColor: "var(--bg-elevated)",
                                          borderColor: "var(--border-strong)",
                                          color: "var(--text-primary)",
                                        }
                                      : undefined
                                }
                                className="btn-press font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                              >
                                P{btn.p} {btn.done}/{btn.total}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAction(() => onStartSet(t.test_no, null, true, "listening"))
                          }
                          className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
                        >
                          <Headphones size={11} />
                          <span>听力全套</span>
                        </button>
                      </div>
                    )}

                    {/* Reading Row */}
                    {hasR && (
                      <div className="mt-2.5 flex flex-wrap items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          {[
                            { p: 5, done: t.part5_done, total: 30 },
                            { p: 6, done: t.part6_done, total: 16 },
                            { p: 7, done: t.part7_done, total: 54 },
                          ].map((btn) => {
                            const completed = btn.done >= btn.total;
                            const started = btn.done > 0 && !completed;
                            return (
                              <button
                                key={btn.p}
                                disabled={busy}
                                onClick={() => runAction(() => onStartSet(t.test_no, btn.p, true))}
                                style={
                                  completed
                                    ? {
                                        backgroundColor: "var(--correct-bg)",
                                        borderColor: "var(--correct-border)",
                                        color: "var(--correct-fg)",
                                      }
                                    : started
                                      ? {
                                          backgroundColor: "var(--bg-elevated)",
                                          borderColor: "var(--border-strong)",
                                          color: "var(--text-primary)",
                                        }
                                      : undefined
                                }
                                className="btn-press font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11px] text-[var(--text-muted)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                              >
                                P{btn.p} {btn.done}/{btn.total}
                              </button>
                            );
                          })}
                        </div>
                        <button
                          disabled={busy}
                          onClick={() =>
                            runAction(() =>
                              onStartSet(t.test_no, null, true, hasL ? "reading" : null)
                            )
                          }
                          className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-medium hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
                        >
                          <Play size={11} />
                          <span>
                            {hasL
                              ? "阅读全套"
                              : effDone > 0 && effDone < effTotal
                                ? "继续"
                                : "整套"}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        ) : (
          /* Drill Mode */
          <div className="surface-card space-y-5 rounded-xl p-5">
            {/* Step 1: Part */}
            <div className="space-y-3">
              <div className="text-[12.5px] font-medium text-[var(--text-secondary)]">
                1. 选择题型 Part
              </div>

              {showListening && (
                <div>
                  <div className="mb-1.5 flex items-center gap-1.5 text-[11.5px] text-[var(--text-muted)]">
                    <Headphones size={12} />
                    <span>听力专项（默认隐藏原文 · 点击即显原文并重播）</span>
                  </div>
                  <div className="grid grid-cols-2 gap-2.5 sm:grid-cols-4">
                    {LISTENING_DRILL_PARTS.map((item) => {
                      const cnt = categories
                        .filter((c) => c.part === item.p)
                        .reduce((s, c) => s + c.total, 0);
                      const active = drillPart === item.p;
                      return (
                        <button
                          key={item.p}
                          onClick={() => {
                            setDrillPart(item.p);
                            setDrillCategory("");
                          }}
                          style={{
                            borderColor: active ? "var(--text-primary)" : "var(--border-subtle)",
                            backgroundColor: active ? "var(--selection-bg)" : "var(--bg-canvas)",
                          }}
                          className="rounded-xl border p-3 text-left transition-colors"
                        >
                          <div className="text-[13.5px] font-medium">{item.title}</div>
                          <div className="mt-1 text-[11.5px] text-[var(--text-muted)]">
                            {cnt} 题 · {item.sub}
                          </div>
                        </button>
                      );
                    })}
                  </div>
                </div>
              )}

              <div>
                {showListening && (
                  <div className="mb-1.5 text-[11.5px] text-[var(--text-muted)]">阅读专项</div>
                )}
                <div className="grid grid-cols-1 gap-2.5 sm:grid-cols-3 sm:gap-3">
                  {READING_DRILL_PARTS.map((item) => {
                    const cnt = categories
                      .filter((c) => c.part === item.p)
                      .reduce((s, c) => s + c.total, 0);
                    const active = drillPart === item.p;
                    return (
                      <button
                        key={item.p}
                        onClick={() => {
                          setDrillPart(item.p);
                          setDrillCategory("");
                        }}
                        style={{
                          borderColor: active ? "var(--text-primary)" : "var(--border-subtle)",
                          backgroundColor: active ? "var(--selection-bg)" : "var(--bg-canvas)",
                        }}
                        className="rounded-xl border p-3.5 text-left transition-colors"
                      >
                        <div className="text-[14px] font-medium">{item.title}</div>
                        <div className="mt-1 text-[12px] text-[var(--text-muted)]">
                          {cnt} 题 · {item.sub}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>
            </div>

            {/* Step 2: Category */}
            <div>
              <div className="mb-2 text-[12.5px] font-medium text-[var(--text-secondary)]">
                2. 按考点筛选（可选）
              </div>
              <div className="flex flex-wrap gap-2">
                <button
                  onClick={() => setDrillCategory("")}
                  style={{
                    backgroundColor: drillCategory === "" ? "var(--accent-bg)" : "var(--bg-subtle)",
                    color: drillCategory === "" ? "var(--accent-fg)" : "var(--text-secondary)",
                  }}
                  className="rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] font-medium transition-colors"
                >
                  全部考点（优先抽未做题）
                </button>
                {partCategories.map((c) => {
                  const active = drillCategory === c.category;
                  const acc = c.done > 0 ? Math.round((c.correct / c.done) * 100) : null;
                  return (
                    <button
                      key={c.category}
                      onClick={() => setDrillCategory(c.category)}
                      style={{
                        backgroundColor: active ? "var(--accent-bg)" : "var(--bg-subtle)",
                        color: active ? "var(--accent-fg)" : "var(--text-secondary)",
                      }}
                      className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] transition-colors"
                    >
                      <span>{c.category}</span>
                      <span className="font-mono-num text-[11px] opacity-75">
                        {c.total}
                        {acc !== null ? ` · ${acc}%` : ""}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>

            {/* Step 3: Count + Launch */}
            <div className="flex flex-wrap items-center justify-between gap-4 border-t border-[var(--border-subtle)] pt-4">
              <div className="flex items-center gap-2">
                <span className="text-[12.5px] text-[var(--text-secondary)]">本局题量：</span>
                {[5, 10, 15, 30].map((n) => (
                  <button
                    key={n}
                    onClick={() => setDrillCount(n)}
                    style={{
                      backgroundColor: drillCount === n ? "var(--accent-bg)" : "var(--bg-subtle)",
                      color: drillCount === n ? "var(--accent-fg)" : "var(--text-secondary)",
                    }}
                    className="font-mono-num rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-[12.5px] font-medium"
                  >
                    {n} 题
                  </button>
                ))}
              </div>

              <button
                disabled={busy}
                onClick={() =>
                  runAction(() => onStartDrill(drillPart, drillCategory || null, drillCount))
                }
                style={{
                  backgroundColor: "var(--accent-bg)",
                  color: "var(--accent-fg)",
                }}
                className="flex items-center gap-2 rounded-lg px-5 py-2 text-[13.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Play size={14} />
                <span>开始专项刷题</span>
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
