import { useCallback, useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { BookmarkPlus, Check, Loader2, RotateCcw, Sparkles, X } from "lucide-react";
import { api } from "../lib/api";
import { MarkdownView } from "./MarkdownView";

interface FlashcardAiExplainProps {
  word: string;
  meaning?: string | null;
  contextSentence?: string | null;
  sourceQuestionId?: string | null;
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

export function FlashcardAiExplain({
  word,
  meaning = null,
  contextSentence = null,
  sourceQuestionId = null,
}: FlashcardAiExplainProps) {
  const [open, setOpen] = useState(false);
  const [content, setContent] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [model, setModel] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [noteSaving, setNoteSaving] = useState(false);
  const [noteSaved, setNoteSaved] = useState(false);
  const [noteError, setNoteError] = useState<string | null>(null);

  const reqIdRef = useRef<string | null>(null);

  // Reset AI state whenever switching to another flashcard word
  useEffect(() => {
    reqIdRef.current = null;
    setOpen(false);
    setContent("");
    setStreaming(false);
    setModel("");
    setError(null);
    setNoteSaving(false);
    setNoteSaved(false);
    setNoteError(null);
  }, [word]);

  // Listen to Rust SSE word teaching events
  useEffect(() => {
    let unChunk: (() => void) | undefined;
    let unDone: (() => void) | undefined;
    let unErr: (() => void) | undefined;

    void listen<AiWordChunkPayload>("ai-word:chunk", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setContent((prev) => prev + ev.payload.delta);
    }).then((fn) => {
      unChunk = fn;
    });

    void listen<AiWordDonePayload>("ai-word:done", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setContent(ev.payload.full_content);
      setModel(ev.payload.model);
      setStreaming(false);
    }).then((fn) => {
      unDone = fn;
    });

    void listen<AiWordErrorPayload>("ai-word:error", (ev) => {
      if (!reqIdRef.current || ev.payload.request_id !== reqIdRef.current) return;
      setError(ev.payload.error);
      setStreaming(false);
    }).then((fn) => {
      unErr = fn;
    });

    return () => {
      reqIdRef.current = null;
      unChunk?.();
      unDone?.();
      unErr?.();
    };
  }, []);

  const triggerExplain = useCallback(async () => {
    if (!word.trim()) return;
    const reqId = `fc-word-${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    reqIdRef.current = reqId;
    setOpen(true);
    setContent("");
    setError(null);
    setModel("");
    setStreaming(true);
    setNoteSaved(false);
    setNoteError(null);

    try {
      await api.aiTeachWordStream(
        word.trim(),
        meaning?.trim() ? meaning.trim() : null,
        contextSentence?.trim() ? contextSentence.trim() : null,
        reqId
      );
    } catch (e) {
      if (reqIdRef.current === reqId) {
        setError(String(e));
        setStreaming(false);
      }
    }
  }, [word, meaning, contextSentence]);

  const handleSaveNote = async () => {
    if (!content.trim() || noteSaving) return;
    setNoteSaving(true);
    setNoteError(null);
    try {
      await api.createNote(
        `词汇精讲 · ${word}`,
        "词汇搭配",
        content,
        sourceQuestionId ?? null
      );
      setNoteSaved(true);
    } catch (e) {
      setNoteError(String(e));
    } finally {
      setNoteSaving(false);
    }
  };

  // Shortcut: press 'A' during flashcard review to open / trigger AI explanation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      const target = e.target as HTMLElement | null;
      if (
        target &&
        (target.tagName === "INPUT" ||
          target.tagName === "TEXTAREA" ||
          target.isContentEditable)
      ) {
        return;
      }
      if (e.metaKey || e.ctrlKey || e.altKey) return;
      if (e.key === "a" || e.key === "A") {
        e.preventDefault();
        if (!streaming) {
          void triggerExplain();
        }
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [streaming, triggerExplain]);

  return (
    <div className="space-y-3">
      {!open ? (
        <div className="flex justify-center">
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              void triggerExplain();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-1.5 text-[12.5px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <Sparkles size={13} />
            <span>AI 讲解</span>
            <span className="kbd-cap ml-0.5">A</span>
          </button>
        </div>
      ) : (
        <div className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4 text-left">
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] pb-2.5">
            <div className="flex items-center gap-2 text-[13px] font-semibold">
              <Sparkles size={14} />
              <span>AI 词汇精讲 · {word}</span>
              {streaming && (
                <span className="flex items-center gap-1 text-[11.5px] font-normal text-[var(--text-muted)]">
                  <Loader2 size={12} className="animate-spin" />
                  生成中…
                </span>
              )}
              {!streaming && model && (
                <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] font-normal text-[var(--text-muted)]">
                  {model}
                </span>
              )}
            </div>
            <div className="flex items-center gap-1.5">
              {!streaming && content && (
                <button
                  type="button"
                  disabled={noteSaving || noteSaved}
                  onClick={() => void handleSaveNote()}
                  style={
                    noteSaved
                      ? {
                          backgroundColor: "var(--correct-bg)",
                          color: "var(--correct-fg)",
                        }
                      : undefined
                  }
                  className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-70"
                >
                  {noteSaved ? <Check size={12} /> : <BookmarkPlus size={12} />}
                  <span>{noteSaved ? "已存笔记" : noteSaving ? "保存中…" : "存为笔记"}</span>
                </button>
              )}
              <button
                type="button"
                disabled={streaming}
                onClick={() => void triggerExplain()}
                title="重新生成 (A)"
                className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
              >
                <RotateCcw size={12} />
                <span>重试</span>
              </button>
              <button
                type="button"
                onClick={() => {
                  reqIdRef.current = null;
                  setOpen(false);
                  setStreaming(false);
                }}
                title="收起 AI 讲解"
                className="flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
              >
                <X size={13} />
              </button>
            </div>
          </div>

          {error && (
            <div className="mt-3 rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] px-3 py-2 text-[12.5px] text-[var(--wrong-fg)]">
              {error}
            </div>
          )}

          {noteError && (
            <div className="mt-2 text-[12px] text-[var(--wrong-fg)]">
              保存笔记失败：{noteError}
            </div>
          )}

          {content && (
            <div className="selectable-text mt-3 max-h-[340px] overflow-y-auto pr-1 text-[13.5px] leading-relaxed">
              <MarkdownView content={content} />
            </div>
          )}

          {!error && !content && streaming && (
            <div className="mt-3 flex items-center gap-2 text-[12.5px] text-[var(--text-muted)]">
              <Loader2 size={13} className="animate-spin" />
              <span>正在连接 AI 生成考点、搭配与记忆技巧…</span>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
