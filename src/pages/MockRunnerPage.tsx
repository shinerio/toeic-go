import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  AlertTriangle,
  ArrowRight,
  Bell,
  BookOpen,
  ChevronLeft,
  ChevronRight,
  FileImage,
  FileText,
  Flag,
  Headphones,
  LayoutGrid,
  Lock,
  LogOut,
  Pause,
  Send,
  X,
} from "lucide-react";
import { ListeningPlayer } from "../components/ListeningPlayer";
import { PageImageViewer } from "../components/PageImageViewer";
import { toast } from "../components/ui";
import { api } from "../lib/api";
import { useIsMobileLayout } from "../lib/platform";
import type {
  MockAbortResultDto,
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
  onAbortedExit: (result: MockAbortResultDto) => void;
  onSubmitted: (report: MockReportDto) => void;
}

type ExamStage = "listening" | "reading";

const OPTION_KEYS_4 = ["A", "B", "C", "D"] as const;
const OPTION_KEYS_3 = ["A", "B", "C"] as const;
const LISTENING_STAGE_MS = 45 * 60 * 1000;
const READING_STAGE_MS = 75 * 60 * 1000;

function formatMs(ms: number): string {
  const totalSec = Math.max(0, Math.floor(ms / 1000));
  const m = Math.floor(totalSec / 60);
  const s = totalSec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

function defaultDurationMs(mode: string): number {
  switch (mode) {
    case "mock_full":
      return READING_STAGE_MS;
    case "mock_listening_full":
      return LISTENING_STAGE_MS;
    case "mock_exam_200":
      return LISTENING_STAGE_MS + READING_STAGE_MS;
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
  onAbortedExit,
  onSubmitted,
}: MockRunnerPageProps) {
  const [session, setSession] = useState<SessionDetailDto | null>(null);
  const [index, setIndex] = useState(0);
  const [remainingMs, setRemainingMs] = useState(READING_STAGE_MS);
  const [examStage, setExamStage] = useState<ExamStage | null>(null);
  const [stageTransitionOpen, setStageTransitionOpen] = useState(false);
  const [stageTransitionAuto, setStageTransitionAuto] = useState(false);
  const [confirmAdvanceStage, setConfirmAdvanceStage] = useState(false);
  const [exitModalOpen, setExitModalOpen] = useState(false);
  const [exitingKind, setExitingKind] = useState<"pause" | "abort" | null>(null);
  const [examNotice, setExamNotice] = useState<{
    kind: "info" | "warn";
    text: string;
  } | null>(null);
  const [mockAudioRate, setMockAudioRate] = useState(1.0);

  const isMobile = useIsMobileLayout();
  const [loading, setLoading] = useState(true);
  const [submitting, setSubmitting] = useState(false);
  const [confirmSubmit, setConfirmSubmit] = useState(false);
  const [sheetOpen, setSheetOpen] = useState(false);
  const [leftView, setLeftView] = useState<"image" | "text">("image");
  const [leftPct, setLeftPct] = useState(50);
  const [mobileSplitTab, setMobileSplitTab] = useState<"passage" | "questions">("questions");

  const draggingRef = useRef(false);
  const qStartRef = useRef<number>(Date.now());
  const remainingRef = useRef<number>(remainingMs);
  const examStageRef = useRef<ExamStage | null>(examStage);
  const autoSubmittedRef = useRef(false);
  const firedMilestonesRef = useRef<Set<string>>(new Set());
  const noticeTimerRef = useRef<number | null>(null);

  useEffect(() => {
    remainingRef.current = remainingMs;
  }, [remainingMs]);

  useEffect(() => {
    examStageRef.current = examStage;
  }, [examStage]);

  const showExamPrompt = useCallback((kind: "info" | "warn", text: string) => {
    setExamNotice({ kind, text });
    if (noticeTimerRef.current !== null) {
      window.clearTimeout(noticeTimerRef.current);
    }
    noticeTimerRef.current = window.setTimeout(() => {
      setExamNotice(null);
    }, 7000);
    if (kind === "warn") {
      toast.info(text);
    } else {
      toast.info(text);
    }
  }, []);

  useEffect(() => {
    return () => {
      if (noticeTimerRef.current !== null) {
        window.clearTimeout(noticeTimerRef.current);
      }
    };
  }, []);

  const firstReadingIdx = useMemo(() => {
    if (!session) return -1;
    return session.questions.findIndex((q) => q.part >= 5);
  }, [session]);

  const isTwoStageExam = Boolean(session?.mode === "mock_exam_200" && firstReadingIdx > 0);

  const computePersistRemainingMs = useCallback(
    (stageMs: number, stage: ExamStage | null) => {
      if (isTwoStageExam && stage === "listening") {
        return Math.max(0, stageMs) + READING_STAGE_MS;
      }
      return Math.max(0, stageMs);
    },
    [isTwoStageExam]
  );

  useEffect(() => {
    let active = true;
    setLoading(true);
    setStageTransitionOpen(false);
    setConfirmAdvanceStage(false);
    setExitModalOpen(false);
    setExitingKind(null);
    setConfirmSubmit(false);
    setExamNotice(null);
    setMockAudioRate(1.0);
    autoSubmittedRef.current = false;
    firedMilestonesRef.current = new Set();

    api
      .getSessionDetail(sessionId)
      .then((detail) => {
        if (!active) return;
        setSession(detail);

        const readingStart = detail.questions.findIndex((q) => q.part >= 5);
        const twoStage = detail.mode === "mock_exam_200" && readingStart > 0;
        const savedTotalMs = detail.remaining_ms ?? defaultDurationMs(detail.mode);

        if (twoStage) {
          const inReadingStage =
            detail.exam_stage === "reading" ||
            savedTotalMs <= READING_STAGE_MS ||
            detail.current_index >= readingStart;
          const stage: ExamStage = inReadingStage ? "reading" : "listening";
          const stageMs = inReadingStage
            ? Math.min(READING_STAGE_MS, Math.max(0, savedTotalMs))
            : Math.min(LISTENING_STAGE_MS, Math.max(0, savedTotalMs - READING_STAGE_MS));
          const startIdx = inReadingStage
            ? Math.max(readingStart, Math.min(detail.current_index, detail.questions.length - 1))
            : Math.min(Math.max(0, detail.current_index), readingStart - 1);

          setExamStage(stage);
          examStageRef.current = stage;
          setRemainingMs(stageMs);
          remainingRef.current = stageMs;
          setIndex(startIdx);
        } else {
          setExamStage(null);
          examStageRef.current = null;
          setRemainingMs(savedTotalMs);
          remainingRef.current = savedTotalMs;
          const startIdx = Math.min(detail.current_index, Math.max(0, detail.questions.length - 1));
          setIndex(startIdx);
        }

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
      const persistMs = computePersistRemainingMs(remainingRef.current, examStageRef.current);
      const report = await api.submitMockSession(sessionId, persistMs);
      onSubmitted(report);
    } catch {
      autoSubmittedRef.current = false;
      setSubmitting(false);
    }
  }, [sessionId, submitting, onSubmitted, computePersistRemainingMs]);

  const enterReadingStage = useCallback(
    async (autoTriggered: boolean) => {
      if (!session || !isTwoStageExam || firstReadingIdx < 0) return;
      if (examStageRef.current === "reading") return;

      setConfirmAdvanceStage(false);
      setSheetOpen(false);
      setExamStage("reading");
      examStageRef.current = "reading";
      setRemainingMs(READING_STAGE_MS);
      remainingRef.current = READING_STAGE_MS;
      setIndex(firstReadingIdx);
      setStageTransitionAuto(autoTriggered);
      setStageTransitionOpen(true);
      firedMilestonesRef.current = new Set();

      try {
        await api.pauseMockSession(session.id, READING_STAGE_MS, firstReadingIdx, "reading");
      } catch {
        // ignore persistence error; next answer will persist again
      }
    },
    [session, isTwoStageExam, firstReadingIdx]
  );

  // Strict countdown timer (paused during stage transition or exit choice modal)
  useEffect(() => {
    if (loading || !session || stageTransitionOpen || exitModalOpen) return;
    const timer = window.setInterval(() => {
      setRemainingMs((prev) => {
        const next = Math.max(0, prev - 1000);
        if (next === 0) {
          if (isTwoStageExam && examStageRef.current === "listening") {
            void enterReadingStage(true);
          } else if (!autoSubmittedRef.current) {
            void handleSubmitExam();
          }
        }
        return next;
      });
    }, 1000);
    return () => window.clearInterval(timer);
  }, [loading, session, stageTransitionOpen, exitModalOpen, isTwoStageExam, enterReadingStage, handleSubmitExam]);

  const currentQ: QuestionItemDto | undefined = session?.questions[index];

  // Authentic exam proctor milestone prompts
  useEffect(() => {
    if (loading || !session || stageTransitionOpen || !currentQ) return;
    const fired = firedMilestonesRef.current;

    const triggerOnce = (key: string, kind: "info" | "warn", msg: string) => {
      if (fired.has(key)) return;
      fired.add(key);
      showExamPrompt(kind, msg);
    };

    const isListeningStage =
      (isTwoStageExam && examStage === "listening") || session.mode === "mock_listening_full";
    const isReadingStage =
      (isTwoStageExam && examStage === "reading") || session.mode === "mock_full";

    if (isListeningStage) {
      if (remainingMs <= 10 * 60 * 1000 && remainingMs > 9 * 60 * 1000 + 50_000) {
        triggerOnce(
          "L-10",
          "info",
          isTwoStageExam
            ? "考场报时：第一阶段听力剩余 10 分钟，结束后将自动锁定听力"
            : "考场报时：距离听力结束还有 10 分钟"
        );
      } else if (remainingMs <= 5 * 60 * 1000 && remainingMs > 4 * 60 * 1000 + 50_000) {
        triggerOnce(
          "L-5",
          "warn",
          isTwoStageExam
            ? "听力最后 5 分钟！请检查答题卡，归零后自动锁定听力并切入阅读"
            : "听力最后 5 分钟！请抓紧检查未答题"
        );
      } else if (remainingMs <= 60 * 1000 && remainingMs > 50_000) {
        triggerOnce(
          "L-1",
          "warn",
          isTwoStageExam
            ? "听力最后 1 分钟，即将自动锁定并进入 75 分钟阅读阶段"
            : "听力最后 1 分钟，时间到将自动交卷"
        );
      }
    } else if (isReadingStage) {
      // 15 min elapsed milestone (60:00 remaining): P5 + P6 target pacing check
      if (remainingMs <= 60 * 60 * 1000 && remainingMs > 59 * 60 * 1000 + 50_000) {
        triggerOnce(
          "R-60",
          currentQ.part <= 6 ? "warn" : "info",
          currentQ.part <= 6
            ? "节奏提示：阅读已用 15 分钟，建议尽快完成 P5/P6 进入 Part 7"
            : "节奏提示：阅读已用 15 分钟，已进入 Part 7，配速非常理想！"
        );
      } else if (remainingMs <= 20 * 60 * 1000 && remainingMs > 19 * 60 * 1000 + 50_000) {
        triggerOnce("R-20", "info", "考场报时：距离阅读结束还有 20 分钟");
      } else if (remainingMs <= 15 * 60 * 1000 && remainingMs > 14 * 60 * 1000 + 50_000) {
        triggerOnce("R-15", "info", "考场报时：距离阅读结束还有 15 分钟");
      } else if (remainingMs <= 10 * 60 * 1000 && remainingMs > 9 * 60 * 1000 + 50_000) {
        triggerOnce("R-10", "warn", "考场报时：距离阅读结束还有 10 分钟，请注意未答题");
      } else if (remainingMs <= 5 * 60 * 1000 && remainingMs > 4 * 60 * 1000 + 50_000) {
        triggerOnce(
          "R-5",
          "warn",
          "考场最后 5 分钟！请检查答题卡漏答题，时间到将自动交卷"
        );
      }
    } else {
      // Mini mocks (15m / 25m)
      if (remainingMs <= 5 * 60 * 1000 && remainingMs > 4 * 60 * 1000 + 50_000) {
        triggerOnce("M-5", "warn", "考场提示：剩余最后 5 分钟，请注意时间分配");
      } else if (remainingMs <= 60 * 1000 && remainingMs > 50_000) {
        triggerOnce("M-1", "warn", "最后 1 分钟，时间到将自动交卷");
      }
    }
  }, [loading, session, stageTransitionOpen, currentQ, remainingMs, isTwoStageExam, examStage, showExamPrompt]);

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

  const [groupStart, groupEnd] = useMemo(() => {
    if (!session || !session.questions.length) return [0, 0];
    return getMockGroupRange(session.questions, index);
  }, [session, index]);

  const groupQuestions: QuestionItemDto[] = useMemo(() => {
    if (!session) return [];
    return session.questions.slice(groupStart, groupEnd + 1);
  }, [session, groupStart, groupEnd]);

  const isMultiGroup = groupQuestions.length > 1;

  // Stage bounds for two-stage full exam
  const stageMinIdx = isTwoStageExam && examStage === "reading" ? firstReadingIdx : 0;
  const stageMaxIdx =
    isTwoStageExam && examStage === "listening"
      ? firstReadingIdx - 1
      : Math.max(0, (session?.questions.length ?? 1) - 1);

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
      if (isTwoStageExam && examStage === "reading" && qIdx < firstReadingIdx) return;
      if (isTwoStageExam && examStage === "listening" && qIdx >= firstReadingIdx) return;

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
      const persistMs = computePersistRemainingMs(remainingRef.current, examStageRef.current);
      await api.saveMockAnswer(
        session.id,
        targetQ.id,
        chosen,
        flagged,
        deltaMs,
        persistMs,
        qIdx,
        examStageRef.current
      );
      // In Part 3/4 group, advance keyboard focus to next sub-question when user chooses an answer
      if (chosen !== null) {
        const [gs, ge] = getMockGroupRange(session.questions, qIdx);
        if (ge > gs && qIdx < ge) {
          setIndex(qIdx + 1);
        }
      }
    },
    [session, isTwoStageExam, examStage, firstReadingIdx, computePersistRemainingMs]
  );

  const handlePause = async () => {
    if (exitingKind) return;
    setExitingKind("pause");
    try {
      const persistMs = computePersistRemainingMs(remainingRef.current, examStageRef.current);
      await api.pauseMockSession(sessionId, persistMs, groupStart, examStageRef.current);
      toast.info("已保存模考进度，下次可从模考中心断点续考");
      onPausedExit();
    } catch (e) {
      toast.error(String(e));
      setExitingKind(null);
    }
  };

  const handleForceAbort = async () => {
    if (exitingKind) return;
    setExitingKind("abort");
    try {
      const persistMs = computePersistRemainingMs(remainingRef.current, examStageRef.current);
      const res = await api.abortMockSession(sessionId, persistMs);
      onAbortedExit(res);
    } catch (e) {
      toast.error(String(e));
      setExitingKind(null);
    }
  };

  const handleNextGroup = useCallback(() => {
    if (!session) return;
    if (groupEnd < stageMaxIdx) {
      setIndex(groupEnd + 1);
    } else if (isTwoStageExam && examStage === "listening") {
      setConfirmAdvanceStage(true);
    }
  }, [session, groupEnd, stageMaxIdx, isTwoStageExam, examStage]);

  const handlePrevGroup = useCallback(() => {
    if (!session || groupStart <= stageMinIdx) return;
    const [prevStart] = getMockGroupRange(session.questions, groupStart - 1);
    setIndex(Math.max(stageMinIdx, prevStart));
  }, [session, groupStart, stageMinIdx]);

  // Keyboard shortcuts during mock exam
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (!currentQ) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        if (exitModalOpen && !exitingKind) {
          setExitModalOpen(false);
        } else if (confirmSubmit) {
          setConfirmSubmit(false);
        } else if (confirmAdvanceStage) {
          setConfirmAdvanceStage(false);
        } else if (!stageTransitionOpen) {
          setExitModalOpen(true);
        }
        return;
      }
      if (confirmSubmit || confirmAdvanceStage || stageTransitionOpen || exitModalOpen) return;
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
  }, [
    currentQ,
    index,
    confirmSubmit,
    confirmAdvanceStage,
    stageTransitionOpen,
    exitModalOpen,
    exitingKind,
    persistChoiceFor,
    handleNextGroup,
    handlePrevGroup,
  ]);

  if (loading || !session || !currentQ) {
    return (
      <div className="flex h-full items-center justify-center text-sm text-[var(--text-secondary)]">
        正在准备考场试卷…
      </div>
    );
  }

  const answeredCount = session.questions.filter((q) => q.user_answer?.chosen).length;
  const unansweredCount = session.questions.length - answeredCount;
  const listeningQuestions = isTwoStageExam ? session.questions.slice(0, firstReadingIdx) : [];
  const readingQuestions = isTwoStageExam ? session.questions.slice(firstReadingIdx) : [];
  const listeningAnswered = listeningQuestions.filter((q) => q.user_answer?.chosen).length;
  const readingAnswered = readingQuestions.filter((q) => q.user_answer?.chosen).length;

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
              }
            : undefined
        }
        className={
          compactCard ? "glass-reading space-y-3 rounded-xl border p-4 transition-colors" : "space-y-4"
        }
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
          <div className="surface-card rounded-xl border-dashed px-4 py-3 text-[13.5px] text-[var(--text-secondary)]">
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
                      : "var(--bg-reading)",
                }}
                className={`flex w-full items-start gap-3 rounded-xl border text-left backdrop-blur-md transition-[border-color,background-color] duration-150 hover:border-[var(--border-strong)] ${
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
        <div className={isMultiGroup ? "glass-sticky sticky top-0 z-10 pb-2" : ""}>
          <ListeningPlayer
            audioId={currentQ.audio_id}
            audioUrl={currentQ.audio_url}
            durationMs={currentQ.audio_duration_ms}
            autoPlay
            playbackRate={mockAudioRate}
            onChangeRate={setMockAudioRate}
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
          disabled={groupStart <= stageMinIdx}
          onClick={handlePrevGroup}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3.5 py-2 text-[13px] text-[var(--text-secondary)] disabled:opacity-30"
        >
          <ChevronLeft size={14} />
          <span>{isMultiGroup ? "上一段" : "上一题"}</span>
        </button>

        {groupEnd < stageMaxIdx ? (
          <button
            onClick={handleNextGroup}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <span>{isMultiGroup ? "下一段" : "下一题"}</span>
            <ChevronRight size={14} />
          </button>
        ) : isTwoStageExam && examStage === "listening" ? (
          <button
            onClick={() => setConfirmAdvanceStage(true)}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <span>结束听力 · 进入阅读阶段</span>
            <ArrowRight size={14} />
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

  const renderSheetButtons = (
    slice: QuestionItemDto[],
    offset: number,
    locked: boolean,
    notStarted: boolean
  ) => (
    <div className="grid grid-cols-5 content-start gap-1.5">
      {slice.map((q, localIdx) => {
        const idx = offset + localIdx;
        const isCur = idx >= groupStart && idx <= groupEnd;
        const isAns = Boolean(q.user_answer?.chosen);
        const isFlag = Boolean(q.user_answer?.is_flagged);
        return (
          <button
            key={q.id}
            disabled={locked}
            onClick={() => {
              if (notStarted) {
                toast.info("请先完成第一阶段听力，或点击顶部「进入阅读」开启阅读阶段");
                return;
              }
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
            className={`font-mono-num rounded-lg border py-1.5 text-[12px] font-medium ${
              locked ? "cursor-not-allowed opacity-45" : notStarted ? "opacity-50" : ""
            }`}
            title={
              locked
                ? "听力阶段已结束并锁定"
                : notStarted
                  ? "第二阶段阅读尚未开始"
                  : `跳转第 ${idx + 1} 题`
            }
          >
            {idx + 1}
          </button>
        );
      })}
    </div>
  );

  return (
    <div className="relative flex h-full flex-col">
      {/* Top Exam Bar */}
      <header className="glass-chrome flex h-12 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-2.5">
          <button
            onClick={() => setExitModalOpen(true)}
            className="btn-press flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:gap-1.5 sm:px-2.5"
            title="退出考场（可选择保存进度或强制退出）"
          >
            <LogOut size={13} />
            <span>{isMobile ? "退出" : "退出考场"}</span>
          </button>
          <span className="hidden truncate text-[13px] font-medium sm:inline">{session.title}</span>
        </div>

        {/* Center Stage Badge + Countdown */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          {isTwoStageExam && examStage && (
            <span
              style={
                examStage === "listening"
                  ? {
                      backgroundColor: "var(--guess-bg)",
                      borderColor: "var(--guess-border)",
                      color: "var(--guess-fg)",
                    }
                  : {
                      backgroundColor: "var(--correct-bg)",
                      borderColor: "var(--correct-border)",
                      color: "var(--correct-fg)",
                    }
              }
              className="inline-flex items-center gap-1 rounded-md border px-1.5 py-0.5 text-[11px] font-medium sm:px-2 sm:text-[11.5px]"
            >
              {examStage === "listening" ? <Headphones size={11} /> : <BookOpen size={11} />}
              <span>
                {isMobile
                  ? examStage === "listening"
                    ? "听力"
                    : "阅读"
                  : examStage === "listening"
                    ? "第一阶段 · 听力 45m"
                    : "第二阶段 · 阅读 75m"}
              </span>
            </span>
          )}

          <span style={{ color: timerColor }} className="font-mono-num text-[15px] font-semibold sm:text-[17px]">
            {formatMs(remainingMs)}
          </span>

          <span className="font-mono-num hidden text-[12px] text-[var(--text-secondary)] sm:inline">
            {isTwoStageExam && examStage === "listening"
              ? `听力 ${listeningAnswered}/${listeningQuestions.length}`
              : isTwoStageExam && examStage === "reading"
                ? `阅读 ${readingAnswered}/${readingQuestions.length}`
                : `已答 ${answeredCount}/${session.questions.length}`}
          </span>
        </div>

        <div className="flex shrink-0 items-center gap-1.5 sm:gap-2">
          {!isMobile && isPart67 && (currentQ.passage?.source_pages.length ?? 0) > 0 && (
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
            className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] sm:gap-1.5 sm:px-2.5"
          >
            <LayoutGrid size={13} />
            <span>{isMobile ? `${answeredCount}/${session.questions.length}` : "答题卡"}</span>
          </button>

          {isTwoStageExam && examStage === "listening" ? (
            <button
              onClick={() => setConfirmAdvanceStage(true)}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-semibold sm:px-3"
            >
              <span>{isMobile ? "阅读" : "进入阅读"}</span>
              <ArrowRight size={12} />
            </button>
          ) : (
            <button
              onClick={() => setConfirmSubmit(true)}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="rounded-lg px-2.5 py-1 text-[12px] font-semibold sm:px-3 sm:text-[12.5px]"
            >
              交卷
            </button>
          )}
        </div>
      </header>

      {/* Non-intrusive Exam Proctor Milestone Prompt Bar */}
      {examNotice && (
        <div
          style={
            examNotice.kind === "warn"
              ? {
                  backgroundColor: "var(--guess-bg)",
                  borderBottomColor: "var(--guess-border)",
                  color: "var(--guess-fg)",
                }
              : {
                  backgroundColor: "var(--bg-elevated)",
                  borderBottomColor: "var(--border-subtle)",
                  color: "var(--text-primary)",
                }
          }
          className="animate-fade-up flex shrink-0 items-center justify-between border-b px-5 py-1.5 text-[12.5px] font-medium backdrop-blur-md"
        >
          <div className="flex items-center gap-2">
            <Bell size={13} className="shrink-0" />
            <span>{examNotice.text}</span>
          </div>
          <button
            type="button"
            onClick={() => setExamNotice(null)}
            className="rounded p-0.5 opacity-75 hover:opacity-100"
            title="关闭提示"
          >
            <X size={13} />
          </button>
        </div>
      )}

      {/* Main Content */}
      {isSplit ? (
        isMobile ? (
          hasPart1Photo ? (
            <div className="safe-bottom flex-1 overflow-y-auto px-3.5 py-3">
              <div className="mb-3 h-[240px] overflow-hidden rounded-xl border border-[var(--border-subtle)]">
                <PageImageViewer
                  imageFiles={currentQ.image_files}
                  filterMode={pageImgFilter}
                  onChangeFilter={onChangePageImgFilter}
                  isPhoto
                />
              </div>
              {questionPane}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              <div className="glass-chrome flex shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2">
                <div className="grid flex-1 grid-cols-2 gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                  <button
                    type="button"
                    onClick={() => setMobileSplitTab("passage")}
                    style={{
                      backgroundColor:
                        mobileSplitTab === "passage" ? "var(--bg-elevated)" : "transparent",
                      color:
                        mobileSplitTab === "passage"
                          ? "var(--text-primary)"
                          : "var(--text-secondary)",
                    }}
                    className="rounded-md py-1.5 text-[12.5px] font-medium"
                  >
                    {hasPart34Graphic ? "题干图表" : "阅读材料"}
                  </button>
                  <button
                    type="button"
                    onClick={() => setMobileSplitTab("questions")}
                    style={{
                      backgroundColor:
                        mobileSplitTab === "questions" ? "var(--bg-elevated)" : "transparent",
                      color:
                        mobileSplitTab === "questions"
                          ? "var(--text-primary)"
                          : "var(--text-secondary)",
                    }}
                    className="rounded-md py-1.5 text-[12.5px] font-medium"
                  >
                    题目作答
                  </button>
                </div>

                {mobileSplitTab === "passage" &&
                  isPart67 &&
                  (currentQ.passage?.source_pages.length ?? 0) > 0 && (
                    <button
                      type="button"
                      onClick={() => setLeftView((v) => (v === "image" ? "text" : "image"))}
                      className="btn-press flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)]"
                    >
                      {leftView === "image" ? <FileText size={12} /> : <FileImage size={12} />}
                      <span>{leftView === "image" ? "文本" : "页图"}</span>
                    </button>
                  )}
              </div>

              {mobileSplitTab === "passage" ? (
                <div className="safe-bottom min-h-0 flex-1 overflow-hidden">
                  {hasPart34Graphic && currentQ.passage ? (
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
                    <div className="glass-reading selectable-text h-full overflow-y-auto whitespace-pre-wrap px-4 py-4 text-[15px] leading-[1.78]">
                      {currentQ.passage?.passage_md ?? ""}
                    </div>
                  )}
                </div>
              ) : (
                <div className="safe-bottom min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5">
                  {questionPane}
                </div>
              )}
            </div>
          )
        ) : (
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
                <div className="glass-reading selectable-text h-full overflow-y-auto whitespace-pre-wrap px-7 py-6 text-[15.5px] leading-[1.78]">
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
        )
      ) : (
        <div className="safe-bottom flex-1 overflow-y-auto px-3.5 py-4 sm:px-6 sm:py-6">
          <div className="mx-auto max-w-[780px]">{questionPane}</div>
        </div>
      )}

      {/* Answer Sheet Drawer */}
      {sheetOpen && (
        <>
          {isMobile && (
            <div
              onClick={() => setSheetOpen(false)}
              className="glass-backdrop fixed inset-0 z-40"
            />
          )}
          <div
            style={{
              borderLeft: isMobile ? undefined : "1px solid var(--border-strong)",
              borderTop: isMobile ? "1px solid var(--border-strong)" : undefined,
            }}
            className={
              isMobile
                ? "glass-panel safe-bottom animate-slide-up fixed bottom-0 left-0 right-0 z-50 flex h-[72dvh] flex-col rounded-t-2xl p-4"
                : "glass-drawer animate-slide-left fixed bottom-0 right-0 top-12 z-40 flex w-80 flex-col p-4"
            }
          >
          <div className="mb-3 flex items-center justify-between">
            <span className="text-[13.5px] font-semibold">模考答题卡</span>
            <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
              总已答 {answeredCount}/{session.questions.length}
            </span>
          </div>

          <div className="flex-1 space-y-4 overflow-y-auto pr-0.5">
            {isTwoStageExam ? (
              <>
                <div>
                  <div className="mb-2 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1">
                      {examStage === "reading" ? <Lock size={11} /> : <Headphones size={11} />}
                      <span>
                        第一阶段 · 听力{examStage === "reading" ? "（已锁定）" : ""}
                      </span>
                    </span>
                    <span className="font-mono-num text-[var(--text-muted)]">
                      {listeningAnswered}/{listeningQuestions.length}
                    </span>
                  </div>
                  {renderSheetButtons(listeningQuestions, 0, examStage === "reading", false)}
                </div>

                <div className="border-t border-[var(--border-subtle)] pt-3">
                  <div className="mb-2 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-secondary)]">
                    <span className="flex items-center gap-1">
                      <BookOpen size={11} />
                      <span>
                        第二阶段 · 阅读{examStage === "listening" ? "（未开启）" : ""}
                      </span>
                    </span>
                    <span className="font-mono-num text-[var(--text-muted)]">
                      {readingAnswered}/{readingQuestions.length}
                    </span>
                  </div>
                  {renderSheetButtons(
                    readingQuestions,
                    firstReadingIdx,
                    false,
                    examStage === "listening"
                  )}
                </div>
              </>
            ) : (
              renderSheetButtons(session.questions, 0, false, false)
            )}
          </div>

          <div className="mt-3 flex items-center justify-between border-t border-[var(--border-subtle)] pt-3 text-[11px] text-[var(--text-muted)]">
            <span>亮底: 已答</span>
            <span className="text-[var(--guess-fg)]">琥珀: 标疑</span>
            <span>暗底: 未答</span>
          </div>
          </div>
        </>
      )}

      {/* Confirm Early Advance from Listening Stage -> Reading Stage */}
      {confirmAdvanceStage && (
        <div className="glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="glass-panel animate-scale-in w-full max-w-md rounded-2xl border border-[var(--border-strong)] p-6">
            <div className="flex items-center gap-2 text-[15px] font-semibold">
              <AlertTriangle size={18} className="text-[var(--guess-fg)]" />
              <span>提前结束听力并进入阅读阶段？</span>
            </div>
            <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              当前听力阶段已答{" "}
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                {listeningAnswered}/{listeningQuestions.length}
              </span>{" "}
              题（剩余 {formatMs(remainingMs)}）。按正式托业规则，进入第二阶段阅读（独立 75 分钟）后，
              <strong className="text-[var(--text-primary)]">听力答题卡将被锁定且不可返回修改</strong>。
            </p>
            <div className="mt-5 flex justify-end gap-2">
              <button
                onClick={() => setConfirmAdvanceStage(false)}
                className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] text-[var(--text-secondary)]"
              >
                继续检查听力
              </button>
              <button
                onClick={() => void enterReadingStage(false)}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1 rounded-lg px-4 py-1.5 text-[13px] font-semibold"
              >
                <span>锁定听力并进入阅读</span>
                <ArrowRight size={13} />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Stage 1 -> Stage 2 Transition Brief Modal (timer paused until user clicks Start Reading) */}
      {stageTransitionOpen && (
        <div className="glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="glass-panel animate-scale-in w-full max-w-md rounded-2xl border border-[var(--border-strong)] p-6">
            <div className="flex items-center gap-2 text-[15.5px] font-semibold">
              <Lock size={17} className="text-[var(--guess-fg)]" />
              <span>
                {stageTransitionAuto
                  ? "第一阶段听力 45 分钟已结束"
                  : "第一阶段听力已完成并锁定"}
              </span>
            </div>
            <p className="mt-2.5 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              听力部分已作答{" "}
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                {listeningAnswered} / {listeningQuestions.length}
              </span>{" "}
              题并自动锁定。接下来进入 <strong className="text-[var(--text-primary)]">第二阶段阅读考场（独立限时 75 分钟）</strong>。
            </p>
            <div className="mt-3.5 space-y-1 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12px] text-[var(--text-secondary)]">
              <div className="font-medium text-[var(--text-primary)]">推荐考场节奏（915 分策略）：</div>
              <div>• Q101–148（P5 + P6）：控制在 15 分钟内完成</div>
              <div>• Q149–170（P7 短文）：先看题再回原文定位</div>
              <div>• Q171–200（P7 长文/多篇）：先通读全文再做题，最后 20/15/10/5 分钟系统自动报时</div>
            </div>
            <button
              onClick={() => {
                setStageTransitionOpen(false);
                qStartRef.current = Date.now();
                showExamPrompt("info", "第二阶段阅读开始（75 分钟）· 目标：15 分钟内完成 P5/P6");
              }}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="btn-press mt-5 flex w-full items-center justify-center gap-1.5 rounded-lg py-2.5 text-[13.5px] font-semibold"
            >
              <BookOpen size={14} />
              <span>开始 75 分钟阅读考场</span>
            </button>
          </div>
        </div>
      )}

      {/* Exit Choice Modal: Save Progress vs Force Exit */}
      {exitModalOpen && (
        <div
          onMouseDown={(e) => {
            if (e.target === e.currentTarget && !exitingKind) setExitModalOpen(false);
          }}
          className="glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4"
        >
          <div className="glass-panel animate-scale-in w-full max-w-md rounded-2xl border border-[var(--border-strong)] p-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 text-[15.5px] font-semibold">
                <LogOut size={17} className="text-[var(--text-secondary)]" />
                <span>退出当前模考</span>
              </div>
              <button
                type="button"
                disabled={Boolean(exitingKind)}
                onClick={() => setExitModalOpen(false)}
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X size={14} />
              </button>
            </div>

            <p className="mt-2 text-[13px] leading-relaxed text-[var(--text-secondary)]">
              当前已作答{" "}
              <span className="font-mono-num font-semibold text-[var(--text-primary)]">
                {answeredCount} / {session.questions.length}
              </span>{" "}
              题（倒计时已暂停）。请选择退出方式：
            </p>

            <div className="mt-4 space-y-2.5">
              <button
                type="button"
                disabled={Boolean(exitingKind)}
                onClick={() => void handlePause()}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="btn-press flex w-full items-start gap-3 rounded-xl px-4 py-3 text-left disabled:opacity-50"
              >
                <Pause size={16} className="mt-0.5 shrink-0" />
                <div>
                  <div className="text-[13.5px] font-semibold">
                    {exitingKind === "pause" ? "正在保存进度…" : "保存进度，下次继续"}
                  </div>
                  <div className="mt-0.5 text-[11.5px] opacity-80">
                    保留当前已选答案、阶段与剩余时间，可随时从模考大厅断点续考
                  </div>
                </div>
              </button>

              <button
                type="button"
                disabled={Boolean(exitingKind)}
                onClick={() => void handleForceAbort()}
                style={{
                  backgroundColor: "var(--wrong-bg)",
                  borderColor: "var(--wrong-border)",
                  color: "var(--wrong-fg)",
                }}
                className="btn-press flex w-full items-start gap-3 rounded-xl border px-4 py-3 text-left disabled:opacity-50"
              >
                <AlertTriangle size={16} className="mt-0.5 shrink-0" />
                <div>
                  <div className="text-[13.5px] font-semibold">
                    {exitingKind === "abort" ? "正在结算已答题目…" : "强制退出（不记成绩与进度）"}
                  </div>
                  <div className="mt-0.5 text-[11.5px] opacity-85">
                    {answeredCount > 0
                      ? `仅展示已作答 ${answeredCount} 题的对错结果；不保存本次考试成绩、不入错题库、不保留进度`
                      : "直接放弃本场模考，不保存任何记录与进度"}
                  </div>
                </div>
              </button>
            </div>

            <div className="mt-4 flex justify-end">
              <button
                type="button"
                disabled={Boolean(exitingKind)}
                onClick={() => setExitModalOpen(false)}
                className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
              >
                继续作答
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Submit Confirm Modal */}
      {confirmSubmit && (
        <div className="glass-backdrop fixed inset-0 z-50 flex items-center justify-center p-4">
          <div className="glass-panel animate-scale-in w-full max-w-sm rounded-2xl border border-[var(--border-strong)] p-6">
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
