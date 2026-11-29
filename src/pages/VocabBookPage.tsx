import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  Edit3,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trash2,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { CoreVocabTab } from "../components/CoreVocabTab";
import { FlashcardAiExplain } from "../components/FlashcardAiExplain";
import { PronounceButtons } from "../components/PronounceButtons";
import { api } from "../lib/api";
import { speakWord, stopSpeaking } from "../lib/speech";
import type { VocabBookItemDto } from "../lib/types";

interface VocabBookPageProps {
  flashcardAutoPronounce: boolean;
  onChangeFlashcardAutoPronounce: (v: boolean) => void;
  onMutated: () => void;
}

function HighlightWord({ text, word }: { text: string; word: string }) {
  if (!text || !word) return <>{text}</>;
  const escaped = word.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  const parts = text.split(new RegExp(`(${escaped})`, "gi"));
  return (
    <>
      {parts.map((part, idx) =>
        part.toLowerCase() === word.toLowerCase() ? (
          <mark
            key={idx}
            style={{
              backgroundColor: "var(--guess-bg)",
              color: "var(--guess-fg)",
            }}
            className="rounded px-1 py-0.5 font-medium"
          >
            {part}
          </mark>
        ) : (
          <span key={idx}>{part}</span>
        )
      )}
    </>
  );
}

