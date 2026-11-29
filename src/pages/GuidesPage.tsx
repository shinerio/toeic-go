import { useEffect, useMemo, useState } from "react";
import { BookOpen, Search, X } from "lucide-react";
import { MarkdownView } from "../components/MarkdownView";
import { api } from "../lib/api";
import type { GuideEntry } from "../lib/types";

export function GuidesPage() {
  const [guides, setGuides] = useState<GuideEntry[]>([]);
  const [activeFile, setActiveFile] = useState<string>("");
  const [content, setContent] = useState<string>("");
  const [query, setQuery] = useState("");

  useEffect(() => {
    api.listGuides().then((list) => {
      setGuides(list);
      if (list.length > 0) setActiveFile(list[0].file);
    });
  }, []);

  useEffect(() => {
    if (!activeFile) return;
    api.readGuide(activeFile).then(setContent).catch(() => setContent("读取失败"));
  }, [activeFile]);

  const groups = Array.from(new Set(guides.map((g) => g.group || "专题总结")));
  const activeGuide = guides.find((g) => g.file === activeFile);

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

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left Document Index */}
      <aside
        style={{
          borderRight: "1px solid var(--border-subtle)",
        }}
        className="glass-chrome flex w-64 shrink-0 flex-col overflow-y-auto p-3.5"
      >
        <div className="mb-3 px-2">
          <div className="text-[14px] font-semibold">速查手册 ({guides.length})</div>
          <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
            真题规律 · 12 大语法精讲 · 核心笔记
          </div>
        </div>

        <div className="space-y-4">
          {groups.map((grp) => {
            const list = guides.filter((g) => (g.group || "专题总结") === grp);
            return (
              <div key={grp}>
                <div className="mb-1.5 flex items-center justify-between px-2 text-[11px] font-medium tracking-wider text-[var(--text-muted)]">
                  <span>{grp}</span>
                  <span className="font-mono-num">{list.length}</span>
                </div>
                <div className="space-y-0.5">
                  {list.map((g) => {
                    const active = g.file === activeFile;
                    return (
                      <button
                        key={g.file}
                        onClick={() => {
                          setActiveFile(g.file);
                          setQuery("");
                        }}
                        style={{
                          backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                          color: active ? "var(--text-primary)" : "var(--text-secondary)",
                        }}
                        className="flex w-full items-center gap-2 rounded-lg px-2.5 py-1.5 text-left text-[12.5px] font-medium transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
                      >
                        <BookOpen size={13} className="shrink-0 opacity-70" />
                        <span className="truncate">{g.title}</span>
                      </button>
                    );
                  })}
                </div>
              </div>
            );
          })}
        </div>
      </aside>

      {/* Right Rendered Markdown Reader */}
      <div className="flex min-w-0 flex-1 flex-col">
        <div className="glass-chrome flex h-12 shrink-0 items-center justify-between border-b border-[var(--border-subtle)] px-6">
          <div className="flex items-center gap-2 truncate">
            <span className="truncate text-[14px] font-semibold">
              {activeGuide?.title ?? "速查手册"}
            </span>
            {activeGuide?.group && (
              <span className="rounded bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] text-[var(--text-muted)]">
                {activeGuide.group}
              </span>
            )}
          </div>
          <div className="flex items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-1">
            <Search size={13} className="text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="按章节筛选关键词…"
              className="w-44 bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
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

        <div className="flex-1 overflow-y-auto px-8 py-6">
          <div className="glass-reading mx-auto max-w-3xl rounded-2xl border border-[var(--border-subtle)] px-8 py-7 mb-10">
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
    </div>
  );
}
