import { useEffect, useRef, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { BookmarkPlus, Check, Send, Sparkles, Trash2, X } from "lucide-react";
import { MarkdownView } from "./MarkdownView";
import { api } from "../lib/api";
import { useIsMobileLayout } from "../lib/platform";
import type { AiNoteDto } from "../lib/types";

interface AiExplainDrawerProps {
  open: boolean;
  questionId: string;
  questionLabel: string;
  userChosen: string | null;
  onClose: () => void;
}

export function AiExplainDrawer({
  open,
  questionId,
  questionLabel,
  userChosen,
  onClose,
}: AiExplainDrawerProps) {
  const isMobile = useIsMobileLayout();
  const [notes, setNotes] = useState<AiNoteDto[]>([]);
  const [streamingText, setStreamingText] = useState("");
  const [streaming, setStreaming] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [input, setInput] = useState("");
  const [savedMsgMap, setSavedMsgMap] = useState<Record<number, boolean>>({});
  const [savedAll, setSavedAll] = useState(false);

  const activeReqRef = useRef<string>("");
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!open) return;
    setError(null);
    setStreamingText("");
    setSavedMsgMap({});
    setSavedAll(false);
    api
      .listAiNotes(questionId)
      .then((list) => setNotes(list))
      .catch((e) => setError(String(e)));
  }, [open, questionId]);

  useEffect(() => {
    if (!open) return;
    let unlistenChunk: (() => void) | undefined;
    let unlistenDone: (() => void) | undefined;
    let unlistenErr: (() => void) | undefined;

    const setup = async () => {
      unlistenChunk = await listen<{ question_id: string; request_id: string; delta: string }>(
        "ai:chunk",
        (ev) => {
          if (ev.payload.request_id !== activeReqRef.current) return;
          setStreamingText((prev) => prev + ev.payload.delta);
        }
      );
      unlistenDone = await listen<{ question_id: string; request_id: string }>(
        "ai:done",
        (ev) => {
          if (ev.payload.request_id !== activeReqRef.current) return;
          setStreaming(false);
          setStreamingText("");
          void api.listAiNotes(questionId).then(setNotes);
        }
      );
      unlistenErr = await listen<{ question_id: string; request_id: string; error: string }>(
        "ai:error",
        (ev) => {
          if (ev.payload.request_id !== activeReqRef.current) return;
          setStreaming(false);
          setStreamingText("");
          setError(ev.payload.error);
        }
      );
    };
    void setup();

    return () => {
      unlistenChunk?.();
      unlistenDone?.();
      unlistenErr?.();
    };
  }, [open, questionId]);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: scrollRef.current.scrollHeight });
  }, [notes, streamingText]);

  const sendPrompt = async (customText: string | null) => {
    if (streaming) return;
    setError(null);
    setStreaming(true);
    setStreamingText("");
    const reqId = `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`;
    activeReqRef.current = reqId;

    const displayPrompt = customText?.trim() || "请帮我讲解这道题的核心考点和选项排除思路。";
    setNotes((prev) => [
      ...prev,
      {
        id: -Date.now(),
        question_id: questionId,
        role: "user",
        content: displayPrompt,
        model: "",
        created_at: "",
      },
    ]);

    try {
      await api.aiExplainStream(questionId, userChosen, customText, reqId);
    } catch (e) {
      setStreaming(false);
      setError(String(e));
    }
  };

  const handleClear = async () => {
    await api.clearAiNotes(questionId);
    setNotes([]);
    setStreamingText("");
    setError(null);
  };

  const handleSaveOneNote = async (noteId: number, content: string) => {
    await api.createNote(
      `AI 精讲 · ${questionLabel}`,
      "AI 精讲",
      content,
      questionId
    );
    setSavedMsgMap((prev) => ({ ...prev, [noteId]: true }));
  };

  const handleSaveAllNotes = async () => {
    const assistantReplies = notes.filter((n) => n.role === "assistant");
    if (assistantReplies.length === 0) return;
    const combined = notes
      .map((n) =>
        n.role === "user"
          ? `### 提问\n\n> ${n.content}`
          : `### AI 精讲\n\n${n.content}`
      )
      .join("\n\n---\n\n");
    await api.createNote(
      `AI 完整精讲 · ${questionLabel}`,
      "AI 精讲",
      combined,
      questionId
    );
    setSavedAll(true);
  };

  if (!open) return null;

  return (
    <>
      {isMobile && (
        <div
          onClick={onClose}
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
            ? "glass-panel safe-bottom animate-slide-up fixed bottom-0 left-0 right-0 z-50 flex h-[82dvh] max-h-[82dvh] flex-col rounded-t-2xl"
            : "glass-drawer animate-slide-left fixed bottom-0 right-0 top-20 z-40 flex w-[430px] max-w-[90vw] flex-col"
        }
      >
      {/* Header */}
      <div className="flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-4">
        <div className="flex items-center gap-2">
          <Sparkles size={15} />
          <span className="text-[13.5px] font-semibold">AI 逐题私教</span>
          <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
            {questionLabel}
          </span>
        </div>
        <div className="flex items-center gap-1">
          {notes.some((n) => n.role === "assistant") && !streaming && (
            <button
              onClick={() => void handleSaveAllNotes()}
              style={{
                color: savedAll ? "var(--correct-fg)" : "var(--text-secondary)",
              }}
              className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-1 text-[11.5px] hover:bg-[var(--bg-elevated)]"
              title="将本题完整 AI 对话保存至「我的笔记」"
            >
              {savedAll ? <Check size={12} /> : <BookmarkPlus size={12} />}
              <span>{savedAll ? "已存笔记" : "整段存笔记"}</span>
            </button>
          )}
          {notes.length > 0 && !streaming && (
            <button
              onClick={() => void handleClear()}
              title="清空本题讲解记录"
              className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-elevated)] hover:text-[var(--wrong-fg)]"
            >
              <Trash2 size={14} />
            </button>
          )}
          <button
            onClick={onClose}
            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
          >
            <X size={15} />
          </button>
        </div>
      </div>

      {/* Messages */}
      <div ref={scrollRef} className="selectable-text flex-1 space-y-3 overflow-y-auto p-4">
        {notes.length === 0 && !streaming && !error && (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] p-5 text-center">
            <div className="text-[13.5px] font-medium">一键秒解本题考点</div>
            <p className="mt-1.5 text-[12.5px] leading-relaxed text-[var(--text-secondary)]">
              已自动带入原文、你的作答与原书解析，跳过冗余翻译，直击干扰项排雷和可迁移规律。
            </p>
            <button
              onClick={() => void sendPrompt(null)}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="mt-4 inline-flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90"
            >
              <Sparkles size={14} />
              <span>开始 AI 讲解</span>
            </button>
          </div>
        )}

        {notes.map((n, i) => (
          <div
            key={`${n.id}-${i}`}
            style={{
              backgroundColor: n.role === "user" ? "var(--bg-elevated)" : "var(--bg-reading)",
              borderColor: "var(--border-subtle)",
            }}
            className="rounded-xl border px-3.5 py-3"
          >
            <div className="mb-1.5 flex items-center justify-between text-[11px] text-[var(--text-muted)]">
              <span>{n.role === "user" ? "我的提问" : `AI 讲解${n.model ? ` · ${n.model}` : ""}`}</span>
              {n.role === "assistant" && (
                <button
                  onClick={() => void handleSaveOneNote(n.id, n.content)}
                  style={{
                    color: savedMsgMap[n.id] ? "var(--correct-fg)" : "var(--text-secondary)",
                  }}
                  className="flex items-center gap-1 rounded px-1.5 py-0.5 text-[11px] transition-colors hover:bg-[var(--bg-elevated)]"
                  title="将这条讲解保存到「我的笔记」"
                >
                  {savedMsgMap[n.id] ? <Check size={11} /> : <BookmarkPlus size={11} />}
                  <span>{savedMsgMap[n.id] ? "已存笔记" : "存为笔记"}</span>
                </button>
              )}
            </div>
            {n.role === "assistant" ? (
              <MarkdownView content={n.content} compact />
            ) : (
              <div className="whitespace-pre-wrap text-[13.5px] leading-[1.7] text-[var(--text-primary)]">
                {n.content}
              </div>
            )}
          </div>
        ))}

        {streaming && (
          <div className="glass-reading rounded-xl border border-[var(--border-strong)] px-3.5 py-3">
            <div className="mb-1 text-[11px] text-[var(--text-muted)]">AI 正在思考输出…</div>
            <MarkdownView content={streamingText || "…"} compact />
          </div>
        )}

        {error && (
          <div
            style={{
              backgroundColor: "var(--wrong-bg)",
              borderColor: "var(--wrong-border)",
              color: "var(--wrong-fg)",
            }}
            className="rounded-xl border p-3 text-[12.5px] leading-relaxed"
          >
            {error}
          </div>
        )}
      </div>

      {/* Follow-up input */}
      <form
        onSubmit={(e) => {
          e.preventDefault();
          if (!input.trim() || streaming) return;
          const q = input.trim();
          setInput("");
          void sendPrompt(q);
        }}
        className="flex shrink-0 items-center gap-2 border-t border-[var(--border-subtle)] p-3"
      >
        <input
          value={input}
          onChange={(e) => setInput(e.target.value)}
          disabled={streaming}
          placeholder="继续追问（如：为什么 C 不能修饰这个词？）"
          className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)] disabled:opacity-50"
        />
        <button
          type="submit"
          disabled={streaming || !input.trim()}
          style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg disabled:opacity-40"
          title="发送追问"
        >
          <Send size={14} />
        </button>
      </form>
      </div>
    </>
  );
}
