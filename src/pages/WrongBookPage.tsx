import { useCallback, useEffect, useState } from "react";
import { Check, Play, RotateCcw } from "lucide-react";
import { api } from "../lib/api";
import type { CategoryStat, WrongBookItemDto } from "../lib/types";

interface WrongBookPageProps {
  categories: CategoryStat[];
  showListening: boolean;
  onStartRetry: (
    part: number | null,
    category: string | null,
    onlyReady: boolean
  ) => Promise<void>;
  onMutated: () => void;
}

export function WrongBookPage({
  categories,
  showListening,
  onStartRetry,
  onMutated,
}: WrongBookPageProps) {
  const [part, setPart] = useState<number | null>(null);
  const [category, setCategory] = useState<string>("");
  const [status, setStatus] = useState<"unmastered" | "ready" | "mastered" | "all">("unmastered");
  const [items, setItems] = useState<WrongBookItemDto[]>([]);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);

  const load = useCallback(async () => {
    setLoading(true);
    try {
      const list = await api.listWrongBook(part, category || null, status);
      setItems(list);
    } finally {
      setLoading(false);
    }
  }, [part, category, status]);

  useEffect(() => {
    void load();
  }, [load]);

  const uniqueCats = Array.from(
    new Set(
      categories
        .filter((c) => (part ? c.part === part : true))
        .map((c) => c.category)
    )
  );

  const handleToggleMastered = async (qid: string, nextMastered: boolean) => {
    await api.toggleWrongMastered(qid, nextMastered);
    await load();
    onMutated();
  };

  const handleRetry = async (onlyReady: boolean) => {
    setBusy(true);
    try {
      await onStartRetry(part, category || null, onlyReady);
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="mx-auto max-w-5xl space-y-5">
        {/* Header */}
        <div className="flex flex-wrap items-end justify-between gap-4">
          <div>
            <h1 className="text-[22px] font-semibold tracking-tight">错题库</h1>
            <p className="mt-1 text-[13.5px] text-[var(--text-secondary)]">
              自动收录答错题与「蒙对/不稳」题 · 跨天连续答对 2 次自动掌握（防短期记忆作弊）
            </p>
          </div>
          <div className="flex items-center gap-2">
            <button
              disabled={busy || items.length === 0}
              onClick={() => handleRetry(true)}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-40"
            >
              <Play size={13} />
              <span>重刷待巩固错题</span>
            </button>
            <button
              disabled={busy || items.length === 0}
              onClick={() => handleRetry(false)}
              className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3.5 py-2 text-[12.5px] font-medium text-[var(--text-secondary)] hover:text-[var(--text-primary)] disabled:opacity-40"
            >
              忽略冷却全部重刷
            </button>
          </div>
        </div>

        {/* Filters */}
        <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-3.5">
          <div className="flex flex-wrap items-center gap-2">
            {[
              { id: "unmastered", label: "未掌握" },
              { id: "ready", label: "待巩固 (过冷却)" },
              { id: "mastered", label: "已掌握" },
              { id: "all", label: "全部" },
            ].map((s) => (
              <button
                key={s.id}
                onClick={() => setStatus(s.id as typeof status)}
                style={{
                  backgroundColor: status === s.id ? "var(--accent-bg)" : "var(--bg-subtle)",
                  color: status === s.id ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="rounded-lg px-3 py-1 text-[12.5px] font-medium transition-colors"
              >
                {s.label}
              </button>
            ))}
          </div>

          <div className="flex items-center gap-2">
            <select
              value={part ?? ""}
              onChange={(e) => {
                setPart(e.target.value ? Number(e.target.value) : null);
                setCategory("");
              }}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none"
            >
              <option value="">全部 Part</option>
              {showListening && (
                <>
                  <option value="1">Part 1 · 照片描述</option>
                  <option value="2">Part 2 · 问句应答</option>
                  <option value="3">Part 3 · 简短对话</option>
                  <option value="4">Part 4 · 简短独白</option>
                </>
              )}
              <option value="5">Part 5 · 词法单句</option>
              <option value="6">Part 6 · 篇章填空</option>
              <option value="7">Part 7 · 阅读理解</option>
            </select>

            <select
              value={category}
              onChange={(e) => setCategory(e.target.value)}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12.5px] text-[var(--text-primary)] outline-none"
            >
              <option value="">全部考点</option>
              {uniqueCats.map((c) => (
                <option key={c} value={c}>
                  {c}
                </option>
              ))}
            </select>
          </div>
        </div>

        {/* List */}
        {loading ? (
          <div className="py-12 text-center text-sm text-[var(--text-muted)]">加载中…</div>
        ) : items.length === 0 ? (
          <div className="rounded-xl border border-dashed border-[var(--border-subtle)] py-14 text-center">
            <div className="text-[14px] text-[var(--text-secondary)]">当前筛选下没有错题</div>
            <div className="mt-1 text-[12.5px] text-[var(--text-muted)]">
              做错或按 M 标「蒙对」的题目会自动收录到这里
            </div>
          </div>
        ) : (
          <div className="space-y-2">
            {items.map((item) => (
              <div
                key={item.question_id}
                className="flex items-center justify-between gap-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-4 py-3 transition-colors hover:border-[var(--border-strong)]"
              >
                <div className="min-w-0 flex-1">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num text-[12px] font-semibold">
                      {item.test_no > 0
                        ? `Test ${String(item.test_no).padStart(2, "0")}`
                        : "扩展题库"}{" "}
                      · P{item.part} · Q{item.q_no}
                    </span>
                    <span className="rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] text-[var(--text-secondary)]">
                      {item.category}
                    </span>
                    {item.wrong_count > 0 && (
                      <span className="font-mono-num text-[11.5px] text-[var(--wrong-fg)]">
                        错 {item.wrong_count}
                      </span>
                    )}
                    {item.guess_count > 0 && (
                      <span className="font-mono-num text-[11.5px] text-[var(--guess-fg)]">
                        蒙 {item.guess_count}
                      </span>
                    )}
                    {item.mastered ? (
                      <span className="rounded-md bg-[var(--correct-bg)] px-2 py-0.5 text-[11px] text-[var(--correct-fg)]">
                        已掌握
                      </span>
                    ) : item.cooldown_ready ? (
                      <span className="font-mono-num rounded-md bg-[var(--guess-bg)] px-2 py-0.5 text-[11px] text-[var(--guess-fg)]">
                        待巩固 ({item.correct_streak}/2)
                      </span>
                    ) : (
                      <span className="font-mono-num rounded-md bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                        今日已巩固 · 明日再对即掌握 ({item.correct_streak}/2)
                      </span>
                    )}
                  </div>
                  <div className="mt-1 truncate text-[13.5px] text-[var(--text-secondary)]">
                    {item.stem_preview}
                  </div>
                </div>

                <button
                  onClick={() => handleToggleMastered(item.question_id, !item.mastered)}
                  className="flex shrink-0 items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-[12px] text-[var(--text-secondary)] transition-colors hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                >
                  {item.mastered ? (
                    <>
                      <RotateCcw size={12} />
                      <span>移回未掌握</span>
                    </>
                  ) : (
                    <>
                      <Check size={13} />
                      <span>标已掌握</span>
                    </>
                  )}
                </button>
              </div>
            ))}
          </div>
        )}
      </div>
    </div>
  );
}
