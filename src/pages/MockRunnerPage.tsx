import { useCallback, useEffect, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileImage,
  FileText,
  Flag,
  LayoutGrid,
  Pause,
  Send,
} from "lucide-react";
import { PageImageViewer } from "../components/PageImageViewer";
import { api } from "../lib/api";
import type {
  MockReportDto,
  PageImgFilter,
  QuestionItemDto,
  SessionDetailDto,
} from "../lib/types";

interface MockRunnerPageProps {
  sessionId: string;
  pageImgFilter: PageImgFilter;
  onChangePageImgFilter: (m: PageImgFilter) => void;
  onPausedExit: () => void;
  onSubmitted: (report: MockReportDto) => void;
}

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function MockRunnerPage({
  sessionId,
  pageImgFilter,
  onChangePageImgFilter,
  onPausedExit,
  onSubmitted,
}: MockRunnerPageProps) {
  const [session, setSession] = useState<SessionDetailDto | null>(null);
  const [index, setIndex] = useState(0);
  const [remainingMs, setRemainingMs] = useState(75 * 60 * 1000);
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [leftView, setLeftView] = useState<"image" | "text">("image");
  const [leftPct, setLeftPct] = useState(56);

  const draggingRef = useRef(false);
  const qStartRef = useRef<number>(Date.now());
  const remainingRef = useRef<number>(remainingMs);
  const autoSubmittedRef = useRef(false);

  useEffect(() => {
    remainingRef.current = remainingMs;
  }, [remainingMs]);

  useEffect(() => {
    let active = true;
    setLoading(true);
    api
      .getSessionDetail(sessionId)
      .then((detail) => {
        if (!active) return;
        setSession(detail);
        const startIdx = Math.min(detail.current_index, Math.max(0, detail.questions.length - 1));
        setIndex(startIdx);
        const defaultMs = detail.mode === "mock_full" ? 75 * 60 * 1000 : 25 * 60 * 1000;
        const initMs = detail.remaining_ms ?? defaultMs;
        setRemainingMs(initMs);
        remainingRef.current = initMs;
        qStartRef.current = Date.now();
      })
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [sessionId]);

  const handleSubmitExam = useCallback(async () => {
    if (submitting || autoSubmittedRef.current) return;
    autoSubmittedRef.current = true;
    setSubmitting(true);
    try {
      const report = await api.submitMockSession(sessionId, remainingRef.current);
      onSubmitted(report);
    } catch {
      autoSubmittedRef.current = false;
      setSubmitting(false);
    }
  }, [sessionId, submitting, onSubmitted]);

  // Strict countdown timer (auto-submits at 0)
  useEffect(() => {
    if (loading || !session) return;
    const timer = window.setInterval(() => {
      setRemainingMs((prev) => {
        const next = Math.max(0, prev - 1000);
        if (next === 0 && !autoSubmittedRef.current) {
          void handleSubmitExam();
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, session, handleSubmitExam]);

  // Split-pane drag
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      setLeftPct(Math.max(35, Math.min(72, (e.clientX / window.innerWidth) * 100)));
    };
    const onUp = () => {
      draggingRef.current = false;
    };
    window.addEventListener("mousemove", onMove);
    window.addEventListener("mouseup", onUp);
    return () => {
      window.removeEventListener("mousemove", onMove);
      window.removeEventListener("mouseup", onUp);
    };
  }, []);

  const currentQ: QuestionItemDto | undefined = session?.questions[index];

  useEffect(() => {
    qStartRef.current = Date.now();
    if (currentQ?.passage) {
      if (currentQ.passage.source_pages.length === 0) setLeftView("text");
      else if (currentQ.passage.image_only) setLeftView("image");
    }
  }, [index, currentQ?.id]);

  const persistChoice = useCallback(
    async (chosen: string | null, flagged: boolean) => {
      if (!session || !currentQ) return;
      const deltaMs = Date.now() - qStartRef.current;
      qStartRef.current = Date.now();
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          questions: prev.questions.map((q, i) =>
            i === index
              ? {
                  ...q,
                  user_answer: {
                    chosen,
                    is_correct: false,
                    is_guessed: false,
                    is_flagged: flagged,
                    elapsed_ms: (q.user_answer?.elapsed_ms ?? 0) + deltaMs,
                  },
                }
              : q
          ),
        };
      });
      await api.saveMockAnswer(
        session.id,
        currentQ.id,
        chosen,
        flagged,
        deltaMs,
        remainingRef.current,
        index
      );
    },
    [session, currentQ, index]
  );

  const handlePause = async () => {
    await api.pauseMockSession(sessionId, remainingRef.current, index);
    onPausedExit();
  };

  // Keyboard shortcuts during mock exam
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentQ || confirmSubmit) return;
      const k = e.key.toLowerCase();
      const curFlag = Boolean(currentQ.user_answer?.is_flagged);
      const curChoice = currentQ.user_answer?.chosen ?? null;

      if (k === "1" || k === "a") void persistChoice("A", curFlag);
      else if (k === "2" || k === "b") void persistChoice("B", curFlag);
      else if (k === "3" || k === "c") void persistChoice("C", curFlag);
      else if (k === "4" || k === "d") void persistChoice("D", curFlag);
      else if (k === "f") void persistChoice(curChoice, !curFlag);
      else if (k === "arrowright" || k === "enter") {
        setIndex((i) => Math.min((session?.questions.length ?? 1) - 1, i + 1));
      } else if (k === "arrowleft") {
        setIndex((i) => Math.max(0, i - 1));
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentQ, confirmSubmit, persistChoice, session?.questions.length]);

  if (loading || !session || !currentQ) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        正在准备考场试卷…
      </div>
    );
  }

  const answeredCount = session.questions.filter((q) => q.user_answer?.chosen).length;
  const unansweredCount = session.questions.length - answeredCount;
  const isSplit = Boolean(currentQ.passage);
  const chosen = currentQ.user_answer?.chosen ?? null;
  const flagged = Boolean(currentQ.user_answer?.is_flagged);
  const timerColor =
    remainingMs < 3 * 60 * 1000
      ? "var(--wrong-fg)"
      : remainingMs < 10 * 60 * 1000
        ? "var(--guess-fg)"
        : "var(--text-primary)";

  const questionPane = (
    <div className="space-y-4">
      <div className="flex items-center justify-between">
        <div className="flex items-center gap-2">
          <span className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] font-medium">
            第 {index + 1} 题 · Part {currentQ.part} · Q{currentQ.q_no}
          </span>
        </div>
        <button
          onClick={() => void persistChoice(chosen, !flagged)}
          style={{
            backgroundColor: flagged ? "var(--guess-bg)" : "transparent",
            borderColor: flagged ? "var(--guess-border)" : "var(--border-subtle)",
            color: flagged ? "var(--guess-fg)" : "var(--text-secondary)",
          }}
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium"
        >
          <Flag size={13} />
          <span>{flagged ? "已标疑" : "标疑待查"}</span>
          <span className="kbd-cap">F</span>
        </button>
      </div>

      {currentQ.stem_md ? (
        <div className="selectable-text text-[17px] leading-[1.7] text-[var(--text-primary)]">
          {currentQ.stem_md}
        </div>
      ) : (
        <div className="text-[14px] text-[var(--text-secondary)]">
          请结合左侧文章第 ({currentQ.q_no}) 处空缺选择最佳选项：
        </div>
      )}

      <div className="space-y-2.5">
        {OPTION_KEYS.map((letter) => {
          const selected = chosen === letter;
          return (
            <button
              key={letter}
              onClick={() => void persistChoice(letter, flagged)}
              style={{
                borderColor: selected ? "var(--text-primary)" : "var(--border-subtle)",
                backgroundColor: selected ? "var(--selection-bg)" : "var(--bg-surface)",
              }}
              className="flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <span
                style={
                  selected
                    ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                    : undefined
                }
                className="kbd-cap mt-0.5 shrink-0"
              >
                {letter}
              </span>
              <span className="selectable-text text-[15px] leading-[1.55] text-[var(--text-primary)]">
                {currentQ.options[letter] ?? ""}
              </span>
            </button>
          );
        })}
      </div>

      <div className="flex items-center justify-between pt-3">
        <button
          disabled={index === 0}
          onClick={() => setIndex((i) => Math.max(0, i - 1))}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] disabled:opacity-30"
        >
          <ChevronLeft size={14} />
          <span>上一题</span>
        </button>
        {index + 1 < session.questions.length ? (
          <button
            onClick={() => setIndex((i) => i + 1)}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <span>下一题</span>
            <ChevronRight size={14} />
          </button>
        ) : (
          <button
            onClick={() => setConfirmSubmit(true)}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <Send size={13} />
            <span>交卷出分</span>
          </button>
        )}
      </div>
    </div>
  );

  return (
    <div className="relative flex h-full flex-col bg-[var(--bg-canvas)]">
      {/* Top Exam Bar */}
      <header className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4">
        <div className="flex items-center gap-3">
          <button
            onClick={() => void handlePause()}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Pause size={13} />
            <span>暂停存进度</span>
          </button>
          <span className="text-[13px] font-medium">{session.title}</span>
        </div>

        {/* Countdown */}
        <div className="flex items-center gap-4">
          <span style={{ color: timerColor }} className="font-mono-num text-[17px] font-semibold">
            {formatMs(remainingMs)}
          </span>
          <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
            已答 {answeredCount} / {session.questions.length}
          </span>
        </div>

        <div className="flex items-center gap-2">
          {isSplit && (currentQ.passage?.source_pages.length ?? 0) > 0 && (
            <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
              <button
                onClick={() => setLeftView("image")}
                style={{
                  backgroundColor: leftView === "image" ? "var(--bg-elevated)" : "transparent",
                  color: leftView === "image" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px]"
              >
                <FileImage size={12} />
                <span>页图</span>
              </button>
              <button
                onClick={() => setLeftView("text")}
                style={{
                  backgroundColor: leftView === "text" ? "var(--bg-elevated)" : "transparent",
                  color: leftView === "text" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px]"
              >
                <FileText size={12} />
                <span>文本</span>
              </button>
            </div>
          )}

          <button
            onClick={() => setSheetOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <LayoutGrid size={13} />
            <span>答题卡</span>
          </button>

          <button
            onClick={() => setConfirmSubmit(true)}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="rounded-lg px-3 py-1 text-[12.5px] font-semibold"
          >
            交卷
          </button>
        </div>
      </header>

      {/* Main Content */}
      {isSplit && currentQ.passage ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div style={{ width: `${leftPct}%` }} className="h-full shrink-0 overflow-hidden">
            {leftView === "image" ? (
              <PageImageViewer
                pages={currentQ.passage.source_pages}
                filterMode={pageImgFilter}
                onChangeFilter={onChangePageImgFilter}
              />
            ) : (
              <div className="selectable-text h-full overflow-y-auto whitespace-pre-wrap px-7 py-6 text-[15.5px] leading-[1.78]">
                {currentQ.passage.passage_md}
              </div>
            )}
          </div>
          <div
            onMouseDown={() => {
              draggingRef.current = true;
            }}
            className="w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] hover:bg-[var(--border-strong)]"
          />
          <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6">{questionPane}</div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-6 py-8">
          <div className="mx-auto max-w-[760px]">{questionPane}</div>
        </div>
      )}

      {/* Answer Sheet Drawer */}
      {sheetOpen && (
        <div
          style={{
            backgroundColor: "var(--bg-sidebar)",
            borderLeft: "1px solid var(--border-strong)",
          }}
          className="fixed bottom-0 right-0 top-12 z-40 flex w-80 flex-col p-4 shadow-2xl"
        >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13.5px] font-semibold">模考答题卡</span>
            <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
              已答 {answeredCount}/{session.questions.length}
            </span>
          </div>
          <div className="grid flex-1 grid-cols-5 content-start gap-1.5 overflow-y-auto">
            {session.questions.map((q, idx) => {
              const isCur = idx === index;
              const isAns = Boolean(q.user_answer?.chosen);
              const isFlag = Boolean(q.user_answer?.is_flagged);
              return (
                <button
                  key={q.id}
                  onClick={() => {
                    setIndex(idx);
                    setSheetOpen(false);
                  }}
                  style={{
                    borderColor: isCur
                      ? "var(--text-primary)"
                      : isFlag
                        ? "var(--guess-border)"
                        : "var(--border-subtle)",
                    backgroundColor: isFlag
                      ? "var(--guess-bg)"
                      : isAns
                        ? "var(--bg-elevated)"
                        : "var(--bg-canvas)",
                    color: isFlag
                      ? "var(--guess-fg)"
                      : isAns
                        ? "var(--text-primary)"
                        : "var(--text-muted)",
                  }}
                  className="font-mono-num rounded-lg border py-1.5 text-[12px] font-medium"
                >
                  {idx + 1}
                </button>
              );
            })}
          </div>
          <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
            <span>白底: 已答</span>
            <span className="text-[var(--guess-fg)]">琥珀: 标疑</span>
            <span>暗底: 未答</span>
          </div>
        </div>
      )}

      {/* Submit Confirm Modal */}
      {confirmSubmit && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4 backdrop-blur-xs">
          <div className="w-full max-w-sm rounded-2xl border border-[var(--border-strong)] bg-[var(--bg-surface)] p-6">
            <div className="flex items-center gap-2 text-[15px] font-semibold">
              <AlertTriangle size={18} className="text-[var(--guess-fg)]" />
              <span>确认现在交卷？</span>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              {unansweredCount > 0
                ? `当前还有 ${unansweredCount} 道题未作答，未答题将按错题计入估分与错题库。`
                : "全部题目已作答，交卷后将立刻生成阅读估分与耗时红线诊断报告。"}
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmSubmit(false)}
                className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] text-[var(--text-secondary)]"
              >
                继续作答
              </button>
              <button
                disabled={submitting}
                onClick={() => void handleSubmitExam()}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="rounded-lg px-4 py-1.5 text-[13px] font-semibold disabled:opacity-50"
              >
                {submitting ? "判分中…" : "确认交卷"}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
