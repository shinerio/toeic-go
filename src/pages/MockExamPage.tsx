import { useCallback, useEffect, useState } from "react";
import {
  AlertCircle,
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  Clock,
  Play,
  RotateCcw,
  Zap,
} from "lucide-react";
import { api } from "../lib/api";
import type { MockReportDto, MockSessionSummaryDto } from "../lib/types";

interface MockExamPageProps {
  initialReport: MockReportDto | null;
  onClearInitialReport: () => void;
  onOpenMockRunner: (sessionId: string) => void;
  onOpenReviewSession: (sessionId: string) => void;
}

function formatDuration(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${m} 分 ${s} 秒`;
}

export function MockExamPage({
  initialReport,
  onClearInitialReport,
  onOpenMockRunner,
  onOpenReviewSession,
}: MockExamPageProps) {
  const [sessions, setSessions] = useState<MockSessionSummaryDto[]>([]);
  const [availableTests, setAvailableTests] = useState<number[]>(
    Array.from({ length: 10 }, (_, i) => i + 1)
  );
  const [selectedTest, setSelectedTest] = useState(1);
  const [report, setReport] = useState<MockReportDto | null>(initialReport);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    const [list, tests] = await Promise.all([
      api.listMockSessions(),
      api.listTestsProgress(),
    ]);
    setSessions(list);
    if (tests.length > 0) {
      setAvailableTests(tests.map((t) => t.test_no));
    }
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (initialReport) setReport(initialReport);
  }, [initialReport]);

  const handleStart = async (spec: "full" | "mini") => {
    setBusy(true);
    try {
      const sid = await api.startMockSession(spec, spec === "full" ? selectedTest : null);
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

  // ---------- Diagnostic Report View ----------
  if (report) {
    return (
      <div className="h-full overflow-y-auto px-8 py-7">
        <div className="mx-auto max-w-4xl space-y-6">
          <div className="flex items-center justify-between">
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
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <div className="text-[12.5px] text-[var(--text-secondary)]">{report.title}</div>
            <div className="mt-4 grid grid-cols-4 gap-4">
              <div>
                <div className="text-[12px] text-[var(--text-muted)]">阅读预估分 (5–495)</div>
                <div className="font-mono-num mt-1 text-3xl font-bold">{report.score_est}</div>
                <div className="font-mono-num text-[11.5px] text-[var(--text-secondary)]">
                  参考区间 {report.score_range}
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
          <div className="rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-6">
            <div className="flex items-center justify-between">
              <div>
                <h3 className="text-[15px] font-semibold">分 Part 正确率与单题耗时红线诊断</h3>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  TOEIC 75 分钟阅读节奏红线：Part 5 ≤ 25s · Part 6 ≤ 35s · Part 7 ≤ 55s
                </p>
              </div>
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
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="mx-auto max-w-5xl space-y-6">
        <div>
          <h1 className="text-[22px] font-semibold tracking-tight">全真与迷你模考</h1>
          <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
            考中不判分 · 倒计时归零自动交卷 · 随时可暂停断点续考 · 模考期间定时提醒自动静默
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
                className="flex items-center justify-between rounded-xl border bg-[var(--bg-surface)] px-4 py-3.5"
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

        {/* Two Spec Cards */}
        <div className="grid grid-cols-2 gap-4">
          {/* Full Mock */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <Clock size={14} />
                <span>75 分钟 · 100 题标准考场</span>
              </div>
              <h2 className="mt-2 text-[17px] font-semibold">全真阅读模考</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                完整按套模拟（Part 5 30 题 + Part 6 16 题 + Part 7 54 题），精准训练 75 分钟体能与时间分配。
              </p>

              <div className="mt-4">
                <div className="mb-1.5 text-[12px] text-[var(--text-muted)]">
                  选择试卷（共 {availableTests.length} 套：T01–10 经典真题 · T11–14 全真四套 · T15–24 全真模拟）：
                </div>
                <div className="grid max-h-36 grid-cols-6 gap-1.5 overflow-y-auto pr-1">
                  {availableTests.map((n) => (
                    <button
                      key={n}
                      onClick={() => setSelectedTest(n)}
                      style={{
                        backgroundColor:
                          selectedTest === n ? "var(--accent-bg)" : "var(--bg-subtle)",
                        color: selectedTest === n ? "var(--accent-fg)" : "var(--text-secondary)",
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
              onClick={() => void handleStart("full")}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg py-2.5 text-[13.5px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              <Play size={14} />
              <span>开始 Test {String(selectedTest).padStart(2, "0")} 全真模考</span>
            </button>
          </div>

          {/* Mini Mock */}
          <div className="flex flex-col justify-between rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
            <div>
              <div className="flex items-center gap-2 text-[12px] text-[var(--text-muted)]">
                <Zap size={14} />
                <span>25 分钟 · 约 33 题按比例抽卷</span>
              </div>
              <h2 className="mt-2 text-[17px] font-semibold">迷你限时模考</h2>
              <p className="mt-1 text-[13px] leading-relaxed text-[var(--text-secondary)]">
                专为工作日晚上设计的 1/3 缩微考场（Part 5 10 题 + Part 6 1 篇 + Part 7 约 19 题），同样出 5–495 估分与各 Part 单题耗时红线。
              </p>
              <ul className="mt-4 space-y-1.5 text-[12.5px] text-[var(--text-secondary)]">
                <li>• 25 分钟无负担跑完一轮带压节奏训练</li>
                <li>• 交卷自动同步全部错题至错题库</li>
                <li>• 支持一键进入本卷错题逐题精讲</li>
              </ul>
            </div>

            <button
              disabled={busy}
              onClick={() => void handleStart("mini")}
              className="mt-5 flex w-full items-center justify-center gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2.5 text-[13.5px] font-semibold transition-colors hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)] disabled:opacity-50"
            >
              <Zap size={14} />
              <span>开始 25 分钟迷你模考</span>
            </button>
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
                  className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3"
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
                        {m.score_est ?? "-"} <span className="text-[11px] font-normal text-[var(--text-muted)]">分</span>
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
