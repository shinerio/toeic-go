import { useCallback, useEffect, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  FileImage,
  FileText,
  HelpCircle,
  Trophy,
  XCircle,
} from "lucide-react";
import { AiExplainDrawer } from "../components/AiExplainDrawer";
import { ExplanationPanel } from "../components/ExplanationPanel";
import { PageImageViewer } from "../components/PageImageViewer";
import { api } from "../lib/api";
import type {
  PageImgFilter,
  QuestionItemDto,
  SessionDetailDto,
  SubmitAnswerResult,
} from "../lib/types";

interface PracticePageProps {
  sessionId: string;
  pageImgFilter: PageImgFilter;
  onChangePageImgFilter: (m: PageImgFilter) => void;
  onExit: () => void;
  onQuickMore: () => Promise<void>;
  onGoWrongBook: () => void;
  onActiveQuestionChange?: (ctx: { id: string; stem: string } | null) => void;
}

const OPTION_KEYS = ["A", "B", "C", "D"] as const;

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

export function PracticePage({
  sessionId,
  pageImgFilter,
  onChangePageImgFilter,
  onExit,
  onQuickMore,
  onGoWrongBook,
  onActiveQuestionChange,
}: PracticePageProps) {
  const [session, setSession] = useState<SessionDetailDto | null>(null);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [showExplanation, setShowExplanation] = useState(false);
  const [aiOpen, setAiOpen] = useState(false);
  const [preGuess, setPreGuess] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    kind: "cooldown" | "mastered" | "guessed";
    text: string;
  } | null>(null);
  const [finishedScreen, setFinishedScreen] = useState(false);

  // Split pane state for Part 6/7
  const [leftView, setLeftView] = useState<"image" | "text">("image");
  const [leftPct, setLeftPct] = useState(56);
  const draggingRef = useRef(false);

  // Timing
  const [elapsedSessionSec, setElapsedSessionSec] = useState(0);
  const questionStartRef = useRef<number>(Date.now());

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFinishedScreen(false);
    api
      .getSessionDetail(sessionId)
      .then((detail) => {
        if (!active) return;
        setSession(detail);
        // Jump to first unanswered question if resuming
        const firstUnanswered = detail.questions.findIndex((q) => !q.user_answer);
        const startIdx =
          firstUnanswered >= 0
            ? firstUnanswered
            : Math.min(detail.current_index, Math.max(0, detail.questions.length - 1));
        setIndex(startIdx);
        setShowExplanation(Boolean(detail.questions[startIdx]?.user_answer));
        questionStartRef.current = Date.now();
      })
      .catch((e) => active && setError(String(e)))
      .finally(() => active && setLoading(false));
    return () => {
      active = false;
    };
  }, [sessionId]);

  useEffect(() => {
    const timer = window.setInterval(() => {
      if (!document.hidden && !finishedScreen) {
        setElapsedSessionSec((s) => s + 1);
      }
    }, 1000);
    return () => window.clearInterval(timer);
  }, [finishedScreen]);

  const currentQ: QuestionItemDto | undefined = session?.questions[index];

  // Auto-select image mode for image-only passages when switching questions
  useEffect(() => {
    if (!currentQ) {
      onActiveQuestionChange?.(null);
      return;
    }
    onActiveQuestionChange?.({ id: currentQ.id, stem: currentQ.stem_md });
    questionStartRef.current = Date.now();
    setPreGuess(Boolean(currentQ.user_answer?.is_guessed));
    setShowExplanation(Boolean(currentQ.user_answer));
    setFeedbackBanner(null);
    if (currentQ.passage) {
      if (currentQ.passage.source_pages.length === 0) {
        setLeftView("text");
      } else if (currentQ.passage.image_only) {
        setLeftView("image");
      }
    }
    return () => onActiveQuestionChange?.(null);
  }, [index, currentQ?.id, onActiveQuestionChange]);

  // Split-pane drag handlers
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const pct = (e.clientX / window.innerWidth) * 100;
      setLeftPct(Math.max(35, Math.min(72, pct)));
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

  const handleChoose = useCallback(
    async (letter: string) => {
      if (!session || !currentQ || currentQ.user_answer) return;
      const elapsedMs = Date.now() - questionStartRef.current;
      try {
        const res: SubmitAnswerResult = await api.submitAnswer(
          session.id,
          currentQ.id,
          letter,
          preGuess,
          elapsedMs
        );
        setSession((prev) => {
          if (!prev) return prev;
          const nextQuestions = prev.questions.map((q, i) =>
            i === index
              ? {
                  ...q,
                  user_answer: {
                    chosen: letter,
                    is_correct: res.is_correct,
                    is_guessed: preGuess,
                    is_flagged: false,
                    elapsed_ms: elapsedMs,
                  },
                  wrong_meta: res.wrong_meta,
                }
              : q
          );
          return { ...prev, questions: nextQuestions };
        });
        setShowExplanation(true);
        if (res.just_mastered) {
          setFeedbackBanner({
            kind: "mastered",
            text: "跨天连续答对 2 次，该错题已自动标记「已掌握」",
          });
        } else if (res.cooldown_blocked) {
          setFeedbackBanner({
            kind: "cooldown",
            text: "今日已巩固过该错题，明天再答对一次即可自动掌握",
          });
        } else if (res.is_correct && preGuess) {
          setFeedbackBanner({
            kind: "guessed",
            text: "已标记为「蒙对/不稳」，强制收入错题库待后续巩固",
          });
        }
      } catch (e) {
        setError(String(e));
      }
    },
    [session, currentQ, index, preGuess]
  );

  const handleToggleGuess = useCallback(async () => {
    if (!session || !currentQ) return;
    const nextVal = !preGuess;
    setPreGuess(nextVal);
    if (currentQ.user_answer) {
      try {
        const wm = await api.toggleGuessFlag(session.id, currentQ.id, nextVal);
        setSession((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            questions: prev.questions.map((q, i) =>
              i === index
                ? {
                    ...q,
                    user_answer: q.user_answer ? { ...q.user_answer, is_guessed: nextVal } : null,
                    wrong_meta: wm,
                  }
                : q
            ),
          };
        });
        if (nextVal) {
          setFeedbackBanner({
            kind: "guessed",
            text: "已标记「蒙对/不稳」，同步收录至错题库",
          });
        }
      } catch (e) {
        setError(String(e));
      }
    }
  }, [session, currentQ, index, preGuess]);

  const handleNext = useCallback(() => {
    if (!session) return;
    if (index + 1 < session.questions.length) {
      setIndex((i) => i + 1);
    } else {
      setFinishedScreen(true);
    }
  }, [session, index]);

  const handlePrev = useCallback(() => {
    setIndex((i) => Math.max(0, i - 1));
  }, []);

  // Full keyboard flow (UI Design Spec v1.0)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (finishedScreen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        onExit();
        return;
      }
      if (!currentQ) return;

      if (!currentQ.user_answer) {
        if (k === "1" || k === "a") void handleChoose("A");
        else if (k === "2" || k === "b") void handleChoose("B");
        else if (k === "3" || k === "c") void handleChoose("C");
        else if (k === "4" || k === "d") void handleChoose("D");
      } else {
        if (k === "enter" || k === " ") {
          e.preventDefault();
          handleNext();
        }
      }

      if (k === "e" && currentQ.user_answer) {
        setShowExplanation((v) => !v);
      } else if (k === "a" && currentQ.user_answer) {
        setAiOpen((v) => !v);
      } else if (k === "m") {
        void handleToggleGuess();
      } else if (k === "arrowright") {
        handleNext();
      } else if (k === "arrowleft") {
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [currentQ, finishedScreen, handleChoose, handleNext, handlePrev, handleToggleGuess, onExit]);

  if (loading) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        正在加载题目…
      </div>
    );
  }
  if (error || !session || !currentQ) {
    return (
      <div className="flex h-full flex-col items-center justify-center gap-3 p-6">
        <div className="text-sm text-[var(--wrong-fg)]">{error ?? "加载失败"}</div>
        <button
          onClick={onExit}
          className="rounded-lg border border-[var(--border-strong)] px-4 py-1.5 text-sm"
        >
          返回
        </button>
      </div>
    );
  }

  // Completion Summary Screen
  if (finishedScreen) {
    const answered = session.questions.filter((q) => q.user_answer);
    const correct = answered.filter((q) => q.user_answer?.is_correct).length;
    const guessed = answered.filter((q) => q.user_answer?.is_guessed).length;
    const acc = answered.length ? Math.round((correct / answered.length) * 100) : 0;

    return (
      <div className="flex h-full items-center justify-center p-6">
        <div className="w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 text-center">
          <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--correct-bg)] text-[var(--correct-fg)]">
            <Trophy size={22} strokeWidth={1.7} />
          </div>
          <h2 className="mt-4 text-lg font-semibold">本局完成</h2>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">{session.title}</p>

          <div className="mt-6 grid grid-cols-3 gap-3">
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="text-[11.5px] text-[var(--text-muted)]">正确率</div>
              <div className="font-mono-num mt-1 text-xl font-semibold">{acc}%</div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="text-[11.5px] text-[var(--text-muted)]">答对 / 总题</div>
              <div className="font-mono-num mt-1 text-xl font-semibold">
                {correct}/{answered.length}
              </div>
            </div>
            <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
              <div className="text-[11.5px] text-[var(--text-muted)]">用时</div>
              <div className="font-mono-num mt-1 text-xl font-semibold">
                {formatSeconds(elapsedSessionSec)}
              </div>
            </div>
          </div>

          {guessed > 0 && (
            <div className="mt-3 text-[12.5px] text-[var(--guess-fg)]">
              含 {guessed} 道「蒙对/不稳」标记题，已自动收录错题库
            </div>
          )}

          <div className="mt-6 flex flex-col gap-2">
            <button
              onClick={onQuickMore}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="w-full rounded-lg py-2.5 text-[13.5px] font-semibold transition-opacity hover:opacity-90"
            >
              手感不错，再来 5 题 Part 5
            </button>
            <div className="grid grid-cols-2 gap-2">
              <button
                onClick={onGoWrongBook}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] py-2 text-[13px] font-medium"
              >
                查看错题库
              </button>
              <button
                onClick={onExit}
                className="rounded-lg border border-[var(--border-subtle)] py-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                返回工作台
              </button>
            </div>
          </div>
        </div>
      </div>
    );
  }

  const progressPct = Math.round(((index + 1) / session.questions.length) * 100);
  const isSplit = Boolean(currentQ.passage);
  const userAns = currentQ.user_answer;

  const questionCard = (
    <div className="space-y-4">
      {/* Meta row */}
      <div className="flex flex-wrap items-center justify-between gap-2">
        <div className="flex items-center gap-2">
          <span className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] font-medium">
            {currentQ.test_no > 0
              ? `Test ${String(currentQ.test_no).padStart(2, "0")}`
              : "扩展题库"}{" "}
            · P{currentQ.part} · Q{currentQ.q_no}
          </span>
          <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)]">
            {currentQ.category}
          </span>
          {currentQ.wrong_meta.in_wrong_book && !currentQ.wrong_meta.mastered && (
            <span
              style={{
                backgroundColor: "var(--guess-bg)",
                color: "var(--guess-fg)",
                border: "1px solid var(--guess-border)",
              }}
              className="font-mono-num rounded-md px-2 py-0.5 text-[11.5px]"
            >
              错题连对 {currentQ.wrong_meta.correct_streak}/2
            </span>
          )}
        </div>

        <button
          onClick={handleToggleGuess}
          style={{
            backgroundColor: preGuess ? "var(--guess-bg)" : "transparent",
            color: preGuess ? "var(--guess-fg)" : "var(--text-secondary)",
            borderColor: preGuess ? "var(--guess-border)" : "var(--border-subtle)",
          }}
          className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors hover:border-[var(--border-strong)]"
          title="快捷键 M：即使答对也强制收入错题库"
        >
          <HelpCircle size={13} />
          <span>{preGuess ? "已标蒙对" : "蒙对/不稳"}</span>
          <span className="kbd-cap ml-0.5">M</span>
        </button>
      </div>

      {/* Stem */}
      {currentQ.stem_md ? (
        <div className="selectable-text text-[17px] leading-[1.7] font-normal tracking-[-0.005em] text-[var(--text-primary)]">
          {currentQ.stem_md}
        </div>
      ) : (
        <div className="text-[14px] text-[var(--text-secondary)]">
          请结合左侧文章第 ({currentQ.q_no}) 处空缺选择最佳选项：
        </div>
      )}

      {/* Options */}
      <div className="space-y-2.5">
        {OPTION_KEYS.map((letter, idx) => {
          const text = currentQ.options[letter] ?? "";
          const isChosen = userAns?.chosen === letter;
          const isAnswer = currentQ.answer === letter;

          let borderColor = "var(--border-subtle)";
          let bgColor = "var(--bg-surface)";
          if (userAns) {
            if (isAnswer) {
              borderColor = "var(--correct-border)";
              bgColor = "var(--correct-bg)";
            } else if (isChosen && !isAnswer) {
              borderColor = "var(--wrong-border)";
              bgColor = "var(--wrong-bg)";
            }
          }

          return (
            <button
              key={letter}
              disabled={Boolean(userAns)}
              onClick={() => handleChoose(letter)}
              style={{ borderColor, backgroundColor: bgColor }}
              className="group flex w-full items-start justify-between gap-3 rounded-xl border px-4 py-3 text-left transition-all duration-150 enabled:hover:border-[var(--border-strong)] enabled:hover:bg-[var(--bg-elevated)]"
            >
              <div className="flex items-start gap-3">
                <span className="kbd-cap mt-0.5 shrink-0">{letter}</span>
                <span className="selectable-text text-[15px] leading-[1.55] text-[var(--text-primary)]">
                  {text}
                </span>
              </div>

              <div className="mt-0.5 shrink-0">
                {userAns && isAnswer && (
                  <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--correct-fg)]">
                    <CheckCircle2 size={15} />
                    <span>正确</span>
                  </span>
                )}
                {userAns && isChosen && !isAnswer && (
                  <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--wrong-fg)]">
                    <XCircle size={15} />
                    <span>你的选择</span>
                  </span>
                )}
                {!userAns && (
                  <span className="font-mono-num text-[11px] text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100">
                    按 {idx + 1}
                  </span>
                )}
              </div>
            </button>
          );
        })}
      </div>

      {/* Cooldown / Mastered / Guessed Banner */}
      {feedbackBanner && (
        <div
          style={{
            backgroundColor:
              feedbackBanner.kind === "mastered" ? "var(--correct-bg)" : "var(--guess-bg)",
            borderColor:
              feedbackBanner.kind === "mastered" ? "var(--correct-border)" : "var(--guess-border)",
            color:
              feedbackBanner.kind === "mastered" ? "var(--correct-fg)" : "var(--guess-fg)",
          }}
          className="rounded-lg border px-3.5 py-2 text-[12.5px] font-medium"
        >
          {feedbackBanner.text}
        </div>
      )}

      {/* Action bar after answering */}
      {userAns && (
        <div className="flex items-center justify-between pt-1">
          <button
            onClick={() => setShowExplanation((v) => !v)}
            className="flex items-center gap-2 text-[13px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <span>{showExplanation ? "收起解析" : "展开解析"}</span>
            <span className="kbd-cap">E</span>
          </button>

          <button
            onClick={handleNext}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90"
          >
            <span>{index + 1 < session.questions.length ? "下一题" : "完成本局"}</span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}

      {/* Explanation Panel */}
      {userAns && showExplanation && (
        <ExplanationPanel
          question={currentQ}
          showPassageTranslation={isSplit}
          onOpenAi={() => setAiOpen(true)}
        />
      )}
    </div>
  );

  return (
    <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
      <AiExplainDrawer
        open={aiOpen}
        questionId={currentQ.id}
        questionLabel={`T${String(currentQ.test_no).padStart(2, "0")}·Q${currentQ.q_no}`}
        userChosen={userAns?.chosen ?? null}
        onClose={() => setAiOpen(false)}
      />
      {/* Compact Zen Focus Header (44px) */}
      <header className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4">
        <div className="flex items-center gap-3">
          <button
            onClick={onExit}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} />
            <span>退出</span>
          </button>
          <span className="text-[13px] font-medium text-[var(--text-primary)]">
            {session.title}
          </span>
        </div>

        {/* Center progress */}
        <div className="flex items-center gap-3">
          <div className="h-1 w-40 overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              style={{ width: `${progressPct}%`, backgroundColor: "var(--accent-bg)" }}
              className="h-full rounded-full transition-all duration-200"
            />
          </div>
          <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
            {index + 1} / {session.questions.length}
          </span>
        </div>

        {/* Right controls */}
        <div className="flex items-center gap-3">
          {isSplit && (currentQ.passage?.source_pages.length ?? 0) > 0 && (
            <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
              <button
                onClick={() => setLeftView("image")}
                style={{
                  backgroundColor: leftView === "image" ? "var(--bg-elevated)" : "transparent",
                  color: leftView === "image" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium"
              >
                <FileImage size={12} />
                <span>原书页图</span>
              </button>
              <button
                onClick={() => setLeftView("text")}
                style={{
                  backgroundColor: leftView === "text" ? "var(--bg-elevated)" : "transparent",
                  color: leftView === "text" ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium"
              >
                <FileText size={12} />
                <span>纯文本</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              disabled={index === 0}
              onClick={handlePrev}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] disabled:opacity-30"
              title="上一题 (←)"
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={handleNext}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              title="下一题 (→)"
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <span className="font-mono-num text-[12.5px] text-[var(--text-secondary)]">
            {formatSeconds(elapsedSessionSec)}
          </span>
        </div>
      </header>

      {/* Main Content Area */}
      {isSplit && currentQ.passage ? (
        <div className="flex min-h-0 flex-1 overflow-hidden">
          {/* Left pane: Page image OR cleaned passage text */}
          <div style={{ width: `${leftPct}%` }} className="h-full shrink-0 overflow-hidden">
            {leftView === "image" ? (
              <PageImageViewer
                pages={currentQ.passage.source_pages}
                filterMode={pageImgFilter}
                onChangeFilter={onChangePageImgFilter}
              />
            ) : (
              <div className="h-full overflow-y-auto px-7 py-6">
                <div className="mb-3 flex items-center justify-between text-[12px] text-[var(--text-muted)]">
                  <span className="font-mono-num">
                    Questions {currentQ.passage.q_from}–{currentQ.passage.q_to} ·{" "}
                    {currentQ.passage.passage_type}
                  </span>
                  {currentQ.passage.image_only && (
                    <button
                      onClick={() => setLeftView("image")}
                      className="text-[var(--guess-fg)] underline"
                    >
                      该篇为原书图片排版，点击切回原书页图
                    </button>
                  )}
                </div>
                <div className="selectable-text whitespace-pre-wrap text-[15.5px] leading-[1.78] text-[var(--text-primary)]">
                  {currentQ.passage.passage_md}
                </div>
              </div>
            )}
          </div>

          {/* Drag Resizer */}
          <div
            onMouseDown={() => {
              draggingRef.current = true;
            }}
            className="w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] transition-colors hover:bg-[var(--border-strong)]"
            title="左右拖动调整分屏宽度"
          />

          {/* Right pane: Question + Options + Explanation */}
          <div className="min-w-0 flex-1 overflow-y-auto px-6 py-6">{questionCard}</div>
        </div>
      ) : (
        /* Part 5 Centered Single Column */
        <div className="flex-1 overflow-y-auto px-6 py-8">
          <div className="mx-auto max-w-[760px]">{questionCard}</div>
        </div>
      )}

      {/* Subtle Keyboard Hint Bar */}
      <footer className="flex h-9 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-5 text-[11.5px] text-[var(--text-muted)]">
        <div className="flex items-center gap-4">
          <span className="flex items-center gap-1.5">
            <span className="kbd-cap">1-4</span> / <span className="kbd-cap">A-D</span> 选答案
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd-cap">M</span> 标蒙对
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd-cap">E</span> 解析
          </span>
          <span className="flex items-center gap-1.5">
            <span className="kbd-cap">Enter</span> 下一题
          </span>
          <span className="text-[var(--text-muted)]">· 双击/划选英文词一键入陌生词库</span>
        </div>
        <span className="font-mono-num">Esc 退出</span>
      </footer>
    </div>
  );
}
