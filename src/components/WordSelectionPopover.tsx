import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import {
  BookmarkPlus,
  Check,
  Loader2,
  Plus,
  RotateCcw,
  Sparkles,
  Volume2,
  X,
} from "lucide-react";
import { api } from "../lib/api";
import { useIsMobileLayout } from "../lib/platform";
import { speakWord, stopSpeaking, type Accent } from "../lib/speech";
import { MarkdownView } from "./MarkdownView";

interface WordSelectionPopoverProps {
  questionId?: string | null;
  fallbackContext?: string;
  autoPronounce?: boolean;
  onAdded?: () => void;
}

interface PopState {
  word: string;
  phonetic: string;
  meaning: string;
  inBook: boolean;
  context: string;
  x: number;
  y: number;
}

interface AiWordChunkPayload {
  request_id: string;
  delta: string;
}

interface AiWordDonePayload {
  request_id: string;
  full_content: string;
  model: string;
}

interface AiWordErrorPayload {
  request_id: string;
  error: string;
}

function extractContextSentence(sel: Selection, fallback: string): string {
  try {
    const nodeText = sel.anchorNode?.textContent ?? "";
    const selected = sel.toString().trim();
    if (!nodeText || !selected) return fallback;
    const idx = nodeText.indexOf(selected);
    if (idx < 0) return nodeText.slice(0, 220).trim();
    let start = idx;
    while (start > 0 && !".!?\n".includes(nodeText[start - 1])) start--;
    let end = idx + selected.length;
    while (end < nodeText.length && !".!?\n".includes(nodeText[end])) end++;
    if (end < nodeText.length && ".!?".includes(nodeText[end])) end++;
    return nodeText.slice(start, end).trim().slice(0, 240);
  } catch {
    return fallback;
  }
}

