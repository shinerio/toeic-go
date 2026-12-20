import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  Award,
  CheckCircle2,
  Clock,
  Headphones,
  Info,
  Play,
  RotateCcw,
  XCircle,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type {
  MockAbortResultDto,
  MockReportDto,
  MockSessionSummaryDto,
  MockSpec,
  TestProgress,
} from "../lib/types";

interface MockExamPageProps {
  showListening: boolean;
  initialReport: MockReportDto | null;
  initialAbortResult: MockAbortResultDto | null;
  onClearInitialReport: () => void;
  onClearInitialAbortResult: () => void;
  onOpenMockRunner: (sessionId: string) => void;
  onOpenReviewSession: (sessionId: string) => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} 分 ${s} 秒`;
}

export function MockExamPage({
  showListening,
  initialReport,
  initialAbortResult,
  onClearInitialReport,
  onClearInitialAbortResult,
  onOpenMockRunner,
  onOpenReviewSession,
}: MockExamPageProps) {
  const [sessions, setSessions] = useState<MockSessionSummaryDto[]>([]);
  const [allTests, setAllTests] = useState<TestProgress[]>([]);
  const [selectedReadTest, setSelectedReadTest] = useState(1);
  const [selectedListenTest, setSelectedListenTest] = useState(1);
  const [selectedComboTest, setSelectedComboTest] = useState(1);
  const [report, setReport] = useState<MockReportDto | null>(initialReport);
  const [abortResult, setAbortResult] = useState<MockAbortResultDto | null>(initialAbortResult);
  const [abortFilter, setAbortFilter] = useState<"all" | "wrong" | "correct">("all");
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [list, tests] = await Promise.all([
      api.listMockSessions(),
      api.listTestsProgress(),
    ]);
    setSessions(list);
    setAllTests(tests);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (initialReport) {
      setReport(initialReport);
      setAbortResult(null);
    }
  }, [initialReport]);

  useEffect(() => {
    if (initialAbortResult) {
      setAbortResult(initialAbortResult);
      setAbortFilter("all");
      setReport(null);
    }
  }, [initialAbortResult]);

  const readingTests = allTests.filter((t) => t.reading_total >= 50).map((t) => t.test_no);
  const listeningTests = allTests.filter((t) => t.listening_total >= 50).map((t) => t.test_no);
  const comboTests = allTests
    .filter((t) => t.listening_total >= 50 && t.reading_total >= 50)
    .map((t) => t.test_no);

  const handleStart = async (spec: MockSpec, testNo?: number | null) => {
    setBusy(true);
    try {
      const sid = await api.startMockSession(spec, testNo ?? null);
      onOpenMockRunner(sid);
    } finally {
      setBusy(false);
    }
  };

  const handleViewReport = async (sid: string) => {
    const rep = await api.getMockReport(sid);
    setReport(rep);
  };

  const handleReviewWrong = async (sid: string) => {
    setBusy(true);
    try {
      const reviewSid = await api.startSessionWrongReview(sid);
      onOpenReviewSession(reviewSid);
    } catch (e) {
      alert(String(e));
    } finally {
      setBusy(false);
    }
  };

  // ---------- Ephemeral Force-Exit Answered-Only Result View ----------
  if (abortResult) {
    const filteredItems = abortResult.answered_items.filter((it) => {
      if (abortFilter === "wrong") return !it.is_correct;
      if (abortFilter === "correct") return it.is_correct;
      return true;
    });

    return (
      <div className="h-full overflow-y-auto px-4 py-4 sm:px-8 sm:py-7">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <button
              onClick={() => {
                setAbortResult(null);
                onClearInitialAbortResult();
                void load();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={14} />
              <span>返回模考中心</span>
            </button>

            <span className="inline-flex items-center gap-1.5 rounded-lg border border-[var(--guess-border)] bg-[var(--guess-bg)] px-3 py-1 text-[12px] font-medium text-[var(--guess-fg)]">
              <Info size={13} />
              <span>强制退出临时结果 · 未记录成绩、未入错题库、未留进度</span>
            </span>
          </div>

          {/* Summary Card */}
          <div className="surface-card rounded-2xl p-6">
            <div className="text-[12.5px] text-[var(--text-secondary)]">
              {abortResult.title}（已强制退出 · 仅统计已作答题目）
            </div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">已作答题数</div>
                <div className="font-mono-num mt-1 text-3xl font-bold">
                  {abortResult.answered_count}
                </div>
                <div className="font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                  本卷共 {abortResult.total_questions} 题
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">已作答正确率</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold">
                  {abortResult.accuracy_pct}%
                </div>
                <div className="font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                  仅按已答 {abortResult.answered_count} 题计算
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">答对 / 答错</div>
                <div className="font-mono-num mt-1 flex items-baseline gap-2 text-2xl font-semibold">
                  <span className="text-[var(--correct-fg)]">{abortResult.correct_count}</span>
                  <span className="text-[14px] text-[var(--text-muted)]">/</span>
                  <span className="text-[var(--wrong-fg)]">{abortResult.wrong_count}</span>
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">不写入错题库</div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">本轮耗时</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold">
                  {formatDuration(abortResult.elapsed_total_sec)}
                </div>
              </div>
            </div>
          </div>

          {/* Per-Part Breakdown for Answered Questions Only */}
          {abortResult.part_breakdown.length > 0 && (
            <div className="surface-card rounded-2xl p-6">
              <h3 className="text-[15px] font-semibold">已作答分 Part 表现</h3>
              <div className="mt-4 space-y-2.5">
                {abortResult.part_breakdown.map((p) => {
                  const acc = p.answered > 0 ? Math.round((p.correct / p.answered) * 100) : 0;
                  return (
                    <div
                      key={p.part}
                      className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-3"
                    >
                      <div className="flex items-center gap-3">
                        <span className="font-mono-num text-[14px] font-semibold">
                          Part {p.part}
                        </span>
                        <span className="font-mono-num text-[12.5px] text-[var(--text-secondary)]">
                          已答 {p.answered} 题 · 对 {p.correct} 题 ({acc}%)
                        </span>
                      </div>
                      <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
                        均耗 {p.avg_sec}s（红线 {p.redline_sec}s）
                      </span>
                    </div>
                  );
                })}
              </div>
            </div>
          )}

          {/* Answered Question Details */}
          <div className="surface-card rounded-2xl p-6">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <h3 className="text-[15px] font-semibold">
                已作答题目对错明细（{abortResult.answered_items.length} 题）
              </h3>
              <div className="flex items-center gap-1.5">
                {(
                  [
                    { id: "all", label: `全部 (${abortResult.answered_items.length})` },
                    { id: "wrong", label: `答错 (${abortResult.wrong_count})` },
                    { id: "correct", label: `答对 (${abortResult.correct_count})` },
                  ] as const
                ).map((tab) => (
                  <button
                    key={tab.id}
                    onClick={() => setAbortFilter(tab.id)}
                    style={{
                      backgroundColor:
                        abortFilter === tab.id ? "var(--accent-bg)" : "var(--bg-subtle)",
                      color:
                        abortFilter === tab.id ? "var(--accent-fg)" : "var(--text-secondary)",
                    }}
                    className="rounded-lg px-2.5 py-1 text-[12px] font-medium"
                  >
                    {tab.label}
                  </button>
                ))}
              </div>
            </div>

            {filteredItems.length === 0 ? (
              <div className="py-8 text-center text-[13px] text-[var(--text-muted)]">
                当前筛选下没有题目
              </div>
            ) : (
              <div className="mt-4 space-y-2">
                {filteredItems.map((it) => (
                  <div
                    key={it.question_id}
                    className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2.5 text-[12.5px]"
                  >
                    <div className="flex flex-wrap items-center gap-2">
                      <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                        第 {it.index} 题 · P{it.part} · Q{it.q_no}
                      </span>
                      {it.category && (
                        <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-secondary)]">
                          {it.category}
                        </span>
                      )}
                    </div>

                    <div className="flex items-center gap-3">
                      <span className="font-mono-num text-[var(--text-secondary)]">
                        你的答案{" "}
                        <strong
                          style={{
                            color: it.is_correct ? "var(--correct-fg)" : "var(--wrong-fg)",
                          }}
                        >
                          {it.chosen}
                        </strong>
                        {!it.is_correct && (
                          <>
                            {" "}
                            · 正解{" "}
                            <strong className="text-[var(--correct-fg)]">
                              {it.correct_answer}
                            </strong>
                          </>
                        )}
                      </span>
                      <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                        {it.elapsed_sec}s
                      </span>
                      {it.is_correct ? (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--correct-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--correct-fg)]">
                          <CheckCircle2 size={11} />
                          <span>正确</span>
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 rounded bg-[var(--wrong-bg)] px-2 py-0.5 text-[11px] font-medium text-[var(--wrong-fg)]">
                          <XCircle size={11} />
                          <span>错误</span>
                        </span>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}
          </div>
        </div>
      </div>
    );
  }

  // ---------- Diagnostic Report View ----------
  if (report) {
    const isCombo =
      report.listening_score_est !== null && report.reading_score_est !== null;
    const isListenOnly =
      report.listening_score_est !== null && report.reading_score_est === null;
    const scoreTitle = isCombo
      ? "托业总预估分 (10–990)"
      : isListenOnly
        ? "听力预估分 (5–495)"
        : "阅读预估分 (5–495)";

    return (
      <div className="h-full overflow-y-auto px-4 py-4 sm:px-8 sm:py-7">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <button
              onClick={() => {
                setReport(null);
                onClearInitialReport();
                void load();
              }}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
            >
              <ArrowLeft size={14} />
              <span>返回模考中心</span>
            </button>

            {report.wrong_count > 0 && (
              <button
                disabled={busy}
                onClick={() => void handleReviewWrong(report.session_id)}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold"
              >
                <span>一键复盘本卷 {report.wrong_count} 道错题</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>

          {/* Score Hero */}
          <div className="surface-card rounded-2xl p-6">
            <div className="text-[12.5px] text-[var(--text-secondary)]">{report.title}</div>
            <div className="mt-4 grid grid-cols-2 gap-3 sm:grid-cols-4 sm:gap-4">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">{scoreTitle}</div>
                <div className="font-mono-num mt-1 text-3xl font-bold">{report.score_est}</div>
                <div className="font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                  {isCombo
                    ? `听力 ${report.listening_score_est} + 阅读 ${report.reading_score_est}`
                    : `参考区间 ${report.score_range}`}
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">正确率</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold">
                  {report.accuracy_pct}%
                </div>
                <div className="font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                  对 {report.correct_count} / {report.total_questions} 题
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">错题已入库</div>
                <div
                  style={{ color: report.wrong_count > 0 ? "var(--wrong-fg)" : "var(--correct-fg)" }}
                  className="font-mono-num mt-1 text-2xl font-semibold"
                >
                  {report.wrong_count} 题
                </div>
                <div className="text-[11.5px] text-[var(--text-secondary)]">
                  含未答 {report.total_questions - report.answered_count} 题
                </div>
              </div>
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">实际耗时</div>
                <div className="font-mono-num mt-1 text-2xl font-semibold">
                  {formatDuration(report.elapsed_total_sec)}
                </div>
              </div>
            </div>
          </div>

          {/* Time Redline Diagnosis */}
          <div className="surface-card rounded-2xl p-6">
            <div>
              <h3 className="text-[15px] font-semibold">分 Part 正确率与单题耗时诊断</h3>
              <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                参考节奏红线：P1 ≤ 20s · P2 ≤ 18s · P3/P4 ≤ 25s · P5 ≤ 25s · P6 ≤ 35s · P7 ≤ 55s
              </p>
            </div>

            <div className="mt-4 space-y-3">
              {report.part_breakdown.map((p) => {
                const acc = p.total > 0 ? Math.round((p.correct / p.total) * 100) : 0;
                const ratio = Math.min(100, Math.round((p.avg_sec / (p.redline_sec * 1.5)) * 100));
                return (
                  <div
                    key={p.part}
                    className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-4"
                  >
                    <div className="flex items-center justify-between">
                      <div className="flex items-center gap-2.5">
                        <span className="font-mono-num text-[14px] font-semibold">
                          Part {p.part}
                        </span>
                        <span className="font-mono-num text-[12.5px] text-[var(--text-secondary)]">
                          正确 {p.correct}/{p.total} ({acc}%)
                        </span>
                      </div>

                      <div className="flex items-center gap-2 text-[12.5px]">
                        <span className="font-mono-num">
                          均耗 {p.avg_sec}s / 红线 {p.redline_sec}s
                        </span>
                        {p.over_redline ? (
                          <span className="flex items-center gap-1 rounded-md bg-[var(--wrong-bg)] px-2 py-0.5 text-[11.5px] text-[var(--wrong-fg)]">
                            <AlertCircle size={12} />
                            <span>超时</span>
                          </span>
                        ) : (
                          <span className="flex items-center gap-1 rounded-md bg-[var(--correct-bg)] px-2 py-0.5 text-[11.5px] text-[var(--correct-fg)]">
                            <CheckCircle2 size={12} />
                            <span>节奏达标</span>
                          </span>
                        )}
                      </div>
                    </div>

                    <div className="mt-2.5 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                      <div
                        style={{
                          width: `${ratio}%`,
                          backgroundColor: p.over_redline
                            ? "var(--wrong-fg)"
                            : "var(--correct-fg)",
                        }}
                        className="h-full rounded-full"
                      />
                    </div>
                  </div>
                );
              })}
            </div>
          </div>
        </div>
      </div>
    );
  }

  // ---------- Mock Launcher View ----------
  const unfinished = sessions.filter((s) => s.status !== "completed");
  const completed = sessions.filter((s) => s.status === "completed");

  return (
    <div className="h-full overflow-y-auto px-4 py-4 sm:px-8 sm:py-7">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">全真与迷你模考</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
            考中不判分 · 倒计时归零自动交卷 · 退出支持「保存进度续考」或「强制退出（仅看已答结果，不留记录）」
          </p>
        </div>

        {/* Unfinished Resumable Mocks */}
        {unfinished.length > 0 && (
          <div className="space-y-2.5">
            <div className="text-[12.5px] font-medium text-[var(--guess-fg)]">
              未完成模考（支持断点续考）
            </div>
            {unfinished.map((m) => (
              <div
                key={m.id}
                style={{ borderColor: "var(--guess-border)" }}
                className="surface-card flex items-center justify-between rounded-xl px-4 py-3.5"
              >
                <div>
                  <div className="text-[14px] font-medium">{m.title}</div>
                  <div className="font-mono-num mt-0.5 text-[12px] text-[var(--text-secondary)]">
                    已答 {m.answered_count}/{m.total_count} 题 · 剩余{" "}
                    {Math.floor((m.remaining_ms ?? 0) / 60000)} 分钟
                  </div>
                </div>
                <button
                  onClick={() => onOpenMockRunner(m.id)}
                  style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                  className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold"
                >
                  <RotateCcw size={13} />
                  <span>继续作答</span>
                </button>
              </div>
            ))}
          </div>
        )}

        {/* Listening + Full 200-Q Exam Cards (only shown when Listening pack is active) */}
        {showListening && listeningTests.length > 0 && (
          <div className="grid grid-cols-2 gap-4">
            {/* 45 min Full Listening Mock */}
            <div className="surface-card surface-card-hover flex flex-col justify-between rounded-2xl p-5">
              <div>
                <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <Headphones size={14} />
                  <span>45 分钟 · 100 题标准听力考场</span>
                </div>
                <h2 className="mt-2 text-[17px] font-semibold">全真听力模考</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  完整模拟 Part 1 (6题) + Part 2 (25题) + Part 3 (39题) + Part 4 (30题)，考中严格隐藏原文，交卷出 5–495 听力估分。
                </p>
                <div className="mt-4">
                  <div className="mb-1.5 text-[12px] text-[var(--text-muted)]">
                    选择听力套卷（共 {listeningTests.length} 套）：
                  </div>
                  <div className="grid grid-cols-6 gap-1.5">
                    {listeningTests.map((n) => (
                      <button
                        key={n}
                        onClick={() => setSelectedListenTest(n)}
                        style={{
                          backgroundColor:
                            selectedListenTest === n ? "var(--accent-bg)" : "var(--bg-subtle)",
                          color:
                            selectedListenTest === n
                              ? "var(--accent-fg)"
                              : "var(--text-secondary)",
                        }}
                        className="font-mono-num rounded-lg py-1.5 text-[12px] font-medium"
                      >
                        T{String(n).padStart(2, "0")}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                disabled={busy}
                onClick={() => void handleStart("listening_full", selectedListenTest)}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-[13.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
              >
                <Headphones size={14} />
                <span>开始 Test {String(selectedListenTest).padStart(2, "0")} 听力模考</span>
              </button>
            </div>

            {/* 120 min Full 200-Q TOEIC Exam */}
            <div className="surface-card surface-card-hover flex flex-col justify-between rounded-2xl p-5">
              <div>
                <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                  <Award size={14} />
                  <span>听力 45 分钟 + 阅读 75 分钟 · 两段独立计时</span>
                </div>
                <h2 className="mt-2 text-[17px] font-semibold">听读全真联考 (990 分制)</h2>
                <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                  严格模拟正式托业两段独立考场：先完成 45 分钟听力（结束自动锁定不可回改），再切入 75 分钟阅读并配考场节点报时，交卷换算 10–990 总估分。
                </p>
                <div className="mt-4">
                  <div className="mb-1.5 text-[12px] text-[var(--text-muted)]">
                    选择完整听读套卷（Test 01–10）：
                  </div>
                  <div className="grid grid-cols-5 gap-1.5">
                    {comboTests.map((n) => (
                      <button
                        key={n}
                        onClick={() => setSelectedComboTest(n)}
                        style={{
                          backgroundColor:
                            selectedComboTest === n ? "var(--accent-bg)" : "var(--bg-subtle)",
                          color:
                            selectedComboTest === n
                              ? "var(--accent-fg)"
                              : "var(--text-secondary)",
                        }}
                        className="font-mono-num rounded-lg py-1.5 text-[12px] font-medium"
                      >
                        T{String(n).padStart(2, "0")}
                      </button>
                    ))}
                  </div>
                </div>
              </div>

              <button
                disabled={busy || comboTests.length === 0}
                onClick={() => void handleStart("full_exam", selectedComboTest)}
                className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2.5 text-[13.5px] font-semibold transition-colors hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] disabled:opacity-50"
              >
                <Award size={14} />
                <span>开始 Test {String(selectedComboTest).padStart(2, "0")} 200 题联考</span>
              </button>
            </div>
          </div>
        )}

        {/* Reading Full + Mini Spec Cards */}
        <div className="grid grid-cols-2 gap-4">
          {/* Full Reading Mock */}
          <div className="surface-card surface-card-hover flex flex-col justify-between rounded-2xl p-5">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <Clock size={14} />
                <span>75 分钟 · 100 题标准阅读考场</span>
              </div>
              <h2 className="mt-2 text-[17px] font-semibold">全真阅读模考</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                完整按套模拟（Part 5 30 题 + Part 6 16 题 + Part 7 54 题），精准训练 75 分钟体能与时间分配。
              </p>

              <div className="mt-4">
                <div className="mb-1.5 text-[12px] text-[var(--text-muted)]">
                  选择阅读试卷（共 {readingTests.length} 套）：
                </div>
                <div className="grid max-h-36 grid-cols-6 gap-1.5 overflow-y-auto pr-1">
                  {readingTests.map((n) => (
                    <button
                      key={n}
                      onClick={() => setSelectedReadTest(n)}
                      style={{
                        backgroundColor:
                          selectedReadTest === n ? "var(--accent-bg)" : "var(--bg-subtle)",
                        color:
                          selectedReadTest === n ? "var(--accent-fg)" : "var(--text-secondary)",
                      }}
                      className="font-mono-num rounded-lg py-1.5 text-[12px] font-medium"
                    >
                      T{String(n).padStart(2, "0")}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            <button
              disabled={busy}
              onClick={() => void handleStart("full", selectedReadTest)}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-[13.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Play size={14} />
              <span>开始 Test {String(selectedReadTest).padStart(2, "0")} 阅读模考</span>
            </button>
          </div>

          {/* Mini Mock */}
          <div className="surface-card surface-card-hover flex flex-col justify-between rounded-2xl p-5">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <Zap size={14} />
                <span>碎片整块时间 · 按真题比例随机抽卷</span>
              </div>
              <h2 className="mt-2 text-[17px] font-semibold">迷你限时模考</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                {showListening
                  ? "支持 15 分钟迷你听力（25 题：P1–4 全覆盖）与 25 分钟迷你阅读（约 33 题），均输出 5–495 估分与错题复盘。"
                  : "专为工作日晚上设计的 1/3 缩微考场（Part 5 10 题 + Part 6 1 篇 + Part 7 约 19 题），同样出 5–495 估分与各 Part 单题耗时红线。"}
              </p>
              <ul className="mt-4 space-y-1.5 text-[12.5px] text-[var(--text-secondary)]">
                <li>• 15–25 分钟无负担跑完一轮带压节奏训练</li>
                <li>• 交卷自动同步全部错题至错题库</li>
                <li>• 支持一键进入本卷错题逐题精讲</li>
              </ul>
            </div>

            <div className={`mt-5 grid gap-2 ${showListening ? "grid-cols-2" : "grid-cols-1"}`}>
              {showListening && (
                <button
                  disabled={busy}
                  onClick={() => void handleStart("mini_listening")}
                  className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2.5 text-[13px] font-semibold transition-colors hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] disabled:opacity-50"
                >
                  <Headphones size={14} />
                  <span>15 分钟迷你听力</span>
                </button>
              )}
              <button
                disabled={busy}
                onClick={() => void handleStart("mini")}
                className="flex items-center justify-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2.5 text-[13px] font-semibold transition-colors hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] disabled:opacity-50"
              >
                <Zap size={14} />
                <span>25 分钟迷你阅读</span>
              </button>
            </div>
          </div>
        </div>

        {/* Completed History */}
        {completed.length > 0 && (
          <div className="space-y-2.5">
            <h3 className="text-[14px] font-semibold">历次模考成绩</h3>
            <div className="space-y-2">
              {completed.map((m) => (
                <div
                  key={m.id}
                  className="surface-card surface-card-hover flex items-center justify-between rounded-xl px-4 py-3"
                >
                  <div>
                    <div className="text-[13.5px] font-medium">{m.title}</div>
                    <div className="font-mono-num mt-0.5 text-[12px] text-[var(--text-muted)]">
                      完成时间 {m.finished_at?.replace("T", " ") ?? "-"}
                    </div>
                  </div>
                  <div className="flex items-center gap-4">
                    <div className="text-right">
                      <div className="font-mono-num text-[17px] font-bold">
                        {m.score_est ?? "-"}{" "}
                        <span className="text-[11px] font-normal text-[var(--text-muted)]">分</span>
                      </div>
                    </div>
                    <button
                      onClick={() => void handleViewReport(m.id)}
                      className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                    >
                      查看报告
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
