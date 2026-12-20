import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import {
  ArrowLeft,
  ArrowRight,
  CheckCircle2,
  ChevronLeft,
  ChevronRight,
  Eye,
  EyeOff,
  FileImage,
  FileText,
  Headphones,
  HelpCircle,
  RotateCcw,
  Trophy,
  Volume2,
  XCircle,
} from "lucide-react";
import { AiExplainDrawer } from "../components/AiExplainDrawer";
import { ExplanationPanel } from "../components/ExplanationPanel";
import { ListeningPlayer } from "../components/ListeningPlayer";
import { MarkdownView } from "../components/MarkdownView";
import { PageImageViewer } from "../components/PageImageViewer";
import { api } from "../lib/api";
import { useIsMobileLayout } from "../lib/platform";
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
  audioAutoPlay: boolean;
  audioRate: number;
  listeningBlindRetry: boolean;
  onChangeAudioAutoPlay: (v: boolean) => void;
  onChangeAudioRate: (r: number) => void;
  onChangeListeningBlindRetry: (v: boolean) => void;
  onExit: () => void;
  onQuickMore: () => Promise<void>;
  onGoWrongBook: () => void;
  onActiveQuestionChange?: (ctx: { id: string; stem: string } | null) => void;
}

const OPTION_KEYS_4 = ["A", "B", "C", "D"] as const;
const OPTION_KEYS_3 = ["A", "B", "C"] as const;
const AUDIO_RATES = [0.8, 1.0, 1.15, 1.25, 1.5] as const;

function formatSeconds(sec: number): string {
  const m = Math.floor(sec / 60);
  const s = sec % 60;
  return `${String(m).padStart(2, "0")}:${String(s).padStart(2, "0")}`;
}

/**
 * Find the contiguous slice [start, end] belonging to the same Part 3/4 listening passage.
 * All other parts return single-item range [idx, idx].
 */
