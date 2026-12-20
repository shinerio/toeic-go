import { useCallback, useEffect, useMemo, useRef, useState } from "react";
import { ArrowLeft, Check, RotateCcw, Search, X } from "lucide-react";
import { MarkdownView } from "../components/MarkdownView";
import { api } from "../lib/api";
import { useIsMobileLayout } from "../lib/platform";
import type { GuideEntry } from "../lib/types";

function GuideProgressRing({
  progress,
  completed,
  size = 16,
}: {
  progress: number;
  completed: boolean;
  size?: number;
}) {
  if (completed) {
    return (
      <span
        style={{
          width: size,
          height: size,
          backgroundColor: "var(--correct-bg)",
          borderColor: "var(--correct-border)",
          color: "var(--correct-fg)",
        }}
        className="inline-flex shrink-0 items-center justify-center rounded-full border"
        title="已阅读完成"
      >
        <Check size={Math.max(9, size - 6)} strokeWidth={2.8} />
      </span>
    );
  }

  const pct = Math.round(Math.max(0, Math.min(1, progress)) * 100);
  const strokeWidth = 2;
  const radius = (size - strokeWidth) / 2;
  const circumference = 2 * Math.PI * radius;
  const visualRatio = pct > 0 ? Math.max(0.08, Math.min(0.98, progress)) : 0;
  const dashOffset = circumference * (1 - visualRatio);

  return (
    <svg
      width={size}
      height={size}
      viewBox={`0 0 ${size} ${size}`}
      className="shrink-0"
      aria-label={pct > 0 ? `已阅读 ${pct}%` : "未读"}
    >
      <title>{pct > 0 ? `已阅读 ${pct}% · 点开自动续读` : "未读"}</title>
      <circle
        cx={size / 2}
        cy={size / 2}
        r={radius}
        fill="none"
        stroke="var(--border-strong)"
        strokeWidth={strokeWidth}
        opacity={pct > 0 ? 0.55 : 0.45}
      />
      {pct > 0 && (
        <circle
          cx={size / 2}
          cy={size / 2}
          r={radius}
          fill="none"
          stroke="var(--guess-fg)"
          strokeWidth={strokeWidth}
          strokeDasharray={circumference}
          strokeDashoffset={dashOffset}
          strokeLinecap="round"
          transform={`rotate(-90 ${size / 2} ${size / 2})`}
        />
      )}
    </svg>
  );
}