export function VocabBookPage({
  flashcardAutoPronounce,
  onChangeFlashcardAutoPronounce,
  onMutated,
}: VocabBookPageProps) {
  const [subTab, setSubTab] = useState<"personal" | "core">("personal");
  const [status, setStatus] = useState<"unmastered" | "ready" | "mastered" | "all">("unmastered");
  const [query, setQuery] = useState("");
  const [items, setItems] = useState<VocabBookItemDto[]>([]);
  const [loading, setLoading] = useState(true);

  // Manual quick add
  const [newWord, setNewWord] = useState("");
  const [newMeaning, setNewMeaning] = useState("");
  const [adding, setAdding] = useState(false);

  // Inline edit state
  const [editingId, setEditingId] = useState<number | null>(null);
  const [editMeaning, setEditMeaning] = useState("");
  const [editNote, setEditNote] = useState("");

  // Flashcard review mode
  const [reviewQueue, setReviewQueue] = useState<VocabBookItemDto[] | null>(null);
  const [reviewIdx, setReviewIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [reviewBanner, setReviewBanner] = useState<string | null>(null);
  const [reviewStats, setReviewStats] = useState({ known: 0, forgot: 0 });
  const [reviewDone, setReviewDone] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listVocabBook(status, query);
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, [status, query]);

  useEffect(() => {
    void load();
  }, [load]);

  const handleManualAdd = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newWord.trim()) return;
    setAdding(true);
    try {
      await api.addVocabWord(newWord.trim(), newMeaning.trim(), null, "");
      setNewWord("");
      setNewMeaning("");
      await load();
      onMutated();
    } finally {
      setAdding(false);
    }
  };

  const handleSaveEdit = async (id: number) => {
    await api.updateVocabWord(id, editMeaning, editNote);
    setEditingId(null);
    await load();
  };

  const handleToggleMastered = async (id: number, mastered: boolean) => {
    await api.toggleVocabMastered(id, mastered);
    await load();
    onMutated();
  };

  const handleDelete = async (id: number) => {
    await api.deleteVocabWord(id);
    await load();
    onMutated();
  };

  const startFlashcards = (onlyReady: boolean) => {
    const candidates = onlyReady
      ? items.filter((i) => !i.mastered && i.cooldown_ready)
      : items.filter((i) => !i.mastered);
    if (candidates.length === 0) return;
    setReviewQueue(candidates);
    setReviewIdx(0);
    setFlipped(false);
    setReviewBanner(null);
    setReviewStats({ known: 0, forgot: 0 });
    setReviewDone(false);
  };

  const handleReviewAnswer = useCallback(
    async (known: boolean) => {
      if (!reviewQueue || reviewDone) return;
      const cur = reviewQueue[reviewIdx];
      if (!cur) return;
      const res = await api.reviewVocabWord(cur.id, known);
      setReviewStats((s) => ({
        known: s.known + (known ? 1 : 0),
        forgot: s.forgot + (known ? 0 : 1),
      }));

      if (res.just_mastered) {
        setReviewBanner("跨天复习达标，已自动标为「已掌握」");
      } else if (res.cooldown_blocked) {
        setReviewBanner("今日已复习过，明天再认识一次即掌握");
      } else {
        setReviewBanner(null);
      }

      if (reviewIdx + 1 < reviewQueue.length) {
        setReviewIdx((i) => i + 1);
        setFlipped(false);
      } else {
        setReviewDone(true);
      }
      onMutated();
    },
    [reviewQueue, reviewIdx, reviewDone, onMutated]
  );

  // Auto-pronounce when entering flashcard review or advancing to a new word
  const activeReviewWord =
    reviewQueue && !reviewDone ? reviewQueue[reviewIdx]?.word ?? null : null;
  useEffect(() => {
    if (!activeReviewWord || !flashcardAutoPronounce) return;
    speakWord(activeReviewWord, "us");
    return () => stopSpeaking();
  }, [activeReviewWord, flashcardAutoPronounce]);

  // Flashcard keyboard shortcuts
  useEffect(() => {
    if (!reviewQueue) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopSpeaking();
        setReviewQueue(null);
        void load();
        return;
      }
      if (reviewDone) return;
      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        const cur = reviewQueue[reviewIdx];
        if (cur) speakWord(cur.word, "us");
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped && e.key === "1") {
        void handleReviewAnswer(false);
      } else if (flipped && e.key === "2") {
        void handleReviewAnswer(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [reviewQueue, reviewIdx, reviewDone, flipped, handleReviewAnswer, load]);

  // ---------- Zen Flashcard Review Screen ----------
  if (reviewQueue) {
    const cur = reviewQueue[reviewIdx];

    return (
      <div className="flex h-full flex-col bg-[var(--bg-canvas)]">
        <header className="flex h-11 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] bg-[var(--bg-sidebar)] px-4">
          <button
            onClick={() => {
              setReviewQueue(null);
              void load();
            }}
            className="flex items-center gap-1.5 rounded-md px-2 py-1 text-[12.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} />
            <span>退出复习</span>
          </button>
          <span className="font-mono-num text-[12.5px] text-[var(--text-secondary)]">
            陌生词闪卡 · {Math.min(reviewIdx + 1, reviewQueue.length)} / {reviewQueue.length}
          </span>
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => onChangeFlashcardAutoPronounce(!flashcardAutoPronounce)}
              style={{
                backgroundColor: flashcardAutoPronounce ? "var(--bg-elevated)" : "transparent",
                color: flashcardAutoPronounce ? "var(--text-primary)" : "var(--text-muted)",
              }}
              className="flex items-center gap-1 rounded-md border border-[var(--border-subtle)] px-2 py-0.5 text-[11.5px] hover:border-[var(--border-strong)]"
              title="切换闪卡自动播音（可在设置中修改）"
            >
              {flashcardAutoPronounce ? <Volume2 size={12} /> : <VolumeX size={12} />}
              <span>{flashcardAutoPronounce ? "自动播音" : "已静音"}</span>
            </button>
            <span className="font-mono-num text-[12px] text-[var(--text-muted)]">
              认识 {reviewStats.known} · 忘记 {reviewStats.forgot}
            </span>
          </div>
        </header>

        <div className="flex flex-1 items-start justify-center overflow-y-auto p-6">
          {reviewDone ? (
            <div className="my-auto w-full max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 text-center">
              <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--correct-bg)] text-[var(--correct-fg)]">
                <Trophy size={22} />
              </div>
              <h2 className="mt-4 text-lg font-semibold">本轮复习完成</h2>
              <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
                认识 {reviewStats.known} 词 · 需加强 {reviewStats.forgot} 词
              </p>
              <button
                onClick={() => {
                  setReviewQueue(null);
                  void load();
                }}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="mt-6 w-full rounded-lg py-2.5 text-[13.5px] font-semibold"
              >
                返回陌生词库
              </button>
            </div>
          ) : (
            <div className="my-auto w-full max-w-xl space-y-4 py-2">
              {reviewBanner && (
                <div className="rounded-lg border border-[var(--guess-border)] bg-[var(--guess-bg)] px-3.5 py-2 text-center text-[12.5px] text-[var(--guess-fg)]">
                  {reviewBanner}
                </div>
              )}

              <div
                onClick={() => setFlipped((v) => !v)}
                className="cursor-pointer rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-8 text-center transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="flex items-center justify-center gap-2 text-[11.5px] text-[var(--text-muted)]">
                  {cur.source_question_id && (
                    <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-2 py-0.5">
                      来源 {cur.source_question_id}
                    </span>
                  )}
                  <span className="font-mono-num">
                    连对 {cur.review_streak}/2 · 遇到 {cur.lookup_count} 次
                  </span>
                </div>

                <div className="selectable-text mt-5 text-3xl font-semibold tracking-tight">
                  {cur.word}
                </div>
                <div className="mt-2 flex items-center justify-center gap-2">
                  {cur.phonetic && (
                    <span className="font-mono-num text-[13.5px] text-[var(--text-muted)]">
                      /{cur.phonetic}/
                    </span>
                  )}
                  <PronounceButtons word={cur.word} size="md" />
                </div>

                {cur.context_sentence && (
                  <p className="selectable-text mx-auto mt-4 max-w-lg text-[14.5px] leading-7 text-[var(--text-secondary)]">
                    <HighlightWord text={cur.context_sentence} word={cur.word} />
                  </p>
                )}

                {flipped ? (
                  <div className="mt-6 border-t border-[var(--border-subtle)] pt-5">
                    <div className="text-[17px] font-medium text-[var(--text-primary)]">
                      {cur.meaning || "（暂未填写中文释义）"}
                    </div>
                    {cur.note && (
                      <div className="mt-2 text-[13px] text-[var(--text-secondary)]">
                        笔记：{cur.note}
                      </div>
                    )}
                  </div>
                ) : (
                  <div className="mt-8 text-[12.5px] text-[var(--text-muted)]">
                    点击卡片或按 <span className="kbd-cap mx-1">Space</span> 查看释义 · 按{" "}
                    <span className="kbd-cap mx-1">S</span> 朗读发音 · 按{" "}
                    <span className="kbd-cap mx-1">A</span> AI 讲解
                  </div>
                )}
              </div>

              {flipped && (
                <div className="grid grid-cols-2 gap-3">
                  <button
                    onClick={() => void handleReviewAnswer(false)}
                    style={{
                      backgroundColor: "var(--wrong-bg)",
                      borderColor: "var(--wrong-border)",
                      color: "var(--wrong-fg)",
                    }}
                    className="flex items-center justify-center gap-2 rounded-xl border py-3 text-[14px] font-semibold"
                  >
                    <span className="kbd-cap">1</span>
                    <span>不认识 / 模糊</span>
                  </button>
                  <button
                    onClick={() => void handleReviewAnswer(true)}
                    style={{
                      backgroundColor: "var(--correct-bg)",
                      borderColor: "var(--correct-border)",
                      color: "var(--correct-fg)",
                    }}
                    className="flex items-center justify-center gap-2 rounded-xl border py-3 text-[14px] font-semibold"
                  >
                    <span className="kbd-cap">2</span>
                    <span>认识 (连对 +1)</span>
                  </button>
                </div>
              )}

              <FlashcardAiExplain
                word={cur.word}
                meaning={cur.meaning}
                contextSentence={cur.context_sentence}
                sourceQuestionId={cur.source_question_id}
              />
            </div>
          )}
        </div>
      </div>
    );
  }

  // ---------- Vocab List Management Screen ----------
  const readyCount = items.filter((i) => !i.mastered && i.cooldown_ready).length;
  const unmasteredCount = items.filter((i) => !i.mastered).length;

  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Header + Sub-tab Switcher */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">单词库</h1>
            <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
              刷题划词一键收录「我的陌生词库」 + 6,200+ 托业/商务核心分级词表系统背词
            </p>
          </div>
          {subTab === "personal" && (
            <div className="flex items-center gap-2">
              <button
                disabled={readyCount === 0}
                onClick={() => startFlashcards(true)}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
              >
                <Play size={13} />
                <span>闪卡复习 ({readyCount})</span>
              </button>
              {unmasteredCount > readyCount && (
                <button
                  onClick={() => startFlashcards(false)}
                  className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
                >
                  全部未掌握 ({unmasteredCount})
                </button>
              )}
            </div>
          )}
        </div>

        {/* Sub-tabs */}
        <div className="flex items-center gap-2 border-b border-[var(--border-subtle)] pb-3">
          <button
            onClick={() => setSubTab("personal")}
            style={{
              backgroundColor: subTab === "personal" ? "var(--accent-bg)" : "var(--bg-surface)",
              color: subTab === "personal" ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
            className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] font-medium"
          >
            我的陌生词库
          </button>
          <button
            onClick={() => setSubTab("core")}
            style={{
              backgroundColor: subTab === "core" ? "var(--accent-bg)" : "var(--bg-surface)",
              color: subTab === "core" ? "var(--accent-fg)" : "var(--text-secondary)",
            }}
            className="rounded-lg border border-[var(--border-subtle)] px-4 py-1.5 text-[13px] font-medium"
          >
            托业分级核心词表 (TSL / BSL / NGSL / NAWL)
          </button>
        </div>

        {subTab === "core" ? (
          <CoreVocabTab
            flashcardAutoPronounce={flashcardAutoPronounce}
            onChangeFlashcardAutoPronounce={onChangeFlashcardAutoPronounce}
            onVocabMutated={() => { onMutated(); void load(); }}
          />
        ) : (
          <>

        {/* Manual Quick Add */}
        <form
          onSubmit={handleManualAdd}
          className="flex flex-wrap items-center gap-2 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3"
        >
          <input
            value={newWord}
            onChange={(e) => setNewWord(e.target.value)}
            placeholder="输入英文单词或短语（如 reimburse）"
            className="min-w-[200px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <input
            value={newMeaning}
            onChange={(e) => setNewMeaning(e.target.value)}
            placeholder="中文释义（留空将自动从题库词典补全）"
            className="min-w-[220px] flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-1.5 text-[13px] text-[var(--text-primary)] outline-none focus:border-[var(--border-strong)]"
          />
          <button
            type="submit"
            disabled={adding || !newWord.trim()}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold disabled:opacity-40"
          >
            <Plus size={14} />
            <span>加入词库</span>
          </button>
        </form>

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div className="flex flex-wrap gap-1.5">
            {(
              [
                { id: "unmastered", label: "未掌握" },
                { id: "ready", label: "待复习 (过冷却)" },
                { id: "mastered", label: "已掌握" },
                { id: "all", label: "全部" },
              ] as const
            ).map((s) => (
              <button
                key={s.id}
                onClick={() => setStatus(s.id)}
                style={{
                  backgroundColor: status === s.id ? "var(--accent-bg)" : "var(--bg-surface)",
                  color: status === s.id ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="rounded-lg border border-[var(--border-subtle)] px-3 py-1 text-[12.5px] font-medium"
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1.5">
            <Search size={14} className="text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索单词、释义或笔记…"
              className="w-48 bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        {/* List */}
        {loading ? (
          <div className="py-12 text-center text-sm text-[var(--text-muted)]">加载中…</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-14 text-center">
            <div className="text-[14px] text-[var(--text-secondary)]">陌生词库还是空的</div>
            <div className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              刷题时双击/划选任意英文单词，或点击解析里的 Vocabulary Check 胶囊即可一键收录
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => {
              const isEditing = editingId === item.id;
              return (
                <div
                  key={item.id}
                  className="rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 transition-colors hover:border-[var(--border-strong)]"
                >
                  <div className="flex items-start justify-between gap-4">
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-2">
                        <span className="selectable-text text-[15.5px] font-semibold">
                          {item.word}
                        </span>
                        {item.phonetic && (
                          <span className="font-mono-num text-[12px] text-[var(--text-muted)]">
                            /{item.phonetic}/
                          </span>
                        )}
                        <PronounceButtons word={item.word} />
                        {item.lookup_count > 1 && (
                          <span className="font-mono-num rounded-md bg-[var(--wrong-bg)] px-1.5 py-0.5 text-[11px] text-[var(--wrong-fg)]">
                            遇到 {item.lookup_count} 次
                          </span>
                        )}
                        {item.source_question_id && (
                          <span className="font-mono-num rounded-md bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] text-[var(--text-muted)]">
                            {item.source_question_id}
                          </span>
                        )}
                        {item.mastered ? (
                          <span className="rounded-md bg-[var(--correct-bg)] px-2 py-0.5 text-[11px] text-[var(--correct-fg)]">
                            已掌握
                          </span>
                        ) : item.cooldown_ready ? (
                          <span className="font-mono-num rounded-md bg-[var(--guess-bg)] px-2 py-0.5 text-[11px] text-[var(--guess-fg)]">
                            待复习 ({item.review_streak}/2)
                          </span>
                        ) : (
                          <span className="font-mono-num rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                            今日已复习 ({item.review_streak}/2)
                          </span>
                        )}
                      </div>

                      {isEditing ? (
                        <div className="mt-2.5 flex flex-wrap items-center gap-2">
                          <input
                            value={editMeaning}
                            onChange={(e) => setEditMeaning(e.target.value)}
                            placeholder="中文释义"
                            className="flex-1 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[13px] outline-none"
                          />
                          <input
                            value={editNote}
                            onChange={(e) => setEditNote(e.target.value)}
                            placeholder="记忆笔记 / 搭配"
                            className="flex-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[13px] outline-none"
                          />
                          <button
                            onClick={() => void handleSaveEdit(item.id)}
                            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                            className="rounded-lg px-3 py-1 text-[12px] font-semibold"
                          >
                            保存
                          </button>
                          <button
                            onClick={() => setEditingId(null)}
                            className="rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 text-[12px] text-[var(--text-secondary)]"
                          >
                            取消
                          </button>
                        </div>
                      ) : (
                        <>
                          <div className="selectable-text mt-1 text-[13.5px] text-[var(--text-primary)]">
                            {item.meaning || (
                              <span className="text-[var(--text-muted)]">
                                暂无释义（点右侧编辑补全）
                              </span>
                            )}
                            {item.note && (
                              <span className="ml-2 text-[12.5px] text-[var(--text-secondary)]">
                                · {item.note}
                              </span>
                            )}
                          </div>
                          {item.context_sentence && (
                            <div className="selectable-text mt-1 text-[12.5px] leading-relaxed text-[var(--text-muted)]">
                              <HighlightWord text={item.context_sentence} word={item.word} />
                            </div>
                          )}
                        </>
                      )}
                    </div>

                    <div className="flex shrink-0 items-center gap-1.5">
                      <button
                        onClick={() => {
                          setEditingId(item.id);
                          setEditMeaning(item.meaning);
                          setEditNote(item.note);
                        }}
                        title="编辑释义与笔记"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      >
                        <Edit3 size={13} />
                      </button>
                      <button
                        onClick={() => void handleToggleMastered(item.id, !item.mastered)}
                        title={item.mastered ? "移回未掌握" : "标为已掌握"}
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--correct-fg)]"
                      >
                        {item.mastered ? <RotateCcw size={13} /> : <Check size={13} />}
                      </button>
                      <button
                        onClick={() => void handleDelete(item.id)}
                        title="删除"
                        className="flex h-7 w-7 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--wrong-border)] hover:text-[var(--wrong-fg)]"
                      >
                        <Trash2 size={13} />
                      </button>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
          </>
        )}
      </div>
    </div>
  );
}
