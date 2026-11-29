import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ChevronLeft,
  ChevronRight,
  FileImage,
  FileText,
  Flag,
  Headphones,
  LayoutGrid,
  Pause,
  Send,
} from "lucide-react";
import { ListeningPlayer } from "../components/ListeningPlayer";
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

const OPTION_KEYS_4 = ["A", "B", "C", "D"] as const;
const OPTION_KEYS_3 = ["A", "B", "C"] as const;

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function defaultDurationMs(mode: string): number {
  switch (mode) {
    case "mock_full":
      return 75 * 60 * 1000;
    case "mock_listening_full":
      return 45 * 60 * 1000;
    case "mock_exam_200":
      return 120 * 60 * 1000;
    case "mock_mini_listening":
      return 15 * 60 * 1000;
    default:
      return 25 * 60 * 1000;
  }
}

function getMockGroupRange(questions: QuestionItemDto[], idx: number): [number, number] {
  const q = questions[idx];
  if (!q || (q.part !== 3 && q.part !== 4) || !q.passage) {
    return [idx, idx];
  }
  const pid = q.passage.id;
  let start = idx;
  let end = idx;
  while (start > 0 && questions[start - 1].passage?.id === pid) {
    start -= 1;
  }
  while (end + 1 < questions.length && questions[end + 1].passage?.id === pid) {
    end += 1;
  }
  return [start, end];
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
  const [leftPct, setLeftPct] = useState(50);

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
        const initMs = detail.remaining_ms ?? defaultDurationMs(detail.mode);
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
      setLeftPct(Math.max(32, Math.min(68, (e.clientX / window.innerWidth) * 100)));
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

  const [groupStart, groupEnd] = useMemo(() => {
    if (!session || !session.questions.length) return [0, 0];
    return getMockGroupRange(session.questions, index);
  }, [session, index]);

  const groupQuestions: QuestionItemDto[] = useMemo(() => {
    if (!session) return [];
    return session.questions.slice(groupStart, groupEnd + 1);
  }, [session, groupStart, groupEnd]);

  const isMultiGroup = groupQuestions.length > 1;

  useEffect(() => {
    qStartRef.current = Date.now();
    if (currentQ?.passage && currentQ.part >= 6) {
      if (currentQ.passage.source_pages.length === 0) setLeftView("text");
      else if (currentQ.passage.image_only) setLeftView("image");
    }
  }, [index, currentQ?.id]);

  const persistChoiceFor = useCallback(
    async (qIdx: number, chosen: string | null, flagged: boolean) => {
      if (!session) return;
      const targetQ = session.questions[qIdx];
      if (!targetQ) return;
      if (targetQ.part === 2 && chosen === "D") return;
      const deltaMs = Date.now() - qStartRef.current;
      qStartRef.current = Date.now();
      setSession((prev) => {
        if (!prev) return prev;
        return {
          ...prev,
          questions: prev.questions.map((q, i) =>
            i === qIdx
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
        targetQ.id,
        chosen,
        flagged,
        deltaMs,
        remainingRef.current,
        qIdx
      );
      // In Part 3/4 group, advance keyboard focus to next sub-question when user chooses an answer
      if (chosen !== null) {
        const [gs, ge] = getMockGroupRange(session.questions, qIdx);
        if (ge > gs && qIdx < ge) {
          setIndex(qIdx + 1);
        }
      }
    },
    [session]
  );

  const handlePause = async () => {
    await api.pauseMockSession(sessionId, remainingRef.current, groupStart);
    onPausedExit();
  };

  const handleNextGroup = useCallback(() => {
    if (!session) return;
    if (groupEnd + 1 < session.questions.length) {
      setIndex(groupEnd + 1);
    }
  }, [session, groupEnd]);

  const handlePrevGroup = useCallback(() => {
    if (!session || groupStart <= 0) return;
    const [prevStart] = getMockGroupRange(session.questions, groupStart - 1);
    setIndex(prevStart);
  }, [session, groupStart]);

  // Keyboard shortcuts during mock exam
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentQ || confirmSubmit) return;
      const k = e.key.toLowerCase();
      const curFlag = Boolean(currentQ.user_answer?.is_flagged);
      const curChoice = currentQ.user_answer?.chosen ?? null;

      if (k === "1" || k === "a") void persistChoiceFor(index, "A", curFlag);
      else if (k === "2" || k === "b") void persistChoiceFor(index, "B", curFlag);
      else if (k === "3" || k === "c") void persistChoiceFor(index, "C", curFlag);
      else if ((k === "4" || k === "d") && currentQ.part !== 2)
        void persistChoiceFor(index, "D", curFlag);
      else if (k === "f") void persistChoiceFor(index, curChoice, !curFlag);
      else if (k === "arrowright" || k === "enter") {
        handleNextGroup();
      } else if (k === "arrowleft") {
        handlePrevGroup();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentQ, index, confirmSubmit, persistChoiceFor, handleNextGroup, handlePrevGroup]);

  if (loading || !session || !currentQ) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        正在准备考场试卷…
      </div>
    );
  }

  const answeredCount = session.questions.filter((q) => q.user_answer?.chosen).length;
  const unansweredCount = session.questions.length - answeredCount;
  const isListening = currentQ.part >= 1 && currentQ.part <= 4;
  const isPart67 = currentQ.part >= 6;
  const hasPart1Photo = currentQ.part === 1 && currentQ.image_files.length > 0;
  const hasPart34Graphic =
    (currentQ.part === 3 || currentQ.part === 4) &&
    (currentQ.passage?.image_files?.length ?? 0) > 0;
  const isSplit = Boolean((isPart67 && currentQ.passage) || hasPart1Photo || hasPart34Graphic);
  const timerColor =
    remainingMs < 3 * 60 * 1000
      ? "var(--wrong-fg)"
      : remainingMs < 10 * 60 * 1000
        ? "var(--guess-fg)"
        : "var(--text-primary)";

  const renderMockQuestionBlock = (q: QuestionItemDto, qIdx: number, compactCard: boolean) => {
    const qChosen = q.user_answer?.chosen ?? null;
    const qFlagged = Boolean(q.user_answer?.is_flagged);
    const optKeys = q.part === 2 ? OPTION_KEYS_3 : OPTION_KEYS_4;
    const isFocused = compactCard && qIdx === index;

    return (
      <div
        key={q.id}
        onClick={() => {
          if (compactCard && qIdx !== index) setIndex(qIdx);
        }}
        style={
          compactCard
            ? {
                borderColor: isFocused ? "var(--border-strong)" : "var(--border-subtle)",
                backgroundColor: "var(--bg-surface)",
              }
            : undefined
        }
        className={compactCard ? "space-y-3 rounded-xl border p-4 transition-colors" : "space-y-4"}
      >
        <div className="flex items-center justify-between">
          <span className="font-mono-num flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] font-medium">
            {q.part <= 4 && <Headphones size={12} />}
            <span>
              第 {qIdx + 1} 题 · Part {q.part} · Q{q.q_no}
            </span>
          </span>
          <button
            onClick={(e) => {
              e.stopPropagation();
              void persistChoiceFor(qIdx, qChosen, !qFlagged);
            }}
            style={{
              backgroundColor: qFlagged ? "var(--guess-bg)" : "transparent",
              borderColor: qFlagged ? "var(--guess-border)" : "var(--border-subtle)",
              color: qFlagged ? "var(--guess-fg)" : "var(--text-secondary)",
            }}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium"
          >
            <Flag size={13} />
            <span>{qFlagged ? "已标疑" : "标疑待查"}</span>
            {(!compactCard || isFocused) && <span className="kbd-cap">F</span>}
          </button>
        </div>

        {q.part === 1 ? (
          <div className="text-[14px] text-[var(--text-secondary)]">
            考场模式 · 请看左侧照片听音作答（原文隐藏）：
          </div>
        ) : q.part === 2 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 text-[13.5px] text-[var(--text-secondary)]">
            考场模式 · 请专注听音，从 A / B / C 中选择最恰当的应答：
          </div>
        ) : q.stem_md ? (
          <div
            className={`selectable-text text-[var(--text-primary)] ${
              compactCard ? "text-[15.5px] leading-[1.6]" : "text-[17px] leading-[1.7]"
            }`}
          >
            <span className="font-mono-num mr-1.5 text-[13px] font-semibold text-[var(--text-muted)]">
              {q.q_no}.
            </span>
            {q.stem_md}
          </div>
        ) : (
          <div className="text-[14px] text-[var(--text-secondary)]">
            请结合左侧文章第 ({q.q_no}) 处空缺选择最佳选项：
          </div>
        )}

        <div className={compactCard ? "space-y-2" : "space-y-2.5"}>
          {optKeys.map((letter) => {
            const selected = qChosen === letter;
            const blind = q.part === 1 || q.part === 2;
            return (
              <button
                key={letter}
                onClick={(e) => {
                  e.stopPropagation();
                  void persistChoiceFor(qIdx, letter, qFlagged);
                }}
                style={{
                  borderColor: selected ? "var(--text-primary)" : "var(--border-subtle)",
                  backgroundColor: selected
                    ? "var(--selection-bg)"
                    : compactCard
                      ? "var(--bg-canvas)"
                      : "var(--bg-surface)",
                }}
                className={`flex w-full items-start gap-3 rounded-xl border text-left transition-colors hover:border-[var(--border-strong)] ${
                  compactCard ? "px-3.5 py-2.5" : "px-4 py-3"
                }`}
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
                <span
                  className={
                    blind
                      ? "text-[14px] text-[var(--text-muted)]"
                      : `selectable-text leading-[1.5] text-[var(--text-primary)] ${
                          compactCard ? "text-[14.5px]" : "text-[15px]"
                        }`
                  }
                >
                  {blind ? `听音选项 ${letter}` : q.options[letter] ?? ""}
                </span>
              </button>
            );
          })}
        </div>
      </div>
    );
  };

  const questionPane = (
    <div className="space-y-4">
      {isListening && currentQ.audio_url && currentQ.audio_id && (
        <div className={isMultiGroup ? "sticky top-0 z-10 bg-[var(--bg-canvas)] pb-2" : ""}>
          <ListeningPlayer
            audioId={currentQ.audio_id}
            audioUrl={currentQ.audio_url}
            durationMs={currentQ.audio_duration_ms}
            autoPlay
            examMode
          />
        </div>
      )}

      {isMultiGroup && (
        <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
          <span>
            考场模式 · 本段{currentQ.part === 3 ? "对话" : "独白"}共 {groupQuestions.length} 题（Q
            {groupQuestions[0].q_no}–Q{groupQuestions[groupQuestions.length - 1].q_no}）
          </span>
          <span className="font-mono-num">
            本段已答 {groupQuestions.filter((q) => q.user_answer?.chosen).length}/
            {groupQuestions.length}
          </span>
        </div>
      )}

      {groupQuestions.map((q, offset) =>
        renderMockQuestionBlock(q, groupStart + offset, isMultiGroup)
      )}

      <div className="flex items-center justify-between pt-3">
        <button
          disabled={groupStart === 0}
          onClick={handlePrevGroup}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] disabled:opacity-30"
        >
          <ChevronLeft size={14} />
          <span>{isMultiGroup ? "上一段" : "上一题"}</span>
        </button>
        {groupEnd + 1 < session.questions.length ? (
          <button
            onClick={handleNextGroup}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <span>{isMultiGroup ? "下一段" : "下一题"}</span>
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
          {isPart67 && (currentQ.passage?.source_pages.length ?? 0) > 0 && (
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
      {isSplit ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          <div style={{ width: `${leftPct}%` }} className="h-full shrink-0 overflow-hidden">
            {hasPart1Photo ? (
              <PageImageViewer
                imageFiles={currentQ.image_files}
                filterMode={pageImgFilter}
                onChangeFilter={onChangePageImgFilter}
                isPhoto
              />
            ) : hasPart34Graphic && currentQ.passage ? (
              <PageImageViewer
                imageFiles={currentQ.passage.image_files}
                filterMode={pageImgFilter}
                onChangeFilter={onChangePageImgFilter}
              />
            ) : leftView === "image" && currentQ.passage ? (
              <PageImageViewer
                pages={currentQ.passage.source_pages}
                filterMode={pageImgFilter}
                onChangeFilter={onChangePageImgFilter}
              />
            ) : (
              <div className="selectable-text h-full overflow-y-auto whitespace-pre-wrap px-7 py-6 text-[15.5px] leading-[1.78]">
                {currentQ.passage?.passage_md ?? ""}
              </div>
            )}
          </div>
          <div
            onMouseDown={() => {
              draggingRef.current = true;
            }}
            className="w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] hover:bg-[var(--border-strong)]"
          />
          <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">{questionPane}</div>
        </div>
      ) : (
        <div className="flex-1 overflow-y-auto px-6 py-6">
          <div className="mx-auto max-w-[780px]">{questionPane}</div>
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
              const isCur = idx >= groupStart && idx <= groupEnd;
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
                : "全部题目已作答，交卷后将立刻生成托业估分与各 Part 耗时红线诊断报告。"}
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