export function GuidesPage() {
  const isMobile = useIsMobileLayout();
  const [guides, setGuides] = useState<GuideEntry[]>([]);
  const [activeFile, setActiveFile] = useState<string>("");
  const [mobileShowReader, setMobileShowReader] = useState(false);
  const [loadedFile, setLoadedFile] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [query, setQuery] = useState("");
  const [restoreVersion, setRestoreVersion] = useState(0);

  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const guidesRef = useRef<GuideEntry[]>([]);
  const isRestoringRef = useRef(false);
  const restoreTimerRef = useRef<number | null>(null);
  const saveTimerRef = useRef<number | null>(null);
  const pendingSaveRef = useRef<{ file: string; progress: number; completed: boolean } | null>(
    null
  );

  guidesRef.current = guides;

  const flushPendingSave = useCallback(() => {
    if (saveTimerRef.current !== null) {
      window.clearTimeout(saveTimerRef.current);
      saveTimerRef.current = null;
    }
    const pending = pendingSaveRef.current;
    if (pending) {
      pendingSaveRef.current = null;
      void api.saveGuideProgress(pending.file, pending.progress, pending.completed).catch(() => {});
    }
  }, []);

  const scheduleSave = useCallback(
    (file: string, progress: number, completed: boolean, immediate = false) => {
      pendingSaveRef.current = { file, progress, completed };
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
      if (immediate) {
        flushPendingSave();
      } else {
        saveTimerRef.current = window.setTimeout(() => {
          flushPendingSave();
        }, 250);
      }
    },
    [flushPendingSave]
  );

  // Flush any pending scroll progress when leaving GuidesPage
  useEffect(() => {
    return () => {
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      flushPendingSave();
    };
  }, [flushPendingSave]);

  useEffect(() => {
    void api.listGuides().then((list) => {
      setGuides(list);
      if (list.length > 0) setActiveFile(list[0].file);
    });
  }, []);

  useEffect(() => {
    if (!activeFile) return;
    let cancelled = false;
    void api
      .readGuide(activeFile)
      .then((md) => {
        if (cancelled) return;
        setContent(md);
        setLoadedFile(activeFile);
        setRestoreVersion((v) => v + 1);
      })
      .catch(() => {
        if (cancelled) return;
        setContent("读取失败");
        setLoadedFile(activeFile);
      });
    return () => {
      cancelled = true;
    };
  }, [activeFile]);

  const groups = Array.from(new Set(guides.map((g) => g.group || "专题总结")));
  const activeGuide = guides.find((g) => g.file === activeFile);
  const completedCount = guides.filter((g) => g.completed).length;

  // Strip HTML comments (e.g. template comments in 01_试题集.md) and filter sections cleanly when searching
  const displayMarkdown = useMemo(() => {
    const cleaned = content.replace(/<!--[\s\S]*?-->/g, "").trim();
    const q = query.trim().toLowerCase();
    if (!q) return cleaned;

    // Split by Markdown H2/H3 sections so matched sections retain full tables & formatting!
    const sections = cleaned.split(/(?=\n##+\s+)/);
    const matched = sections.filter((sec) => sec.toLowerCase().includes(q));
    if (matched.length === 0) return "";
    return matched.join("\n\n---\n\n");
  }, [content, query]);

  // Auto-jump to last saved scroll position whenever a guide finishes loading
  useEffect(() => {
    if (!loadedFile || loadedFile !== activeFile) return;
    if (query.trim()) return;
    const el = scrollContainerRef.current;
    if (!el) return;

    const entry = guidesRef.current.find((g) => g.file === loadedFile);
    const savedProgress = entry?.progress ?? 0;
    const isCompleted = entry?.completed ?? false;
    const shouldRestore =
      (!isCompleted && savedProgress > 0.01) ||
      (isCompleted && savedProgress > 0.01 && savedProgress < 0.95);

    isRestoringRef.current = true;
    if (restoreTimerRef.current !== null) {
      window.clearTimeout(restoreTimerRef.current);
    }

    const applyScroll = () => {
      const container = scrollContainerRef.current;
      if (!container) return;
      const maxScroll = Math.max(0, container.scrollHeight - container.clientHeight);
      container.scrollTop = shouldRestore ? Math.round(savedProgress * maxScroll) : 0;
    };

    const raf1 = window.requestAnimationFrame(() => {
      applyScroll();
      window.requestAnimationFrame(() => {
        applyScroll();
        restoreTimerRef.current = window.setTimeout(() => {
          isRestoringRef.current = false;
        }, 120);
      });
    });

    return () => {
      window.cancelAnimationFrame(raf1);
    };
  }, [restoreVersion, loadedFile, activeFile, query]);

  const updateLocalGuide = useCallback(
    (file: string, progress: number, completed: boolean) => {
      setGuides((prev) =>
        prev.map((g) =>
          g.file === file
            ? {
                ...g,
                progress,
                completed,
              }
            : g
        )
      );
    },
    []
  );

  const handleSelectGuide = (file: string) => {
    if (file === activeFile) {
      if (isMobile) setMobileShowReader(true);
      return;
    }
    flushPendingSave();
    setActiveFile(file);
    setQuery("");
    if (isMobile) setMobileShowReader(true);
  };

  const handleScroll = () => {
    if (isRestoringRef.current) return;
    if (!activeFile || loadedFile !== activeFile) return;
    if (query.trim()) return;

    const el = scrollContainerRef.current;
    if (!el) return;

    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll <= 16) return;

    const rawRatio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    const reachedBottom = maxScroll - el.scrollTop <= 28 || rawRatio >= 0.97;
    const current = guidesRef.current.find((g) => g.file === activeFile);
    const wasCompleted = Boolean(current?.completed);
    const nextCompleted = wasCompleted || reachedBottom;
    const nextProgress = reachedBottom ? 1 : rawRatio;

    updateLocalGuide(activeFile, nextProgress, nextCompleted);
    scheduleSave(activeFile, nextProgress, nextCompleted, reachedBottom && !wasCompleted);
  };

  // For short guides that fit within a single viewport, scrolling wheel downward marks them read
  const handleWheel = (e: React.WheelEvent<HTMLDivElement>) => {
    if (e.deltaY <= 0) return;
    if (isRestoringRef.current || !activeFile || loadedFile !== activeFile || query.trim()) {
      return;
    }
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = el.scrollHeight - el.clientHeight;
    if (maxScroll > 16) return;

    const current = guidesRef.current.find((g) => g.file === activeFile);
    if (current?.completed) return;

    updateLocalGuide(activeFile, 1, true);
    scheduleSave(activeFile, 1, true, true);
  };

  const handleSetReadStatus = (file: string, completed: boolean) => {
    if (pendingSaveRef.current?.file === file) {
      pendingSaveRef.current = null;
      if (saveTimerRef.current !== null) {
        window.clearTimeout(saveTimerRef.current);
        saveTimerRef.current = null;
      }
    }

    const nextProgress = completed ? 1 : 0;
    updateLocalGuide(file, nextProgress, completed);
    void api.setGuideReadStatus(file, completed).catch(() => {});

    // When marking current guide as unread, reset scroll to top cleanly
    if (!completed && file === activeFile && scrollContainerRef.current) {
      isRestoringRef.current = true;
      if (restoreTimerRef.current !== null) {
        window.clearTimeout(restoreTimerRef.current);
      }
      scrollContainerRef.current.scrollTo({ top: 0, behavior: "smooth" });
      restoreTimerRef.current = window.setTimeout(() => {
        isRestoringRef.current = false;
      }, 320);
    }
  };

  const activePct = Math.round((activeGuide?.progress ?? 0) * 100);
  const overallPct = guides.length > 0 ? Math.round((completedCount / guides.length) * 100) : 0;

  const showIndexPane = !isMobile || !mobileShowReader;
  const showReaderPane = !isMobile || mobileShowReader;

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left Document Index */}
      {showIndexPane && (
      <aside
        style={{
          borderRight: isMobile ? undefined : "1px solid var(--border-subtle)",
        }}
        className={`glass-chrome flex shrink-0 flex-col overflow-y-auto p-3.5 ${
          isMobile ? "w-full" : "w-64"
        }`}
      >
        <div className="mb-3 px-2">
          <div className="flex items-center justify-between">
            <span className="text-[14px] font-semibold">速查手册 ({guides.length})</span>
            <span
              style={{
                color:
                  guides.length > 0 && completedCount === guides.length
                    ? "var(--correct-fg)"
                    : "var(--text-secondary)",
              }}
              className="font-mono-num text-[11.5px] font-medium"
            >
              已读 {completedCount}/{guides.length}
            </span>
          </div>
          <div className="mt-1.5 h-1 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
            <div
              style={{
                width: `${overallPct}%`,
                backgroundColor:
                  overallPct === 100 ? "var(--correct-fg)" : "var(--accent-bg)",
              }}
              className="h-full rounded-full transition-[width] duration-300"
            />
          </div>
          <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
            真题规律 · 12 大语法精讲 · 核心笔记
          </div>
        </div>

        <div className="space-y-4">
          {groups.map((grp) => {
            const list = guides.filter((g) => (g.group || "专题总结") === grp);
            const grpDone = list.filter((g) => g.completed).length;
            return (
              <div key={grp}>
                <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium tracking-wider text-[var(--text-muted)]">
                  <span>{grp}</span>
                  <span className="font-mono-num">
                    {grpDone}/{list.length}
                  </span>
                </div>
                <div className="space-y-0.5">
                  {list.map((g) => {
                    const active = g.file === activeFile;
                    const pct = Math.round(g.progress * 100);
                    const hasProgress = g.completed || pct > 0;
                    return (
                      <div key={g.file} className="group relative flex items-center">
                        <button
                          onClick={() => handleSelectGuide(g.file)}
                          style={{
                            backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                            color: active ? "var(--text-primary)" : "var(--text-secondary)",
                          }}
                          className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 pr-8 text-left text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                        >
                          <GuideProgressRing
                            progress={g.progress}
                            completed={g.completed}
                            size={15}
                          />
                          <span className="truncate">{g.title}</span>
                        </button>

                        {/* Right side: subtle progress percentage, swaps to quick reset-to-unread on hover */}
                        {!g.completed && pct > 0 && (
                          <span className="font-mono-num pointer-events-none absolute right-2 text-[10.5px] text-[var(--text-muted)] group-hover:opacity-0">
                            {pct}%
                          </span>
                        )}
                        {hasProgress && (
                          <button
                            type="button"
                            onClick={(e) => {
                              e.stopPropagation();
                              handleSetReadStatus(g.file, false);
                            }}
                            title="重新标记为未读"
                            className="absolute right-1.5 flex h-6 w-6 items-center justify-center rounded-md text-[var(--text-muted)] opacity-0 transition-opacity hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)] group-hover:opacity-100"
                          >
                            <RotateCcw size={12} />
                          </button>
                        )}
                      </div>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </aside>
      )}

      {/* Right Rendered Markdown Reader */}
      {showReaderPane && (
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="glass-chrome flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 sm:h-12 sm:flex-nowrap sm:gap-3 sm:px-6 sm:py-0">
          <div className="flex min-w-0 items-center gap-2">
            {isMobile && (
              <button
                type="button"
                onClick={() => setMobileShowReader(false)}
                className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)]"
              >
                <ArrowLeft size={15} />
              </button>
            )}
            <span className="truncate text-[14px] font-semibold">
              {activeGuide?.title ?? "速查手册"}
            </span>
            {!isMobile && activeGuide?.group && (
              <span className="shrink-0 rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                {activeGuide.group}
              </span>
            )}
          </div>

          <div className="flex shrink-0 items-center gap-2">
            {/* Live reading status & manual unread/read toggle */}
            {activeGuide && (
              <div className="flex items-center gap-1.5">
                {activeGuide.completed ? (
                  <>
                    <span
                      style={{
                        backgroundColor: "var(--correct-bg)",
                        borderColor: "var(--correct-border)",
                        color: "var(--correct-fg)",
                      }}
                      className="inline-flex items-center gap-1 rounded-md border px-2 py-1 text-[11.5px] font-medium"
                    >
                      <Check size={12} strokeWidth={2.5} />
                      <span>已读完</span>
                    </span>
                    <button
                      type="button"
                      onClick={() => handleSetReadStatus(activeGuide.file, false)}
                      className="btn-press inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] font-medium text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                      title="清除阅读进度并重新标记为未读"
                    >
                      <RotateCcw size={12} />
                      <span>标为未读</span>
                    </button>
                  </>
                ) : (
                  <>
                    <span className="inline-flex items-center gap-1.5 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)]">
                      <GuideProgressRing
                        progress={activeGuide.progress}
                        completed={false}
                        size={13}
                      />
                      <span className="font-mono-num">
                        {activePct > 0 ? `已读 ${activePct}%` : "未读"}
                      </span>
                    </span>
                    {activePct > 0 && (
                      <button
                        type="button"
                        onClick={() => handleSetReadStatus(activeGuide.file, false)}
                        className="btn-press inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)]"
                        title="重置进度并回到顶部"
                      >
                        <RotateCcw size={11.5} />
                        <span>标为未读</span>
                      </button>
                    )}
                    <button
                      type="button"
                      onClick={() => handleSetReadStatus(activeGuide.file, true)}
                      className="btn-press inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--correct-fg)]"
                      title="手动标记为已读"
                    >
                      <Check size={12} />
                      <span>标为已读</span>
                    </button>
                  </>
                )}
              </div>
            )}

            <div className="hidden items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1 sm:flex">
              <Search size={13} className="text-[var(--text-muted)]" />
              <input
                value={query}
                onChange={(e) => setQuery(e.target.value)}
                placeholder="按章节筛选关键词…"
                className="w-40 bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
              />
              {query && (
                <button
                  onClick={() => setQuery("")}
                  className="text-[var(--text-muted)] hover:text-[var(--text-primary)]"
                >
                  <X size={12} />
                </button>
              )}
            </div>
          </div>
        </div>

        <div
          ref={scrollContainerRef}
          onScroll={handleScroll}
          onWheel={handleWheel}
          className="flex-1 overflow-y-auto px-3.5 py-4 sm:px-8 sm:py-6"
        >
          <div className="glass-reading mx-auto mb-10 max-w-3xl rounded-2xl border border-[var(--border-subtle)] px-4 py-5 sm:px-8 sm:py-7">
            {displayMarkdown ? (
              <MarkdownView content={displayMarkdown} />
            ) : (
              <div className="py-16 text-center text-[13.5px] text-[var(--text-muted)]">
                当前手册中没有包含「{query}」的章节
              </div>
            )}
          </div>
        </div>
      </div>
      )}
    </div>
  );
}
