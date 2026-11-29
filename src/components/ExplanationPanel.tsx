import { useEffect, useState } from "react";
import { BookOpen, Check, Plus, Save, Sparkles, StickyNote } from "lucide-react";
import { MarkdownView } from "./MarkdownView";
import { api } from "../lib/api";
import type { QuestionItemDto, UserNoteDto, VocabItem } from "../lib/types";

interface ExplanationPanelProps {
  question: QuestionItemDto;
  showPassageTranslation?: boolean;
  onOpenAi?: () => void;
}

export function ExplanationPanel({
  question,
  showPassageTranslation = false,
  onOpenAi,
}: ExplanationPanelProps) {
  const vocabList =
    question.vocab.length > 0
      ? question.vocab
      : question.passage?.vocab ?? [];

  const [savedWords, setSavedWords] = useState<Record<string, boolean>>({});
  const [noteOpen, setNoteOpen] = useState(false);
  const [noteDraft, setNoteDraft] = useState("");
  const [linkedNotes, setLinkedNotes] = useState<UserNoteDto[]>([]);
  const [noteSavedMsg, setNoteSavedMsg] = useState(false);

  useEffect(() => {
    setSavedWords({});
    setNoteOpen(false);
    setNoteDraft("");
    void api.listNotes(null, "", question.id).then(setLinkedNotes).catch(() => setLinkedNotes([]));
  }, [question.id]);

  const handleQuickSaveNote = async () => {
    if (!noteDraft.trim()) return;
    const label =
      question.test_no > 0
        ? `Test ${String(question.test_no).padStart(2, "0")}·Q${question.q_no}`
        : `扩展题库·Q${question.q_no}`;
    await api.createNote(
      `刷题笔记 · ${label} (${question.category})`,
      "刷题笔记",
      noteDraft.trim(),
      question.id
    );
    setNoteDraft("");
    setNoteSavedMsg(true);
    window.setTimeout(() => setNoteSavedMsg(false), 1800);
    const updated = await api.listNotes(null, "", question.id);
    setLinkedNotes(updated);
  };

  const handleQuickAddVocab = async (v: VocabItem) => {
    const key = v.word.toLowerCase();
    try {
      await api.addVocabWord(
        v.word,
        v.meaning,
        question.id,
        question.stem_md || ""
      );
      setSavedWords((prev) => ({ ...prev, [key]: true }));
    } catch {
      // ignore
    }
  };

  return (
    <div className="selectable-text space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
      <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-2.5">
        <div className="flex items-center gap-2 text-[13px] font-semibold">
          <BookOpen size={15} strokeWidth={1.6} />
          <span>原书解析</span>
          <span
            style={{
              backgroundColor: "var(--correct-bg)",
              color: "var(--correct-fg)",
              border: "1px solid var(--correct-border)",
            }}
            className="font-mono-num rounded-md px-1.5 py-0.5 text-[11.5px]"
          >
            答案 {question.answer}
          </span>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            onClick={() => setNoteOpen((v) => !v)}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[12px] font-medium text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
          >
            <StickyNote size={13} />
            <span>记笔记{linkedNotes.length > 0 ? ` (${linkedNotes.length})` : ""}</span>
          </button>
          <button
            onClick={onOpenAi}
            style={{
              backgroundColor: "var(--bg-elevated)",
              borderColor: "var(--border-strong)",
            }}
            className="flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-[12px] font-medium text-[var(--text-primary)] transition-colors hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
          >
            <Sparkles size={13} />
            <span>AI 讲解</span>
            <span className="kbd-cap ml-0.5">A</span>
          </button>
        </div>
      </div>

      {/* Quick Inline Note Box */}
      {noteOpen && (
        <div className="space-y-2.5 rounded-xl border border-[var(--border-strong)] bg-[var(--bg-canvas)] p-3">
          {linkedNotes.length > 0 && (
            <div className="space-y-1.5">
              <div className="text-[11px] font-medium text-[var(--text-muted)]">
                本题已保存的笔记（可在左侧「我的笔记」统一管理）
              </div>
              {linkedNotes.map((ln) => (
                <div
                  key={ln.id}
                  className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2 text-[12.5px]"
                >
                  <div className="mb-1 text-[11px] font-medium text-[var(--text-secondary)]">
                    {ln.title}
                  </div>
                  <MarkdownView content={ln.content_md} compact />
                </div>
              ))}
            </div>
          )}
          <textarea
            rows={3}
            value={noteDraft}
            onChange={(e) => setNoteDraft(e.target.value)}
            placeholder="记下这道题的易错点、固定搭配或解题灵感（支持 Markdown）…"
            className="w-full resize-none rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-2.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <div className="flex items-center justify-between">
            <span className="text-[11.5px] text-[var(--correct-fg)]">
              {noteSavedMsg ? "已保存到「我的笔记」" : ""}
            </span>
            <button
              disabled={!noteDraft.trim()}
              onClick={() => void handleQuickSaveNote()}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1 rounded-lg px-3 py-1 text-[12px] font-semibold disabled:opacity-40"
            >
              <Save size={12} />
              <span>保存笔记</span>
            </button>
          </div>
        </div>
      )}

      {/* Question Chinese translation */}
      {question.translation_zh && (
        <div>
          <div className="mb-1 text-[11.5px] font-medium text-[var(--text-muted)]">
            {question.part <= 4 ? "中文译文对照" : "题干译文"}
          </div>
          <p className="whitespace-pre-wrap text-[14px] leading-relaxed text-[var(--text-secondary)]">
            {question.translation_zh}
          </p>
        </div>
      )}

      {/* Explanation */}
      {question.explanation_md && (
        <div>
          <div className="mb-1.5 text-[11.5px] font-medium text-[var(--text-muted)]">
            {question.part <= 4 ? "延伸表达与解析" : "考点剖析"}
          </div>
          <MarkdownView content={question.explanation_md} compact />
        </div>
      )}

      {/* Passage Chinese translation for Part 3/4/6/7 */}
      {showPassageTranslation && question.passage?.translation_zh && (
        <details className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3">
          <summary className="cursor-pointer text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]">
            {question.part <= 4 ? "展开听力对话/独白中文对照" : "展开全文中文参考译文"}
          </summary>
          <div className="mt-2.5 text-[13.5px] leading-7 text-[var(--text-secondary)]">
            <MarkdownView content={question.passage.translation_zh} compact />
          </div>
        </details>
      )}

      {/* Clickable Vocabulary Check pills */}
      {vocabList.length > 0 && (
        <div>
          <div className="mb-2 flex items-center justify-between text-[11.5px] font-medium text-[var(--text-muted)]">
            <span>核心生词 · Vocabulary Check ({vocabList.length})</span>
            <span>点击单词一键加入陌生词库</span>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {vocabList.slice(0, 24).map((v, idx) => {
              const isSaved = Boolean(savedWords[v.word.toLowerCase()]);
              return (
                <button
                  key={`${v.word}-${idx}`}
                  onClick={() => void handleQuickAddVocab(v)}
                  style={{
                    backgroundColor: isSaved ? "var(--correct-bg)" : "var(--bg-subtle)",
                    borderColor: isSaved ? "var(--correct-border)" : "var(--border-subtle)",
                  }}
                  className="group inline-flex items-center gap-1.5 rounded-lg border px-2.5 py-1 text-left text-[12.5px] transition-colors hover:border-[var(--border-strong)]"
                  title="点击加入陌生词库"
                >
                  {isSaved ? (
                    <Check size={12} className="shrink-0 text-[var(--correct-fg)]" />
                  ) : (
                    <Plus
                      size={12}
                      className="shrink-0 text-[var(--text-muted)] transition-colors group-hover:text-[var(--text-primary)]"
                    />
                  )}
                  <span className="font-medium text-[var(--text-primary)]">{v.word}</span>
                  <span className="text-[11.5px] text-[var(--text-secondary)]">{v.meaning}</span>
                </button>
              );
            })}
          </div>
        </div>
      )}
    </div>
  );
}
