import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Check,
  ChevronLeft,
  ChevronRight,
  Play,
  Plus,
  RotateCcw,
  Search,
  Trophy,
  Volume2,
  VolumeX,
} from "lucide-react";
import { api } from "../lib/api";
import { speakWord, stopSpeaking } from "../lib/speech";
import type {
  CoreVocabItemDto,
  CoreVocabListSummaryDto,
} from "../lib/types";
import { FlashcardAiExplain } from "./FlashcardAiExplain";
import { PronounceButtons } from "./PronounceButtons";

interface CoreVocabTabProps {
  flashcardAutoPronounce: boolean;
  onChangeFlashcardAutoPronounce: (v: boolean) => void;
  onVocabMutated: () => void;
}

const PAGE_SIZE = 40;

export function CoreVocabTab({
  flashcardAutoPronounce,
  onChangeFlashcardAutoPronounce,
  onVocabMutated,
}: CoreVocabTabProps) {
  const [summaries, setSummaries] = useState<CoreVocabListSummaryDto[]>([]);
  const [listFilter, setListFilter] = useState<string>("TSL");
  const [band, setBand] = useState<number | null>(null);
  const [status, setStatus] = useState<"unseen" | "known" | "all">("unseen");
  const [query, setQuery] = useState("");
  const [page, setPage] = useState(0);

  const [items, setItems] = useState<CoreVocabItemDto[]>([]);
  const [total, setTotal] = useState(0);
  const [loading, setLoading] = useState(true);

  // Flashcard mode
  const [deck, setDeck] = useState<CoreVocabItemDto[] | null>(null);
  const [deckIdx, setDeckIdx] = useState(0);
  const [flipped, setFlipped] = useState(false);
  const [deckStats, setDeckStats] = useState({ known: 0, added: 0 });
  const [deckDone, setDeckDone] = useState(false);

  const loadSummaries = useCallback(async () => {
    const s = await api.getCoreVocabSummary();
    setSummaries(s);
  }, []);

  const loadItems = useCallback(async () => {
    setLoading(true);
    try {
      const res = await api.listCoreVocab(
        listFilter,
        band,
        status,
        query,
        PAGE_SIZE,
        page * PAGE_SIZE
      );
      setItems(res.items);
      setTotal(res.total);
    } finally {
      setLoading(false);
    }
  }, [listFilter, band, status, query, page]);

  useEffect(() => {
    void loadSummaries();
  }, [loadSummaries]);

  useEffect(() => {
    void loadItems();
  }, [loadItems]);

  const handleMarkKnown = async (item: CoreVocabItemDto, known: boolean) => {
    await api.setCoreVocabStatus(item.word_lower, known ? "known" : "unseen");
    await Promise.all([loadItems(), loadSummaries()]);
  };

  const handleAddToPersonal = async (item: CoreVocabItemDto) => {
    await api.addVocabWord(item.word, item.meaning, null, item.definition_en || "");
    await api.setCoreVocabStatus(item.word_lower, "learning");
    onVocabMutated();
    await loadItems();
  };

  const startDeck = () => {
    const batch = items.slice(0, 20);
    if (batch.length === 0) return;
    setDeck(batch);
    setDeckIdx(0);
    setFlipped(false);
    setDeckStats({ known: 0, added: 0 });
    setDeckDone(false);
  };

  const handleDeckAction = useCallback(
    async (known: boolean) => {
      if (!deck || deckDone) return;
      const cur = deck[deckIdx];
      if (!cur) return;

      if (known) {
        await api.setCoreVocabStatus(cur.word_lower, "known");
        setDeckStats((s) => ({ ...s, known: s.known + 1 }));
      } else {
        await api.addVocabWord(cur.word, cur.meaning, null, cur.definition_en || "");
        await api.setCoreVocabStatus(cur.word_lower, "learning");
        onVocabMutated();
        setDeckStats((s) => ({ ...s, added: s.added + 1 }));
      }

      if (deckIdx + 1 < deck.length) {
        setDeckIdx((i) => i + 1);
        setFlipped(false);
      } else {
        setDeckDone(true);
        void loadSummaries();
      }
    },
    [deck, deckIdx, deckDone, onVocabMutated, loadSummaries]
  );

  // Auto-pronounce when starting core flashcard deck or advancing to next word
  const activeDeckWord = deck && !deckDone ? deck[deckIdx]?.word ?? null : null;
  useEffect(() => {
    if (!activeDeckWord || !flashcardAutoPronounce) return;
    speakWord(activeDeckWord, "us");
    return () => stopSpeaking();
  }, [activeDeckWord, flashcardAutoPronounce]);

  useEffect(() => {
    if (!deck) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        stopSpeaking();
        setDeck(null);
        void loadItems();
        return;
      }
      if (deckDone) return;
      if (e.key === "s" || e.key === "S") {
        e.preventDefault();
        const cur = deck[deckIdx];
        if (cur) speakWord(cur.word, "us");
      } else if (e.key === " " || e.key === "Enter") {
        e.preventDefault();
        setFlipped((v) => !v);
      } else if (flipped && e.key === "1") {
        void handleDeckAction(false);
      } else if (flipped && e.key === "2") {
        void handleDeckAction(true);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [deck, deckIdx, deckDone, flipped, handleDeckAction, loadItems]);

  // ---------- Flashcard View ----------
  if (deck) {
    const cur = deck[deckIdx];
    return (
      <div className="space-y-5">
        <div className="flex items-center justify-between border-b border-[var(--border-subtle)] pb-3">
          <button
            onClick={() => {
              setDeck(null);
              void loadItems();
            }}
            className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12.5px] text-[var(--text-secondary)] hover:text-[var(--text-primary)]"
          >
            <ArrowLeft size={14} />
            <span>返回词表</span>
          </button>
          <span className="font-mono-num text-[13px] text-[var(--text-secondary)]">
            核心词闪卡 · {Math.min(deckIdx + 1, deck.length)} / {deck.length}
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
              已掌握 {deckStats.known} · 加陌生词 {deckStats.added}
            </span>
          </div>
        </div>

        {deckDone ? (
          <div className="mx-auto max-w-md rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-7 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-xl bg-[var(--correct-bg)] text-[var(--correct-fg)]">
              <Trophy size={22} />
            </div>
            <h3 className="mt-4 text-lg font-semibold">本组 20 词背诵完成</h3>
            <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
              标已掌握 {deckStats.known} 词 · 收入陌生词库 {deckStats.added} 词
            </p>
            <button
              onClick={() => {
                setDeck(null);
                void loadItems();
              }}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="mt-5 w-full rounded-lg py-2.5 text-[13.5px] font-semibold"
            >
              返回词表继续下一组
            </button>
          </div>
        ) : (
          <div className="mx-auto max-w-xl space-y-4 py-4">
            <div
              onClick={() => setFlipped((v) => !v)}
              className="cursor-pointer rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-9 text-center transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="flex items-center justify-center gap-1.5 text-[11.5px]">
                {cur.lists.map((l) => (
                  <span
                    key={l}
                    className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]"
                  >
                    {l}
                  </span>
                ))}
                <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-muted)]">
                  Band {cur.band}
                </span>
              </div>

              <div className="selectable-text mt-5 text-3xl font-semibold tracking-tight">
                {cur.word}
              </div>
              <div className="mt-2 flex items-center justify-center gap-2">
                {cur.phonetic && (
                  <span className="font-mono-num text-[14px] text-[var(--text-muted)]">
                    /{cur.phonetic}/
                  </span>
                )}
                <PronounceButtons word={cur.word} size="md" />
              </div>

              {flipped ? (
                <div className="mt-6 space-y-2 border-t border-[var(--border-subtle)] pt-5">
                  <div className="text-[17px] font-medium text-[var(--text-primary)]">
                    {cur.meaning || "（暂无中文释义）"}
                  </div>
                  {cur.definition_en && (
                    <div className="text-[13px] leading-relaxed text-[var(--text-secondary)]">
                      {cur.definition_en}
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
                  onClick={() => void handleDeckAction(false)}
                  style={{
                    backgroundColor: "var(--guess-bg)",
                    borderColor: "var(--guess-border)",
                    color: "var(--guess-fg)",
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border py-3 text-[13.5px] font-semibold"
                >
                  <span className="kbd-cap">1</span>
                  <span>不认识 · 加入陌生词库</span>
                </button>
                <button
                  onClick={() => void handleDeckAction(true)}
                  style={{
                    backgroundColor: "var(--correct-bg)",
                    borderColor: "var(--correct-border)",
                    color: "var(--correct-fg)",
                  }}
                  className="flex items-center justify-center gap-2 rounded-xl border py-3 text-[13.5px] font-semibold"
                >
                  <span className="kbd-cap">2</span>
                  <span>认识 · 标为已掌握</span>
                </button>
              </div>
            )}

            <FlashcardAiExplain
              word={cur.word}
              meaning={cur.meaning}
              contextSentence={cur.definition_en || null}
            />
          </div>
        )}
      </div>
    );
  }

  // ---------- Browser View ----------
  const totalPages = Math.max(1, Math.ceil(total / PAGE_SIZE));

  return (
    <div className="space-y-4">
      {/* List selector cards */}
      <div className="grid grid-cols-5 gap-2.5">
        {summaries.map((s) => {
          const active = listFilter === s.list_name;
          const pct = s.total > 0 ? Math.round((s.known / s.total) * 100) : 0;
          return (
            <button
              key={s.list_name}
              onClick={() => {
                setListFilter(s.list_name);
                setPage(0);
              }}
              style={{
                borderColor: active ? "var(--text-primary)" : "var(--border-subtle)",
                backgroundColor: active ? "var(--selection-bg)" : "var(--bg-surface)",
              }}
              className="rounded-xl border p-3 text-left transition-colors hover:border-[var(--border-strong)]"
            >
              <div className="text-[12.5px] font-semibold">{s.label}</div>
              <div className="font-mono-num mt-1 text-[11.5px] text-[var(--text-muted)]">
                已掌握 {s.known} / {s.total}
              </div>
              <div className="mt-2 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  style={{ width: `${pct}%`, backgroundColor: "var(--correct-fg)" }}
                  className="h-full rounded-full"
                />
              </div>
            </button>
          );
        })}
      </div>

      {/* Filters & Flashcard CTA */}
      <div className="flex flex-wrap items-center justify-between gap-2.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3">
        <div className="flex flex-wrap items-center gap-2">
          {(
            [
              { id: "unseen", label: "待背诵" },
              { id: "known", label: "已掌握" },
              { id: "all", label: "全部" },
            ] as const
          ).map((s) => (
            <button
              key={s.id}
              onClick={() => {
                setStatus(s.id);
                setPage(0);
              }}
              style={{
                backgroundColor: status === s.id ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: status === s.id ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="rounded-lg px-2.5 py-1 text-[12px] font-medium"
            >
              {s.label}
            </button>
          ))}

          <select
            value={band ?? ""}
            onChange={(e) => {
              setBand(e.target.value ? Number(e.target.value) : null);
              setPage(0);
            }}
            className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 text-[12px] outline-none"
          >
            <option value="">全部难度 Band</option>
            {Array.from({ length: 12 }, (_, i) => i + 1).map((b) => (
              <option key={b} value={b}>
                Band {b} {b <= 4 ? "(基础)" : b <= 8 ? "(进阶)" : "(高阶)"}
              </option>
            ))}
          </select>

          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1">
            <Search size={13} className="text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => {
                setQuery(e.target.value);
                setPage(0);
              }}
              placeholder="搜英文或中文…"
              className="w-36 bg-transparent text-[12px] outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>
        </div>

        <button
          disabled={items.length === 0}
          onClick={startDeck}
          style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
          className="flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold disabled:opacity-40"
        >
          <Play size={12} />
          <span>闪卡背当前 20 词</span>
        </button>
      </div>

      {/* Word List */}
      {loading ? (
        <div className="py-10 text-center text-sm text-[var(--text-muted)]">加载核心词表中…</div>
      ) : items.length === 0 ? (
        <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-12 text-center text-[13px] text-[var(--text-muted)]">
          当前筛选下没有单词
        </div>
      ) : (
        <>
          <div className="space-y-1.5">
            {items.map((item) => (
              <div
                key={item.word_lower}
                className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-2.5 hover:border-[var(--border-strong)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="selectable-text text-[14.5px] font-semibold">
                      {item.word}
                    </span>
                    {item.phonetic && (
                      <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                        /{item.phonetic}/
                      </span>
                    )}
                    <PronounceButtons word={item.word} />
                    {item.lists.map((l) => (
                      <span
                        key={l}
                        className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-secondary)]"
                      >
                        {l}
                      </span>
                    ))}
                    <span className="font-mono-num text-[10.5px] text-[var(--text-muted)]">
                      B{item.band}
                    </span>
                  </div>
                  <div className="selectable-text mt-0.5 truncate text-[13px] text-[var(--text-secondary)]">
                    {item.meaning || item.definition_en}
                  </div>
                </div>

                <div className="flex shrink-0 items-center gap-1.5">
                  <button
                    onClick={() => void handleAddToPersonal(item)}
                    style={{
                      backgroundColor: item.in_vocab_book ? "var(--guess-bg)" : "var(--bg-canvas)",
                      color: item.in_vocab_book ? "var(--guess-fg)" : "var(--text-secondary)",
                      borderColor: item.in_vocab_book
                        ? "var(--guess-border)"
                        : "var(--border-subtle)",
                    }}
                    className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium"
                    title="加入我的陌生词库重点巩固"
                  >
                    {item.in_vocab_book ? <Check size={11} /> : <Plus size={11} />}
                    <span>{item.in_vocab_book ? "已在陌生词" : "加陌生词"}</span>
                  </button>
                  <button
                    onClick={() => void handleMarkKnown(item, item.status !== "known")}
                    style={{
                      backgroundColor:
                        item.status === "known" ? "var(--correct-bg)" : "var(--bg-canvas)",
                      color:
                        item.status === "known" ? "var(--correct-fg)" : "var(--text-secondary)",
                      borderColor:
                        item.status === "known" ? "var(--correct-border)" : "var(--border-subtle)",
                    }}
                    className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[11.5px] font-medium"
                  >
                    {item.status === "known" ? <RotateCcw size={11} /> : <Check size={11} />}
                    <span>{item.status === "known" ? "已掌握" : "标掌握"}</span>
                  </button>
                </div>
              </div>
            ))}
          </div>

          {/* Pagination */}
          <div className="flex items-center justify-between pt-2 text-[12px] text-[var(--text-secondary)]">
            <span className="font-mono-num">
              共 {total} 词 · 第 {page + 1} / {totalPages} 页
            </span>
            <div className="flex items-center gap-1.5">
              <button
                disabled={page === 0}
                onClick={() => setPage((p) => Math.max(0, p - 1))}
                className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 disabled:opacity-30"
              >
                <ChevronLeft size={13} />
                <span>上一页</span>
              </button>
              <button
                disabled={page + 1 >= totalPages}
                onClick={() => setPage((p) => p + 1)}
                className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-2.5 py-1 disabled:opacity-30"
              >
                <span>下一页</span>
                <ChevronRight size={13} />
              </button>
            </div>
          </div>
        </>
      )}
    </div>
  );
}