function getDisplayGroupRange(questions: QuestionItemDto[], idx: number): [number, number] {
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

export function PracticePage({
  sessionId,
  pageImgFilter,
  onChangePageImgFilter,
  audioAutoPlay,
  audioRate,
  listeningBlindRetry,
  onChangeAudioAutoPlay,
  onChangeAudioRate,
  onChangeListeningBlindRetry,
  onExit,
  onQuickMore,
  onGoWrongBook,
  onActiveQuestionChange,
}: PracticePageProps) {
  const [session, setSession] = useState<SessionDetailDto | null>(null);
  const [index, setIndex] = useState(0);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  // Per-question UI states keyed by question.id (supports multi-question Part 3/4 groups cleanly)
  const [expandedExplMap, setExpandedExplMap] = useState<Record<string, boolean>>({});
  const [preGuessMap, setPreGuessMap] = useState<Record<string, boolean>>({});
  const [retryWrongMap, setRetryWrongMap] = useState<Record<string, string[]>>({});
  const [retrySolvedMap, setRetrySolvedMap] = useState<Record<string, string>>({});
  const [bannerMap, setBannerMap] = useState<
    Record<string, { kind: "cooldown" | "mastered" | "guessed"; text: string }>
  >({});
  const [aiQuestionId, setAiQuestionId] = useState<string | null>(null);
  const [finishedScreen, setFinishedScreen] = useState(false);

  // Listening state: transcript is ALWAYS hidden by default; clicking reveal replays from 00:00
  const [transcriptVisible, setTranscriptVisible] = useState(false);
  const [replaySignal, setReplaySignal] = useState(0);
  const [togglePlaySignal, setTogglePlaySignal] = useState(0);
  const lastAudioIdRef = useRef<string | null>(null);

  // Split pane state
  const isMobile = useIsMobileLayout();
  const [leftView, setLeftView] = useState<"image" | "text">("image");
  const [leftPct, setLeftPct] = useState(50);
  const [mobileSplitTab, setMobileSplitTab] = useState<"passage" | "questions">("questions");
  const draggingRef = useRef(false);

  // Timing
  const [elapsedSessionSec, setElapsedSessionSec] = useState(0);
  const questionStartRef = useRef<number>(Date.now());

  useEffect(() => {
    let active = true;
    setLoading(true);
    setFinishedScreen(false);
    setExpandedExplMap({});
    setPreGuessMap({});
    setRetryWrongMap({});
    setRetrySolvedMap({});
    setBannerMap({});
    setAiQuestionId(null);
    lastAudioIdRef.current = null;
    api
      .getSessionDetail(sessionId)
      .then((detail) => {
        if (!active) return;
        setSession(detail);
        const firstUnanswered = detail.questions.findIndex((q) => !q.user_answer);
        const startIdx =
          firstUnanswered >= 0
            ? firstUnanswered
            : Math.min(detail.current_index, Math.max(0, detail.questions.length - 1));
        setIndex(startIdx);
        // Initialize pre-existing guess & reading explanation states
        const initGuess: Record<string, boolean> = {};
        const initExpl: Record<string, boolean> = {};
        for (const q of detail.questions) {
          if (q.user_answer?.is_guessed) initGuess[q.id] = true;
          if (q.user_answer && q.part >= 5) initExpl[q.id] = true;
        }
        setPreGuessMap(initGuess);
        setExpandedExplMap(initExpl);
        setTranscriptVisible(false);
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

  // Contiguous group for Part 3/4 (all 3 questions of the same conversation/talk shown together!)
  const [groupStart, groupEnd] = useMemo(() => {
    if (!session || !session.questions.length) return [0, 0];
    return getDisplayGroupRange(session.questions, index);
  }, [session, index]);

  const groupQuestions: QuestionItemDto[] = useMemo(() => {
    if (!session) return [];
    return session.questions.slice(groupStart, groupEnd + 1);
  }, [session, groupStart, groupEnd]);

  const isMultiGroup = groupQuestions.length > 1;
  const isListening = Boolean(currentQ && currentQ.part >= 1 && currentQ.part <= 4);

  // Sync per-group state when switching to a new question / new listening passage
  useEffect(() => {
    if (!currentQ) {
      onActiveQuestionChange?.(null);
      return;
    }
    onActiveQuestionChange?.({ id: currentQ.id, stem: currentQ.stem_md });
    questionStartRef.current = Date.now();

    const qIsListening = currentQ.part >= 1 && currentQ.part <= 4;
    if (qIsListening) {
      const unitKey = currentQ.audio_id ?? currentQ.id;
      if (lastAudioIdRef.current !== unitKey) {
        lastAudioIdRef.current = unitKey;
        setTranscriptVisible(false);
        const hasGraphic = (currentQ.passage?.image_files?.length ?? 0) > 0;
        if (currentQ.part === 3 || currentQ.part === 4) {
          setLeftView(hasGraphic ? "image" : "text");
        }
      }
    } else {
      lastAudioIdRef.current = null;
      if (currentQ.passage) {
        if (currentQ.passage.source_pages.length === 0) {
          setLeftView("text");
        } else if (currentQ.passage.image_only) {
          setLeftView("image");
        }
      }
    }
    return () => onActiveQuestionChange?.(null);
  }, [index, currentQ?.id, onActiveQuestionChange]);

  // Split-pane drag handlers
  useEffect(() => {
    const onMove = (e: MouseEvent) => {
      if (!draggingRef.current) return;
      const pct = (e.clientX / window.innerWidth) * 100;
      setLeftPct(Math.max(32, Math.min(68, pct)));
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

  const handleRevealTranscriptAndReplay = useCallback(() => {
    setTranscriptVisible(true);
    if (currentQ && (currentQ.part === 3 || currentQ.part === 4)) {
      setLeftView("text");
      if (isMobile) {
        setMobileSplitTab("passage");
      }
    }
    setReplaySignal((n) => n + 1);
  }, [currentQ, isMobile]);

  const handleToggleTranscriptShortcut = useCallback(() => {
    if (!transcriptVisible) {
      handleRevealTranscriptAndReplay();
    } else {
      setTranscriptVisible(false);
    }
  }, [transcriptVisible, handleRevealTranscriptAndReplay]);

  const handleRevealAnswer = useCallback((qid: string, openExplanation = true) => {
    setRetryWrongMap((prev) => {
      if (!(qid in prev)) return prev;
      const next = { ...prev };
      delete next[qid];
      return next;
    });
    if (openExplanation) {
      setExpandedExplMap((m) => ({ ...m, [qid]: true }));
    }
  }, []);

  const handleChooseFor = useCallback(
    async (qIdx: number, letter: string) => {
      if (!session) return;
      const targetQ = session.questions[qIdx];
      if (!targetQ) return;
      if (targetQ.part === 2 && letter === "D") return;

      // Case 2: Blind-retry attempt on an already-submitted listening wrong question
      const pendingTried = retryWrongMap[targetQ.id];
      if (targetQ.user_answer) {
        if (!pendingTried || pendingTried.includes(letter)) return;
        if (letter === targetQ.answer) {
          setRetryWrongMap((prev) => {
            const next = { ...prev };
            delete next[targetQ.id];
            return next;
          });
          setRetrySolvedMap((prev) => ({ ...prev, [targetQ.id]: letter }));
          setBannerMap((m) => ({
            ...m,
            [targetQ.id]: {
              kind: "mastered",
              text: "重听后选对了！因首遍作答有误，本题已自动收录错题库供日后巩固",
            },
          }));
        } else {
          setRetryWrongMap((prev) => ({
            ...prev,
            [targetQ.id]: [...(prev[targetQ.id] ?? []), letter],
          }));
        }
        return;
      }

      const isGuessed = Boolean(preGuessMap[targetQ.id]);
      const elapsedMs = Date.now() - questionStartRef.current;
      questionStartRef.current = Date.now();
      try {
        const res: SubmitAnswerResult = await api.submitAnswer(
          session.id,
          targetQ.id,
          letter,
          isGuessed,
          elapsedMs
        );
        setSession((prev) => {
          if (!prev) return prev;
          const nextQuestions = prev.questions.map((q, i) =>
            i === qIdx
              ? {
                  ...q,
                  user_answer: {
                    chosen: letter,
                    is_correct: res.is_correct,
                    is_guessed: isGuessed,
                    is_flagged: false,
                    elapsed_ms: elapsedMs,
                  },
                  wrong_meta: res.wrong_meta,
                }
              : q
          );
          return { ...prev, questions: nextQuestions };
        });

        const holdBlindRetry = targetQ.part <= 4 && !res.is_correct && listeningBlindRetry;
        if (holdBlindRetry) {
          setRetryWrongMap((prev) => ({ ...prev, [targetQ.id]: [letter] }));
        } else if (targetQ.part >= 5) {
          // For Reading, auto-expand explanation; for Listening, keep hidden until user toggles E / reveals transcript
          setExpandedExplMap((m) => ({ ...m, [targetQ.id]: true }));
        }

        if (res.just_mastered) {
          setBannerMap((m) => ({
            ...m,
            [targetQ.id]: {
              kind: "mastered",
              text: "跨天连续答对 2 次，该错题已自动标记「已掌握」",
            },
          }));
        } else if (res.cooldown_blocked) {
          setBannerMap((m) => ({
            ...m,
            [targetQ.id]: {
              kind: "cooldown",
              text: "今日已巩固过该错题，明天再答对一次即可自动掌握",
            },
          }));
        } else if (res.is_correct && isGuessed) {
          setBannerMap((m) => ({
            ...m,
            [targetQ.id]: {
              kind: "guessed",
              text: "已标记为「蒙对/不稳」，强制收入错题库待后续巩固",
            },
          }));
        }

        // In multi-question Part 3/4 groups, auto-focus keyboard pointer to the next unanswered question in the same group
        const [gs, ge] = getDisplayGroupRange(session.questions, qIdx);
        if (ge > gs) {
          for (let k = gs; k <= ge; k++) {
            if (k !== qIdx && !session.questions[k].user_answer) {
              setIndex(k);
              break;
            }
          }
        }
      } catch (e) {
        setError(String(e));
      }
    },
    [session, preGuessMap, listeningBlindRetry, retryWrongMap]
  );

  const handleToggleGuessFor = useCallback(
    async (qIdx: number) => {
      if (!session) return;
      const targetQ = session.questions[qIdx];
      if (!targetQ) return;
      const nextVal = !Boolean(preGuessMap[targetQ.id]);
      setPreGuessMap((m) => ({ ...m, [targetQ.id]: nextVal }));
      if (targetQ.user_answer) {
        try {
          const wm = await api.toggleGuessFlag(session.id, targetQ.id, nextVal);
          setSession((prev) => {
            if (!prev) return prev;
            return {
              ...prev,
              questions: prev.questions.map((q, i) =>
                i === qIdx
                  ? {
                      ...q,
                      user_answer: q.user_answer
                        ? { ...q.user_answer, is_guessed: nextVal }
                        : null,
                      wrong_meta: wm,
                    }
                  : q
              ),
            };
          });
          if (nextVal) {
            setBannerMap((m) => ({
              ...m,
              [targetQ.id]: {
                kind: "guessed",
                text: "已标记「蒙对/不稳」，同步收录至错题库",
              },
            }));
          }
        } catch (e) {
          setError(String(e));
        }
      }
    },
    [session, preGuessMap]
  );

  const handleNext = useCallback(() => {
    if (!session) return;
    if (groupEnd + 1 < session.questions.length) {
      setIndex(groupEnd + 1);
    } else {
      setFinishedScreen(true);
    }
  }, [session, groupEnd]);

  const handlePrev = useCallback(() => {
    if (!session || groupStart <= 0) return;
    const [prevStart] = getDisplayGroupRange(session.questions, groupStart - 1);
    setIndex(prevStart);
  }, [session, groupStart]);

  // Full keyboard flow (supports single questions AND Part 3/4 multi-question groups)
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (finishedScreen) return;
      if (e.target instanceof HTMLInputElement || e.target instanceof HTMLTextAreaElement) return;
      const k = e.key.toLowerCase();
      if (k === "escape") {
        onExit();
        return;
      }
      if (!session || !currentQ) return;
      const qIsListening = currentQ.part >= 1 && currentQ.part <= 4;

      // In a Part 3/4 group, keyboard picks the focused unanswered/retrying question
      let targetIdx = index;
      const isPendingForInput = (q: QuestionItemDto) =>
        !q.user_answer || Boolean(retryWrongMap[q.id]);
      if (isMultiGroup && !isPendingForInput(currentQ)) {
        const firstPending = groupQuestions.findIndex(isPendingForInput);
        if (firstPending >= 0) targetIdx = groupStart + firstPending;
      }
      const targetQ = session.questions[targetIdx];
      const allGroupRevealed = groupQuestions.every(
        (q) => Boolean(q.user_answer) && !retryWrongMap[q.id]
      );

      if (targetQ && isPendingForInput(targetQ)) {
        if (k === "1" || k === "a") void handleChooseFor(targetIdx, "A");
        else if (k === "2" || k === "b") void handleChooseFor(targetIdx, "B");
        else if (k === "3" || k === "c") void handleChooseFor(targetIdx, "C");
        else if ((k === "4" || k === "d") && targetQ.part !== 2) void handleChooseFor(targetIdx, "D");
      } else if (allGroupRevealed) {
        if (k === "enter" || k === " ") {
          e.preventDefault();
          handleNext();
        }
      }

      if (qIsListening) {
        if (k === "t") {
          e.preventDefault();
          handleToggleTranscriptShortcut();
          return;
        } else if (k === "r") {
          e.preventDefault();
          setReplaySignal((n) => n + 1);
          return;
        } else if (k === "p") {
          e.preventDefault();
          setTogglePlaySignal((n) => n + 1);
          return;
        } else if (k === "[" || k === "]") {
          e.preventDefault();
          let curRateIdx = 1;
          for (let i = 0; i < AUDIO_RATES.length; i++) {
            if (Math.abs(AUDIO_RATES[i] - audioRate) < Math.abs(AUDIO_RATES[curRateIdx] - audioRate)) {
              curRateIdx = i;
            }
          }
          const nextIdx =
            k === "["
              ? Math.max(0, curRateIdx - 1)
              : Math.min(AUDIO_RATES.length - 1, curRateIdx + 1);
          onChangeAudioRate(AUDIO_RATES[nextIdx]);
          return;
        }
      }

      if (k === "e" && currentQ.user_answer) {
        if (retryWrongMap[currentQ.id]) {
          handleRevealAnswer(currentQ.id, true);
        } else {
          setExpandedExplMap((m) => ({ ...m, [currentQ.id]: !m[currentQ.id] }));
        }
      } else if (k === "a" && currentQ.user_answer && !retryWrongMap[currentQ.id]) {
        setAiQuestionId((cur) => (cur === currentQ.id ? null : currentQ.id));
      } else if (k === "m") {
        void handleToggleGuessFor(targetIdx);
      } else if (k === "arrowright") {
        handleNext();
      } else if (k === "arrowleft") {
        handlePrev();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [
    session,
    currentQ,
    index,
    groupStart,
    groupQuestions,
    isMultiGroup,
    finishedScreen,
    retryWrongMap,
    audioRate,
    onChangeAudioRate,
    handleChooseFor,
    handleRevealAnswer,
    handleNext,
    handlePrev,
    handleToggleGuessFor,
    handleToggleTranscriptShortcut,
    onExit,
  ]);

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
        <div className="glass-panel w-full max-w-md rounded-2xl border border-[var(--border-strong)] p-7 text-center">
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
              手感不错，再来 5 题速刷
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

  const progressPct = Math.round(((groupEnd + 1) / session.questions.length) * 100);
  const hasPart1Photo = currentQ.part === 1 && currentQ.image_files.length > 0;
  const isPart34 = currentQ.part === 3 || currentQ.part === 4;
  const isPart67 = currentQ.part === 6 || currentQ.part === 7;
  const isSplit = Boolean(currentQ.passage || hasPart1Photo);

  const aiTargetQ = aiQuestionId
    ? session.questions.find((q) => q.id === aiQuestionId) ?? currentQ
    : currentQ;

  // Action buttons inside ListeningPlayer for revealing transcript + immediate replay
  const listeningTranscriptActions = isListening ? (
    transcriptVisible ? (
      <>
        <button
          onClick={() => setReplaySignal((n) => n + 1)}
          style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
        >
          <RotateCcw size={13} />
          <span>再朗诵一遍</span>
          <span className="kbd-cap ml-0.5 !border-black/20 !bg-black/15 !text-inherit">R</span>
        </button>
        <button
          onClick={() => setTranscriptVisible(false)}
          className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
        >
          <EyeOff size={13} />
          <span>隐藏原文</span>
        </button>
      </>
    ) : (
      <>
        <button
          onClick={handleRevealTranscriptAndReplay}
          style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
          title="显示听力原文并立即从头再朗读一遍 (快捷键 T)"
        >
          <Volume2 size={13} />
          <span>显示原文并再朗诵一遍</span>
          <span className="kbd-cap ml-0.5 !border-black/20 !bg-black/15 !text-inherit">T</span>
        </button>
        <button
          onClick={() => {
            setTranscriptVisible(true);
            if (isPart34) setLeftView("text");
          }}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          title="仅显示原文，不重播"
        >
          <Eye size={13} />
          <span>仅看原文</span>
        </button>
      </>
    )
  ) : null;

  // Render a single question block (used both for standalone parts and each sub-question in Part 3/4 groups)
  const renderQuestionBlock = (q: QuestionItemDto, qIdx: number, compactGroupCard: boolean) => {
    const qUserAns = q.user_answer;
    const qGuess = Boolean(preGuessMap[q.id]);
    const qExplOpen = Boolean(expandedExplMap[q.id]);
    const qBanner = bannerMap[q.id];
    const qRetryTried = retryWrongMap[q.id];
    const isBlindPending = Boolean(qUserAns && qRetryTried && qRetryTried.length > 0);
    const isRevealed = Boolean(qUserAns && !isBlindPending);
    const solvedOnRetry = Boolean(retrySolvedMap[q.id]);
    const optKeys = q.part === 2 ? OPTION_KEYS_3 : OPTION_KEYS_4;
    const isFocusedInGroup = compactGroupCard && qIdx === index;

    return (
      <div
        key={q.id}
        onClick={() => {
          if (compactGroupCard && qIdx !== index) setIndex(qIdx);
        }}
        style={
          compactGroupCard
            ? {
                borderColor: isFocusedInGroup ? "var(--border-strong)" : "var(--border-subtle)",
              }
            : undefined
        }
        className={
          compactGroupCard
            ? "glass-reading space-y-3 rounded-xl border p-4 transition-colors"
            : "space-y-4"
        }
      >
        {/* Meta row */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2">
            <span className="font-mono-num flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] font-medium">
              {q.part <= 4 && <Headphones size={12} className="text-[var(--text-secondary)]" />}
              <span>
                {q.test_no > 0 ? `Test ${String(q.test_no).padStart(2, "0")}` : "扩展题库"} · P
                {q.part} · Q{q.q_no}
              </span>
            </span>
            <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[12px] text-[var(--text-secondary)]">
              {q.category}
            </span>
            {q.wrong_meta.in_wrong_book && !q.wrong_meta.mastered && (
              <span
                style={{
                  backgroundColor: "var(--guess-bg)",
                  color: "var(--guess-fg)",
                  border: "1px solid var(--guess-border)",
                }}
                className="font-mono-num rounded-md px-2 py-0.5 text-[11.5px]"
              >
                错题连对 {q.wrong_meta.correct_streak}/2
              </span>
            )}
          </div>

          <button
            onClick={(e) => {
              e.stopPropagation();
              void handleToggleGuessFor(qIdx);
            }}
            style={{
              backgroundColor: qGuess ? "var(--guess-bg)" : "transparent",
              color: qGuess ? "var(--guess-fg)" : "var(--text-secondary)",
              borderColor: qGuess ? "var(--guess-border)" : "var(--border-subtle)",
            }}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors hover:border-[var(--border-strong)]"
            title="快捷键 M：即使答对也强制收入错题库"
          >
            <HelpCircle size={13} />
            <span>{qGuess ? "已标蒙对" : "蒙对/不稳"}</span>
            {(!compactGroupCard || isFocusedInGroup) && <span className="kbd-cap ml-0.5">M</span>}
          </button>
        </div>

        {/* Stem */}
        {q.part === 1 ? (
          <div className="text-[14px] text-[var(--text-secondary)]">
            请观察左侧照片并听音频，选出最准确描述画面内容的句子：
          </div>
        ) : q.part === 2 ? (
          transcriptVisible ? (
            <div className="glass-reading selectable-text rounded-xl border border-[var(--border-strong)] px-4 py-3 text-[16.5px] leading-[1.65] text-[var(--text-primary)]">
              <div className="mb-1 text-[11px] font-medium text-[var(--text-muted)]">问句原文</div>
              {q.stem_md}
            </div>
          ) : (
            <div className="surface-card flex items-center gap-2.5 rounded-xl border-dashed px-4 py-3 text-[13.5px] text-[var(--text-secondary)]">
              <Headphones size={15} className="shrink-0 text-[var(--text-muted)]" />
              <span>盲听应答中 · 问句与选项原文已隐藏（听不清可点击上方「显示原文并再朗诵一遍」）</span>
            </div>
          )
        ) : q.stem_md ? (
          <div
            className={`selectable-text font-normal tracking-[-0.005em] text-[var(--text-primary)] ${
              compactGroupCard ? "text-[15.5px] leading-[1.6]" : "text-[17px] leading-[1.7]"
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

        {/* Options */}
        <div className={compactGroupCard ? "space-y-2" : "space-y-2.5"}>
          {optKeys.map((letter, oIdx) => {
            const hideOptionText = (q.part === 1 || q.part === 2) && !transcriptVisible;
            const text = hideOptionText ? `听音辨析选项 ${letter}` : q.options[letter] ?? "";
            const isChosen = qUserAns?.chosen === letter;
            const isAnswer = q.answer === letter;
            const isTriedWrong = Boolean(isBlindPending && qRetryTried?.includes(letter));
            const optionDisabled = isRevealed || isTriedWrong;

            let borderColor = "var(--border-subtle)";
            let bgColor = compactGroupCard ? "var(--bg-canvas)" : "var(--bg-reading)";
            if (isBlindPending) {
              if (isTriedWrong) {
                borderColor = "var(--wrong-border)";
                bgColor = "var(--wrong-bg)";
              }
            } else if (isRevealed) {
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
                disabled={optionDisabled}
                onClick={(e) => {
                  e.stopPropagation();
                  void handleChooseFor(qIdx, letter);
                }}
                style={{ borderColor, backgroundColor: bgColor }}
                className={`group flex w-full items-start justify-between gap-3 rounded-xl border text-left backdrop-blur-md transition-[border-color,background-color,box-shadow] duration-150 enabled:hover:border-[var(--border-strong)] enabled:hover:bg-[var(--bg-elevated)] ${
                  compactGroupCard ? "px-3.5 py-2.5" : "px-4 py-3"
                }`}
              >
                <div className="flex items-start gap-3">
                  <span className="kbd-cap mt-0.5 shrink-0">{letter}</span>
                  <span
                    className={
                      hideOptionText
                        ? "text-[14px] text-[var(--text-muted)]"
                        : `selectable-text leading-[1.5] text-[var(--text-primary)] ${
                            compactGroupCard ? "text-[14.5px]" : "text-[15px]"
                          }`
                    }
                  >
                    {text}
                  </span>
                </div>

                <div className="mt-0.5 shrink-0">
                  {isBlindPending && isTriedWrong && (
                    <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--wrong-fg)]">
                      <XCircle size={15} />
                      <span>已排除</span>
                    </span>
                  )}
                  {isRevealed && isAnswer && (
                    <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--correct-fg)]">
                      <CheckCircle2 size={15} />
                      <span>{solvedOnRetry ? "重听答对" : "正确"}</span>
                    </span>
                  )}
                  {isRevealed && isChosen && !isAnswer && (
                    <span className="flex items-center gap-1 text-[12px] font-medium text-[var(--wrong-fg)]">
                      <XCircle size={15} />
                      <span>{solvedOnRetry ? "首遍误选" : "你的选择"}</span>
                    </span>
                  )}
                  {!optionDisabled && (!compactGroupCard || isFocusedInGroup) && (
                    <span className="font-mono-num text-[11px] text-[var(--text-muted)] opacity-0 transition-opacity group-hover:opacity-100">
                      按 {oIdx + 1}
                    </span>
                  )}
                </div>
              </button>
            );
          })}
        </div>

        {/* Blind-retry bar for wrong listening attempt (no spoiler until user retries or reveals) */}
        {isBlindPending && (
          <div
            style={{
              borderColor: "var(--guess-border)",
              backgroundColor: "var(--guess-bg)",
            }}
            className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border px-3.5 py-2.5"
          >
            <div className="text-[12.5px] font-medium text-[var(--guess-fg)]">
              第 {qRetryTried?.length ?? 1} 次作答有误 · 正确答案已隐藏，请盲听重选或手动揭晓
            </div>
            <div className="flex items-center gap-2">
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  setReplaySignal((n) => n + 1);
                }}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="btn-press flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold hover:opacity-90"
              >
                <RotateCcw size={12.5} />
                <span>重听再选</span>
                {(!compactGroupCard || isFocusedInGroup) && (
                  <span className="kbd-cap ml-0.5 !border-black/20 !bg-black/15 !text-inherit">R</span>
                )}
              </button>
              <button
                type="button"
                onClick={(e) => {
                  e.stopPropagation();
                  handleRevealAnswer(q.id, true);
                }}
                className="btn-press flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
              >
                <Eye size={12.5} />
                <span>手动揭晓答案</span>
                {(!compactGroupCard || isFocusedInGroup) && <span className="kbd-cap ml-0.5">E</span>}
              </button>
            </div>
          </div>
        )}

        {/* Cooldown / Mastered / Guessed Banner */}
        {qBanner && (
          <div
            style={{
              backgroundColor:
                qBanner.kind === "mastered" ? "var(--correct-bg)" : "var(--guess-bg)",
              borderColor:
                qBanner.kind === "mastered" ? "var(--correct-border)" : "var(--guess-border)",
              color: qBanner.kind === "mastered" ? "var(--correct-fg)" : "var(--guess-fg)",
            }}
            className="rounded-lg border px-3.5 py-2 text-[12.5px] font-medium"
          >
            {qBanner.text}
          </div>
        )}

        {/* Per-question explanation action row */}
        {isRevealed && (
          <div className="flex flex-wrap items-center justify-between gap-2 pt-0.5">
            <div className="flex items-center gap-3">
              <button
                onClick={(e) => {
                  e.stopPropagation();
                  setExpandedExplMap((m) => ({ ...m, [q.id]: !m[q.id] }));
                }}
                className="flex items-center gap-1.5 text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <span>{qExplOpen ? "收起译文与解析" : "展开译文与解析"}</span>
                {(!compactGroupCard || isFocusedInGroup) && <span className="kbd-cap">E</span>}
              </button>
              {!compactGroupCard && isListening && !transcriptVisible && (
                <button
                  onClick={handleRevealTranscriptAndReplay}
                  className="flex items-center gap-1.5 rounded-md border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
                >
                  <Volume2 size={12} />
                  <span>对照原文重听</span>
                </button>
              )}
            </div>

            {!compactGroupCard && (
              <button
                onClick={handleNext}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90"
              >
                <span>{groupEnd + 1 < session.questions.length ? "下一题" : "完成本局"}</span>
                <ArrowRight size={14} />
              </button>
            )}
          </div>
        )}

        {/* Per-question Explanation Panel */}
        {isRevealed && qExplOpen && (
          <ExplanationPanel
            question={q}
            showPassageTranslation={Boolean(q.passage)}
            onOpenAi={() => setAiQuestionId(q.id)}
          />
        )}
      </div>
    );
  };

  const groupAnsweredCount = groupQuestions.filter((q) => Boolean(q.user_answer)).length;
  const allGroupAnswered = groupAnsweredCount === groupQuestions.length;

  const rightPaneContent = (
    <div className="space-y-4">
      {/* Shared Listening Audio Player (sticky at top for Part 3/4 multi-question scroll!) */}
      {isListening && currentQ.audio_url && currentQ.audio_id && (
        <div className={isMultiGroup ? "glass-sticky sticky top-0 z-10 pb-2" : ""}>
          <ListeningPlayer
            audioId={currentQ.audio_id}
            audioUrl={currentQ.audio_url}
            durationMs={currentQ.audio_duration_ms}
            autoPlay={audioAutoPlay}
            playbackRate={audioRate}
            replaySignal={replaySignal}
            togglePlaySignal={togglePlaySignal}
            onChangeAutoPlay={onChangeAudioAutoPlay}
            onChangeRate={onChangeAudioRate}
            extraActions={listeningTranscriptActions}
          />
        </div>
      )}

      {/* Multi-question header hint for Part 3/4 */}
      {isMultiGroup && (
        <div className="flex items-center justify-between text-[12px] text-[var(--text-muted)]">
          <span>
            本段{currentQ.part === 3 ? "对话" : "独白"}共 {groupQuestions.length} 题（Q
            {groupQuestions[0].q_no}–Q{groupQuestions[groupQuestions.length - 1].q_no}
            ），可边听边直接勾选全部答案
          </span>
          <span className="font-mono-num">
            已答 {groupAnsweredCount}/{groupQuestions.length}
          </span>
        </div>
      )}

      {/* Render all questions in the group */}
      {groupQuestions.map((q, offset) =>
        renderQuestionBlock(q, groupStart + offset, isMultiGroup)
      )}

      {/* Group navigation footer for Part 3/4 */}
      {isMultiGroup && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
          {!transcriptVisible ? (
            <button
              onClick={handleRevealTranscriptAndReplay}
              className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5 text-[12.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--bg-elevated)]"
            >
              <Volume2 size={13} />
              <span>显示原文并再朗诵一遍 (T)</span>
            </button>
          ) : (
            <span className="text-[12px] text-[var(--text-muted)]">
              {allGroupAnswered ? "本段全部作答完成，可按 Enter 进入下一段" : "答完本段所有题目后自动解锁快捷键切段"}
            </span>
          )}

          <button
            onClick={handleNext}
            style={
              allGroupAnswered
                ? { backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }
                : undefined
            }
            className={`flex items-center gap-2 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90 ${
              allGroupAnswered
                ? ""
                : "border border-[var(--border-strong)] bg-[var(--bg-elevated)] text-[var(--text-primary)]"
            }`}
          >
            <span>
              {groupEnd + 1 < session.questions.length
                ? `下一段${currentQ.part === 3 ? "对话" : "独白"}`
                : "完成本局"}
            </span>
            <ArrowRight size={14} />
          </button>
        </div>
      )}
    </div>
  );

  // Build Left Pane content for split views (Part 1 Photo / Part 3-4 Graphic+Transcript / Part 6-7 Reading)
  const renderLeftPane = () => {
    if (hasPart1Photo) {
      return (
        <PageImageViewer
          imageFiles={currentQ.image_files}
          filterMode={pageImgFilter}
          onChangeFilter={onChangePageImgFilter}
          isPhoto
        />
      );
    }
    if (isPart34 && currentQ.passage) {
      const hasGraphic = currentQ.passage.image_files.length > 0;
      if (hasGraphic && leftView === "image") {
        return (
          <PageImageViewer
            imageFiles={currentQ.passage.image_files}
            filterMode={pageImgFilter}
            onChangeFilter={onChangePageImgFilter}
          />
        );
      }
      if (!transcriptVisible) {
        return (
          <div className="flex h-full flex-col items-center justify-center px-8 text-center">
            <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-secondary)]">
              <Headphones size={22} strokeWidth={1.6} />
            </div>
            <div className="mt-4 text-[15px] font-semibold">
              Part {currentQ.part} · Questions {currentQ.passage.q_from}–{currentQ.passage.q_to}
            </div>
            <p className="mt-1.5 max-w-sm text-[13px] leading-relaxed text-[var(--text-secondary)]">
              听力{currentQ.part === 3 ? "对话" : "独白"}原文已默认隐藏，右侧已同时展开本段全部{" "}
              {groupQuestions.length} 道题目，边听边选无需翻页。
            </p>
            <div className="mt-5 flex flex-wrap items-center justify-center gap-2.5">
              <button
                onClick={handleRevealTranscriptAndReplay}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90"
              >
                <Volume2 size={14} />
                <span>显示原文并再朗诵一遍</span>
                <span className="kbd-cap ml-0.5 !border-black/20 !bg-black/15 !text-inherit">T</span>
              </button>
              {hasGraphic && (
                <button
                  onClick={() => setLeftView("image")}
                  className="flex items-center gap-1.5 rounded-lg border border-[var(--border-strong)] px-3.5 py-2 text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  <FileImage size={13} />
                  <span>查看题干图表</span>
                </button>
              )}
            </div>
          </div>
        );
      }
      return (
        <div className="glass-reading flex h-full flex-col">
          <div className="glass-chrome flex items-center justify-between border-b border-[var(--border-subtle)] px-5 py-2.5 text-[12px]">
            <span className="font-mono-num text-[var(--text-muted)]">
              听力原文 · Questions {currentQ.passage.q_from}–{currentQ.passage.q_to}
            </span>
            <div className="flex items-center gap-2">
              <button
                onClick={() => setReplaySignal((n) => n + 1)}
                className="flex items-center gap-1 rounded-md border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-primary)] hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
              >
                <RotateCcw size={11} />
                <span>再朗诵一遍</span>
              </button>
              <button
                onClick={() => setTranscriptVisible(false)}
                className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
              >
                <EyeOff size={11} />
                <span>隐藏</span>
              </button>
            </div>
          </div>
          <div className="selectable-text flex-1 overflow-y-auto px-7 py-5">
            <MarkdownView content={currentQ.passage.passage_md || "(暂无原文)"} />
          </div>
        </div>
      );
    }

    // Reading Part 6/7
    if (isPart67 && currentQ.passage) {
      return leftView === "image" ? (
        <PageImageViewer
          pages={currentQ.passage.source_pages}
          filterMode={pageImgFilter}
          onChangeFilter={onChangePageImgFilter}
        />
      ) : (
        <div className="glass-reading h-full overflow-y-auto px-7 py-6">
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
      );
    }
    return null;
  };

  const showLeftSwitcher =
    (isPart67 && (currentQ.passage?.source_pages.length ?? 0) > 0) ||
    (isPart34 && (currentQ.passage?.image_files.length ?? 0) > 0);

  return (
    <div className="flex h-full flex-col">
      <AiExplainDrawer
        open={Boolean(aiQuestionId)}
        questionId={aiTargetQ.id}
        questionLabel={`T${String(aiTargetQ.test_no).padStart(2, "0")}·Q${aiTargetQ.q_no}`}
        userChosen={aiTargetQ.user_answer?.chosen ?? null}
        onClose={() => setAiQuestionId(null)}
      />
      {/* Compact Zen Focus Header (44px) */}
      <header className="glass-chrome flex h-11 shrink-0 items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 sm:px-4">
        <div className="flex min-w-0 items-center gap-2 sm:gap-3">
          <button
            onClick={onExit}
            className="flex shrink-0 items-center gap-1 rounded-md px-1.5 py-1 text-[12.5px] text-[var(--text-secondary)] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)] sm:px-2"
          >
            <ArrowLeft size={14} />
            <span>退出</span>
          </button>
          <span className="hidden truncate text-[13px] font-medium text-[var(--text-primary)] sm:inline">
            {session.title}
          </span>
        </div>

        {/* Center progress */}
        <div className="flex shrink-0 items-center gap-2 sm:gap-3">
          <div className="hidden h-1 w-40 overflow-hidden rounded-full bg-[var(--bg-subtle)] sm:block">
            <div
              style={{ width: `${progressPct}%`, backgroundColor: "var(--accent-bg)" }}
              className="h-full rounded-full transition-[width] duration-200"
            />
          </div>
          <span className="font-mono-num text-[12px] text-[var(--text-secondary)]">
            {isMultiGroup
              ? `${groupStart + 1}–${groupEnd + 1} / ${session.questions.length}`
              : `${index + 1} / ${session.questions.length}`}
          </span>
        </div>

        {/* Right controls */}
        <div className="flex shrink-0 items-center gap-1.5 sm:gap-3">
          {isListening && (
            <button
              type="button"
              onClick={() => onChangeListeningBlindRetry(!listeningBlindRetry)}
              style={{
                backgroundColor: listeningBlindRetry ? "var(--guess-bg)" : "transparent",
                borderColor: listeningBlindRetry ? "var(--guess-border)" : "var(--border-subtle)",
                color: listeningBlindRetry ? "var(--guess-fg)" : "var(--text-muted)",
              }}
              className="btn-press flex items-center gap-1 rounded-md border px-2 py-1 text-[11px] font-medium sm:text-[11.5px]"
              title="开启后听力答错不直接显示答案，支持盲听重听再选与手动揭晓"
            >
              <RotateCcw size={11.5} />
              <span>{isMobile ? (listeningBlindRetry ? "盲听开" : "盲听关") : listeningBlindRetry ? "精听重听: 开" : "精听重听: 关"}</span>
            </button>
          )}

          {!isMobile && showLeftSwitcher && (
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
                <span>{isPart34 ? "图表" : "原书页图"}</span>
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
                <span>{isPart34 ? "原文" : "纯文本"}</span>
              </button>
            </div>
          )}

          <div className="flex items-center gap-1">
            <button
              disabled={groupStart === 0}
              onClick={handlePrev}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)] disabled:opacity-30"
              title={isMultiGroup ? "上一段 (←)" : "上一题 (←)"}
            >
              <ChevronLeft size={14} />
            </button>
            <button
              onClick={handleNext}
              className="flex h-7 w-7 items-center justify-center rounded-md border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              title={isMultiGroup ? "下一段 (→)" : "下一题 (→)"}
            >
              <ChevronRight size={14} />
            </button>
          </div>

          <span className="font-mono-num text-[12px] text-[var(--text-secondary)] sm:text-[12.5px]">
            {formatSeconds(elapsedSessionSec)}
          </span>
        </div>
      </header>

      {/* Main Content Area */}
      {isSplit ? (
        isMobile ? (
          hasPart1Photo ? (
            <div className="safe-bottom flex-1 overflow-y-auto px-3.5 py-3">
              <div className="mb-3 h-[240px] overflow-hidden rounded-xl border border-[var(--border-subtle)]">
                {renderLeftPane()}
              </div>
              {rightPaneContent}
            </div>
          ) : (
            <div className="flex min-h-0 flex-1 flex-col overflow-hidden">
              {/* Mobile Reading/Listening Material <-> Questions Switcher */}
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
                    {isPart34 ? "听力原文 / 图表" : "阅读材料"}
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
                    题目作答 ({groupAnsweredCount}/{groupQuestions.length})
                  </button>
                </div>

                {mobileSplitTab === "passage" && showLeftSwitcher && (
                  <button
                    type="button"
                    onClick={() => setLeftView((v) => (v === "image" ? "text" : "image"))}
                    className="btn-press flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[11.5px] font-medium text-[var(--text-primary)]"
                  >
                    {leftView === "image" ? <FileText size={12} /> : <FileImage size={12} />}
                    <span>{leftView === "image" ? "纯文本" : isPart34 ? "图表" : "页图"}</span>
                  </button>
                )}
              </div>

              {mobileSplitTab === "passage" ? (
                <div className="safe-bottom min-h-0 flex-1 overflow-hidden">
                  {renderLeftPane()}
                </div>
              ) : (
                <div className="safe-bottom min-h-0 flex-1 overflow-y-auto px-3.5 py-3.5">
                  {rightPaneContent}
                </div>
              )}
            </div>
          )
        ) : (
          <div className="flex min-h-0 flex-1 overflow-hidden">
            <div style={{ width: `${leftPct}%` }} className="h-full shrink-0 overflow-hidden">
              {renderLeftPane()}
            </div>
            <div
              onMouseDown={() => {
                draggingRef.current = true;
              }}
              className="w-1 shrink-0 cursor-col-resize bg-[var(--border-subtle)] transition-colors hover:bg-[var(--border-strong)]"
              title="左右拖动调整分屏宽度"
            />
            <div className="min-w-0 flex-1 overflow-y-auto px-6 py-5">{rightPaneContent}</div>
          </div>
        )
      ) : (
        <div className="safe-bottom flex-1 overflow-y-auto px-3.5 py-4 sm:px-6 sm:py-8">
          <div className="mx-auto max-w-[760px]">{rightPaneContent}</div>
        </div>
      )}

      {/* Subtle Keyboard Hint Bar (Desktop only) */}
      {!isMobile && (
        <footer className="glass-chrome flex h-9 shrink-0 items-center justify-between border-t border-[var(--border-subtle)] px-5 text-[11.5px] text-[var(--text-muted)]">
          <div className="flex items-center gap-4">
            <span className="flex items-center gap-1.5">
              <span className="kbd-cap">{currentQ.part === 2 ? "1-3" : "1-4"}</span> /{" "}
              <span className="kbd-cap">{currentQ.part === 2 ? "A-C" : "A-D"}</span> 选答案
            </span>
            {isListening && (
              <>
                <span className="flex items-center gap-1.5">
                  <span className="kbd-cap">T</span> 显示原文并重播
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="kbd-cap">R</span> 重播
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="kbd-cap">P</span> 暂停/播
                </span>
                <span className="flex items-center gap-1.5">
                  <span className="kbd-cap">[</span>/<span className="kbd-cap">]</span> 倍速
                </span>
              </>
            )}
            <span className="flex items-center gap-1.5">
              <span className="kbd-cap">M</span> 标蒙对
            </span>
            <span className="flex items-center gap-1.5">
              <span className="kbd-cap">E</span> 解析
            </span>
            <span className="flex items-center gap-1.5">
              <span className="kbd-cap">Enter</span> {isMultiGroup ? "下一段" : "下一题"}
            </span>
          </div>
          <span className="font-mono-num">Esc 退出</span>
        </footer>
      )}
    </div>
  );
}