export function WordSelectionPopover({
  questionId = null,
  fallbackContext = "",
  autoPronounce = true,
  onAdded,
}: WordSelectionPopoverProps) {
  const isMobile = useIsMobileLayout();
  const [pop, setPop] = useState<PopState | null>(null);
  const [saving, setSaving] = useState(false);
  const [speakingAccent, setSpeakingAccent] = useState<Accent | null>(null);

  // Expanded AI vocabulary tutor card state
  const [aiOpen, setAiOpen] = useState(false);
  const [aiContent, setAiContent] = useState("");
  const [aiStreaming, setAiStreaming] = useState(false);
  const [aiModel, setAiModel] = useState("");
  const [aiError, setAiError] = useState<string | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const aiOpenRef = useRef(false);
  const autoPronounceRef = useRef(autoPronounce);
  const reqIdRef = useRef<string | null>(null);

  useEffect(() => {
    aiOpenRef.current = aiOpen;
  }, [aiOpen]);

  useEffect(() => {
    autoPronounceRef.current = autoPronounce;
  }, [autoPronounce]);

  const closeAll = useCallback(() => {
    reqIdRef.current = null;
    stopSpeaking();
    setSpeakingAccent(null);
    setPop(null);
    setAiOpen(false);
    setAiContent("");
    setAiStreaming(false);
    setAiModel("");
    setAiError(null);
    setNoteSaved(false);
    setNoteError(null);
  }, []);

  // Listen to Rust SSE events for AI word teaching
  useEffect(() => {
    let unChunk: (() => void) | undefined;
    let unDone: (() => void) | undefined;
    let unErr: (() => void) | undefined;

    void listen<AiWordChunkPayload>("ai-word:chunk", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setAiContent((prev) => prev + ev.payload.delta);
    }).then((fn) => {
      unChunk = fn;
    });

    void listen<AiWordDonePayload>("ai-word:done", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setAiContent(ev.payload.full_content);
      setAiModel(ev.payload.model);
      setAiStreaming(false);
    }).then((fn) => {
      unDone = fn;
    });

    void listen<AiWordErrorPayload>("ai-word:error", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setAiError(ev.payload.error);
      setAiStreaming(false);
    }).then((fn) => {
      unErr = fn;
    });

    return () => {
      unChunk?.();
      unDone?.();
      unErr?.();
    };
  }, []);

  useEffect(() => {
    let selChangeTimer: number | null = null;
    let lastLookupWord = "";

    const inspectSelection = async () => {
      const sel = window.getSelection();
      if (!sel || sel.isCollapsed) {
        if (!aiOpenRef.current) {
          lastLookupWord = "";
          setPop(null);
        }
        return;
      }

      const anchorEl =
        sel.anchorNode instanceof HTMLElement
          ? sel.anchorNode
          : sel.anchorNode?.parentElement;
      if (
        anchorEl?.closest("[data-vocab-popover]") ||
        anchorEl?.closest("input, textarea, select")
      ) {
        return;
      }

      const raw = sel.toString().trim();
      // Match English word or short 1-4 word phrase anywhere in the app
      if (
        raw.length < 2 ||
        raw.length > 44 ||
        !/^[A-Za-z][A-Za-z\s'-]*[A-Za-z]$/.test(raw) ||
        raw.split(/\s+/).length > 4
      ) {
        if (!aiOpenRef.current) setPop(null);
        return;
      }

      if (isMobile && raw.toLowerCase() === lastLookupWord) {
        return;
      }
      lastLookupWord = raw.toLowerCase();

      const range = sel.getRangeAt(0);
      const rect = range.getBoundingClientRect();
      if (rect.width === 0 && rect.height === 0) return;

      const context = extractContextSentence(sel, fallbackContext);
      const x = Math.max(260, Math.min(window.innerWidth - 270, rect.left + rect.width / 2));
      // If near top of viewport, show below the selection instead of clipping off-screen
      const y = rect.top < 72 ? rect.bottom + 54 : rect.top - 10;

      // Reset any prior AI card state when highlighting a new word
      reqIdRef.current = null;
      stopSpeaking();
      setSpeakingAccent(null);
      setAiOpen(false);
      setAiContent("");
      setAiStreaming(false);
      setAiModel("");
      setAiError(null);
      setNoteSaved(false);
      setNoteError(null);

      const maybeAutoSpeak = (w: string) => {
        if (!autoPronounceRef.current || !w.trim()) return;
        setSpeakingAccent("us");
        speakWord(w, "us", () => {
          setSpeakingAccent((curr) => (curr === "us" ? null : curr));
        });
      };

      try {
        const info = await api.lookupWord(raw);
        if (!info.word) return;
        setPop({
          word: info.word,
          phonetic: info.phonetic,
          meaning: info.meaning,
          inBook: info.in_vocab_book,
          context,
          x,
          y,
        });
        maybeAutoSpeak(info.word);
      } catch {
        setPop({
          word: raw,
          phonetic: "",
          meaning: "",
          inBook: false,
          context,
          x,
          y,
        });
        maybeAutoSpeak(raw);
      }
    };

    const onMouseDown = (e: MouseEvent) => {
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-vocab-popover]")) return;
      if (aiOpenRef.current) {
        closeAll();
      }
    };

    const onMouseUp = (e: MouseEvent) => {
      if (isMobile) return;
      const target = e.target as HTMLElement | null;
      if (target?.closest("[data-vocab-popover]")) return;
      if (
        target instanceof HTMLInputElement ||
        target instanceof HTMLTextAreaElement ||
        target?.closest("input, textarea, select")
      ) {
        closeAll();
        return;
      }

      window.setTimeout(() => {
        void inspectSelection();
      }, 20);
    };

    // On iOS touch devices, `mouseup` does not reliably fire after long-press text selection.
    // Debounced `selectionchange` handles native iOS drag handles cleanly.
    const onSelectionChange = () => {
      if (!isMobile) return;
      if (selChangeTimer !== null) {
        window.clearTimeout(selChangeTimer);
      }
      selChangeTimer = window.setTimeout(() => {
        void inspectSelection();
      }, 280);
    };

    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") closeAll();
    };

    const onScroll = () => {
      if (!aiOpenRef.current && !isMobile) {
        setPop((prev) => (prev ? null : prev));
      }
    };

    document.addEventListener("mousedown", onMouseDown);
    document.addEventListener("mouseup", onMouseUp);
    document.addEventListener("selectionchange", onSelectionChange);
    document.addEventListener("keydown", onKeyDown);
    document.addEventListener("scroll", onScroll, true);
    return () => {
      if (selChangeTimer !== null) {
        window.clearTimeout(selChangeTimer);
      }
      document.removeEventListener("mousedown", onMouseDown);
      document.removeEventListener("mouseup", onMouseUp);
      document.removeEventListener("selectionchange", onSelectionChange);
      document.removeEventListener("keydown", onKeyDown);
      document.removeEventListener("scroll", onScroll, true);
    };
  }, [closeAll, fallbackContext, isMobile, questionId]);

  if (!pop) return null;

  const handleSpeak = (accent: Accent) => {
    setSpeakingAccent(accent);
    speakWord(pop.word, accent, () => {
      setSpeakingAccent((curr) => (curr === accent ? null : curr));
    });
  };

  const handleAdd = async () => {
    setSaving(true);
    try {
      const saved = await api.addVocabWord(
        pop.word,
        pop.meaning,
        questionId ?? null,
        pop.context
      );
      setPop((prev) =>
        prev ? { ...prev, inBook: true, meaning: saved.meaning || prev.meaning } : null
      );
      onAdded?.();
      if (!aiOpen) {
        window.setTimeout(() => setPop(null), 850);
      }
    } finally {
      setSaving(false);
    }
  };

  const triggerAiTeach = async () => {
    const reqId = `word-${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    reqIdRef.current = reqId;
    setAiOpen(true);
    setAiContent("");
    setAiError(null);
    setAiModel("");
    setAiStreaming(true);
    setNoteSaved(false);
    setNoteError(null);

    try {
      await api.aiTeachWordStream(
        pop.word,
        pop.meaning || null,
        pop.context || null,
        reqId
      );
    } catch (e) {
      if (reqIdRef.current === reqId) {
        setAiError(String(e));
        setAiStreaming(false);
      }
    }
  };

  const handleSaveToNote = async () => {
    if (!aiContent.trim() || noteSaving) return;
    setNoteSaving(true);
    setNoteError(null);
    try {
      const headerLines: string[] = [
        `## ${pop.word}${pop.phonetic ? ` \`/${pop.phonetic}/\`` : ""}`,
      ];
      if (pop.meaning) {
        headerLines.push(`**本地释义**：${pop.meaning}`);
      }
      if (pop.context) {
        headerLines.push(`> 原句语境：${pop.context}`);
      }
      const fullMd = `${headerLines.join("\n\n")}\n\n---\n\n${aiContent.trim()}`;
      await api.createNote(
        `词汇精讲：${pop.word}`,
        "词汇搭配",
        fullMd,
        questionId ?? null
      );
      setNoteSaved(true);
    } catch (e) {
      setNoteError(`保存失败：${String(e)}`);
    } finally {
      setNoteSaving(false);
    }
  };

  // Expanded AI Vocabulary Teaching Card
  if (aiOpen) {
    const cardWidth = Math.min(480, window.innerWidth - 32);
    const left = Math.max(16, Math.min(window.innerWidth - cardWidth - 16, pop.x - cardWidth / 2));
    const estimatedHeight = Math.min(520, window.innerHeight - 48);
    const top = Math.max(
      20,
      Math.min(window.innerHeight - estimatedHeight - 20, pop.y - 36)
    );

    return (
      <>
        {isMobile && (
          <div onClick={closeAll} className="glass-backdrop fixed inset-0 z-40" />
        )}
        <div
          data-vocab-popover
          style={
            isMobile
              ? {
                  borderColor: "var(--border-strong)",
                  maxHeight: "80dvh",
                }
              : {
                  left,
                  top,
                  width: cardWidth,
                  maxHeight: "min(520px, calc(100vh - 40px))",
                  borderColor: "var(--border-strong)",
                }
          }
          className={
            isMobile
              ? "glass-panel safe-bottom animate-slide-up fixed bottom-0 left-0 right-0 z-50 flex flex-col overflow-hidden rounded-t-2xl border-t"
              : "glass-panel animate-scale-in fixed z-50 flex flex-col overflow-hidden rounded-xl border"
          }
        >
        {/* Header */}
        <div className="flex items-center justify-between gap-2 border-b border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
          <div className="min-w-0 flex items-baseline gap-2">
            <Sparkles size={14} className="shrink-0 self-center text-[var(--guess-fg)]" />
            <span className="truncate text-[14.5px] font-semibold text-[var(--text-primary)]">
              {pop.word}
            </span>
            {pop.phonetic && (
              <span className="font-mono-num shrink-0 text-[11.5px] text-[var(--text-muted)]">
                /{pop.phonetic}/
              </span>
            )}
            <div className="flex shrink-0 items-center gap-1 self-center">
              {(["us", "uk"] as const).map((acc) => {
                const active = speakingAccent === acc;
                return (
                  <button
                    key={acc}
                    type="button"
                    onClick={() => handleSpeak(acc)}
                    title={acc === "us" ? "美式发音" : "英式发音"}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--accent-bg)",
                            color: "var(--accent-fg)",
                            borderColor: "var(--accent-bg)",
                          }
                        : undefined
                    }
                    className="inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                  >
                    <Volume2 size={10.5} />
                    <span>{acc === "us" ? "美" : "英"}</span>
                  </button>
                );
              })}
            </div>
            {aiModel && (
              <span className="font-mono-num hidden shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)] sm:inline">
                {aiModel}
              </span>
            )}
          </div>
          <button
            onClick={closeAll}
            title="关闭 (Esc)"
            className="flex h-6 w-6 shrink-0 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
          >
            <X size={14} />
          </button>
        </div>

        {/* Offline meaning & context strip */}
        {(pop.meaning || pop.context) && (
          <div className="space-y-1 border-b border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-4 py-2 text-[12px]">
            {pop.meaning && (
              <div className="text-[var(--text-secondary)]">{pop.meaning}</div>
            )}
            {pop.context && (
              <div className="line-clamp-2 text-[11.5px] italic text-[var(--text-muted)]">
                “{pop.context}”
              </div>
            )}
          </div>
        )}

        {/* Streaming AI Markdown Content */}
        <div className="selectable-text min-h-[140px] flex-1 overflow-y-auto px-4 py-3 text-[13px] leading-relaxed">
          {aiError ? (
            <div className="space-y-2.5 rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] p-3 text-[12.5px] text-[var(--wrong-fg)]">
              <div>{aiError}</div>
              <button
                onClick={() => void triggerAiTeach()}
                className="inline-flex items-center gap-1 rounded-md border border-[var(--wrong-border)] px-2.5 py-1 text-[12px] font-medium hover:opacity-85"
              >
                <RotateCcw size={12} />
                <span>重试</span>
              </button>
            </div>
          ) : !aiContent && aiStreaming ? (
            <div className="flex items-center gap-2 py-8 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 size={14} className="animate-spin" />
              <span>正在生成助记、常见搭配与托业考点…</span>
            </div>
          ) : (
            <>
              <MarkdownView content={aiContent} compact />
              {aiStreaming && (
                <span className="mt-1 inline-flex items-center gap-1 text-[11.5px] text-[var(--text-muted)]">
                  <Loader2 size={12} className="animate-spin" />
                  <span>生成中…</span>
                </span>
              )}
            </>
          )}
        </div>

        {/* Footer actions */}
        <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-4 py-2.5">
          <div className="flex items-center gap-1.5">
            <button
              disabled={saving}
              onClick={() => void handleAdd()}
              style={{
                backgroundColor: pop.inBook ? "var(--correct-bg)" : "var(--bg-elevated)",
                color: pop.inBook ? "var(--correct-fg)" : "var(--text-primary)",
                border: pop.inBook
                  ? "1px solid var(--correct-border)"
                  : "1px solid var(--border-strong)",
              }}
              className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-medium transition-opacity hover:opacity-90"
            >
              {pop.inBook ? <Check size={13} /> : <Plus size={13} />}
              <span>{pop.inBook ? "已在词库" : "加入陌生词库"}</span>
            </button>

            {!aiStreaming && (
              <button
                onClick={() => void triggerAiTeach()}
                title="重新生成"
                className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2 py-1.5 text-[12px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                <RotateCcw size={12} />
                <span>重写</span>
              </button>
            )}
          </div>

          <div className="flex items-center gap-2">
            {noteError && (
              <span className="text-[11.5px] text-[var(--wrong-fg)]">{noteError}</span>
            )}
            <button
              disabled={aiStreaming || !aiContent.trim() || noteSaving || noteSaved}
              onClick={() => void handleSaveToNote()}
              style={{
                backgroundColor: noteSaved ? "var(--correct-bg)" : "var(--accent-bg)",
                color: noteSaved ? "var(--correct-fg)" : "var(--accent-fg)",
                border: noteSaved ? "1px solid var(--correct-border)" : "none",
              }}
              className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-45"
            >
              {noteSaved ? <Check size={13} /> : <BookmarkPlus size={13} />}
              <span>
                {noteSaved ? "已存入笔记" : noteSaving ? "保存中…" : "加入笔记"}
              </span>
            </button>
          </div>
        </div>
      </div>
      </>
    );
  }

  // Compact Quick Lookup Bar (Bottom Sheet on iPhone to avoid iOS native selection callout overlap)
  if (isMobile) {
    return (
      <div
        data-vocab-popover
        style={{ borderColor: "var(--border-strong)" }}
        className="glass-panel safe-bottom animate-slide-up fixed bottom-0 left-0 right-0 z-50 border-t px-4 pb-3.5 pt-3"
      >
        <div className="flex items-start justify-between gap-2">
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-1.5">
              <span className="text-[15px] font-semibold text-[var(--text-primary)]">
                {pop.word}
              </span>
              {pop.phonetic && (
                <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                  /{pop.phonetic}/
                </span>
              )}
              {(["us", "uk"] as const).map((acc) => {
                const active = speakingAccent === acc;
                return (
                  <button
                    key={acc}
                    type="button"
                    onClick={() => handleSpeak(acc)}
                    style={
                      active
                        ? {
                            backgroundColor: "var(--accent-bg)",
                            color: "var(--accent-fg)",
                            borderColor: "var(--accent-bg)",
                          }
                        : undefined
                    }
                    className="inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]"
                  >
                    <Volume2 size={11} />
                    <span>{acc === "us" ? "美" : "英"}</span>
                  </button>
                );
              })}
            </div>
            <div className="mt-1 line-clamp-2 text-[12.5px] leading-snug text-[var(--text-secondary)]">
              {pop.meaning || "本地词典暂无释义，收录后可补全"}
            </div>
          </div>
          <button
            type="button"
            onClick={closeAll}
            className="flex h-7 w-7 shrink-0 items-center justify-center rounded-lg text-[var(--text-muted)] hover:bg-[var(--bg-subtle)]"
          >
            <X size={15} />
          </button>
        </div>

        <div className="mt-3 grid grid-cols-2 gap-2">
          <button
            type="button"
            onClick={() => void triggerAiTeach()}
            className="btn-press flex items-center justify-center gap-1.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-surface)] py-2 text-[13px] font-medium text-[var(--text-primary)]"
          >
            <Sparkles size={13.5} className="text-[var(--guess-fg)]" />
            <span>AI 词汇教学</span>
          </button>

          <button
            type="button"
            disabled={saving}
            onClick={() => void handleAdd()}
            style={{
              backgroundColor: pop.inBook ? "var(--correct-bg)" : "var(--accent-bg)",
              color: pop.inBook ? "var(--correct-fg)" : "var(--accent-fg)",
              border: pop.inBook ? "1px solid var(--correct-border)" : "none",
            }}
            className="btn-press flex items-center justify-center gap-1.5 rounded-xl py-2 text-[13px] font-semibold"
          >
            {pop.inBook ? (
              <>
                <Check size={14} />
                <span>已在词库</span>
              </>
            ) : (
              <>
                <Plus size={14} />
                <span>加入生词本</span>
              </>
            )}
          </button>
        </div>
      </div>
    );
  }

  // Compact Quick Lookup Bar (Desktop)
  return (
    <div
      data-vocab-popover
      style={{
        left: pop.x,
        top: pop.y,
        transform: "translate(-50%, -100%)",
        borderColor: "var(--border-strong)",
      }}
      className="glass-panel fixed z-50 flex max-w-xl items-center gap-2.5 rounded-xl border px-3.5 py-2"
    >
      <div className="min-w-0">
        <div className="flex items-center gap-1.5">
          <span className="truncate text-[13px] font-semibold text-[var(--text-primary)]">
            {pop.word}
          </span>
          {pop.phonetic && (
            <span className="font-mono-num shrink-0 text-[11px] text-[var(--text-muted)]">
              /{pop.phonetic}/
            </span>
          )}
          <div className="flex shrink-0 items-center gap-1">
            {(["us", "uk"] as const).map((acc) => {
              const active = speakingAccent === acc;
              return (
                <button
                  key={acc}
                  type="button"
                  onClick={() => handleSpeak(acc)}
                  title={acc === "us" ? "美式发音" : "英式发音"}
                  style={
                    active
                      ? {
                          backgroundColor: "var(--accent-bg)",
                          color: "var(--accent-fg)",
                          borderColor: "var(--accent-bg)",
                        }
                      : undefined
                  }
                  className="inline-flex items-center gap-0.5 rounded border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  <Volume2 size={10.5} />
                  <span>{acc === "us" ? "美" : "英"}</span>
                </button>
              );
            })}
          </div>
        </div>
        <div className="truncate text-[11.5px] text-[var(--text-secondary)]">
          {pop.meaning || "本地词典暂无释义，收录后可补全"}
        </div>
      </div>

      <div className="flex shrink-0 items-center gap-1.5">
        <button
          onClick={() => void triggerAiTeach()}
          className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-2.5 py-1.5 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--bg-subtle)]"
        >
          <Sparkles size={12.5} className="text-[var(--guess-fg)]" />
          <span>AI 教学</span>
        </button>

        <button
          disabled={saving}
          onClick={() => void handleAdd()}
          style={{
            backgroundColor: pop.inBook ? "var(--correct-bg)" : "var(--accent-bg)",
            color: pop.inBook ? "var(--correct-fg)" : "var(--accent-fg)",
            border: pop.inBook ? "1px solid var(--correct-border)" : "none",
          }}
          className="flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90"
        >
          {pop.inBook ? (
            <>
              <Check size={13} />
              <span>已在词库</span>
            </>
          ) : (
            <>
              <Plus size={13} />
              <span>加入词库</span>
            </>
          )}
        </button>
      </div>
    </div>
  );
}
