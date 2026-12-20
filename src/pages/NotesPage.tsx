import { useCallback, useEffect, useState } from "react";
import {
  ArrowLeft,
  Columns2,
  Edit3,
  Eye,
  Pin,
  Plus,
  Save,
  Search,
  StickyNote,
  Trash2,
} from "lucide-react";
import { MarkdownView } from "../components/MarkdownView";
import { api } from "../lib/api";
import { MOD_KEY_LABEL, useIsMobileLayout } from "../lib/platform";
import type { UserNoteDto } from "../lib/types";

const NOTE_CATEGORIES = ["全部", "AI 精讲", "刷题笔记", "语法总结", "词汇搭配", "模考复盘"];
const EDIT_CATEGORIES = ["刷题笔记", "AI 精讲", "语法总结", "词汇搭配", "模考复盘"];

export function NotesPage() {
  const isMobile = useIsMobileLayout();
  const [notes, setNotes] = useState<UserNoteDto[]>([]);
  const [catFilter, setCatFilter] = useState("全部");
  const [query, setQuery] = useState("");
  const [selectedId, setSelectedId] = useState<number | null>(null);
  const [mobileShowDetail, setMobileShowDetail] = useState(false);

  const [title, setTitle] = useState("");
  const [category, setCategory] = useState("刷题笔记");
  const [content, setContent] = useState("");
  const [dirty, setDirty] = useState(false);
  const [viewMode, setViewMode] = useState<"read" | "edit" | "split">("read");
  const [saveToast, setSaveToast] = useState<string | null>(null);

  const load = useCallback(async () => {
    const list = await api.listNotes(catFilter === "全部" ? null : catFilter, query, null);
    setNotes(list);
    return list;
  }, [catFilter, query]);

  useEffect(() => {
    void load().then((list) => {
      if (selectedId === null && list.length > 0) {
        selectNote(list[0], "read");
      } else if (selectedId !== null && !list.some((n) => n.id === selectedId)) {
        if (list.length > 0) selectNote(list[0], "read");
        else setSelectedId(null);
      }
    });
  }, [load]);

  const selectNote = (note: UserNoteDto, nextMode?: "read" | "edit" | "split", openDetail = false) => {
    setSelectedId(note.id);
    setTitle(note.title);
    setCategory(note.category);
    setContent(note.content_md);
    setDirty(false);
    if (nextMode) setViewMode(nextMode);
    if (openDetail) setMobileShowDetail(true);
  };

  const activeNote = notes.find((n) => n.id === selectedId) ?? null;

  const handleCreate = async () => {
    const created = await api.createNote(
      "新建备考笔记",
      catFilter === "全部" ? "刷题笔记" : catFilter,
      "## 核心要点\n\n- ",
      null
    );
    await load();
    selectNote(created, "edit", true);
  };

  const handleSave = useCallback(async () => {
    if (!selectedId) return;
    const updated = await api.updateNote(selectedId, title, category, content);
    setDirty(false);
    setNotes((prev) => prev.map((n) => (n.id === updated.id ? updated : n)));
    setSaveToast("已保存");
    window.setTimeout(() => setSaveToast(null), 1500);
  }, [selectedId, title, category, content]);

  const handleTogglePin = async () => {
    if (!activeNote) return;
    await api.toggleNotePin(activeNote.id, !activeNote.pinned);
    await load();
  };

  const handleDelete = async () => {
    if (!activeNote) return;
    const delId = activeNote.id;
    await api.deleteNote(delId);
    const nextList = await load();
    if (nextList.length > 0) selectNote(nextList[0], "read");
    else setSelectedId(null);
  };

  // Ctrl+S shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && e.key.toLowerCase() === "s") {
        e.preventDefault();
        void handleSave();
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, [handleSave]);

  const showListPane = !isMobile || !mobileShowDetail;
  const showDetailPane = !isMobile || mobileShowDetail;

  return (
    <div className="flex h-full overflow-hidden">
      {/* Left Note List */}
      {showListPane && (
      <aside
        style={{
          borderRight: isMobile ? undefined : "1px solid var(--border-subtle)",
        }}
        className={`glass-chrome flex shrink-0 flex-col overflow-hidden ${
          isMobile ? "w-full" : "w-72"
        }`}
      >
        <div className="space-y-2.5 border-b border-[var(--border-subtle)] p-3.5">
          <div className="flex items-center justify-between">
            <span className="text-[14.5px] font-semibold">我的笔记 ({notes.length})</span>
            <button
              onClick={() => void handleCreate()}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1 rounded-lg px-2.5 py-1 text-[12px] font-semibold transition-opacity hover:opacity-90"
            >
              <Plus size={13} />
              <span>新建</span>
            </button>
          </div>

          <div className="flex items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
            <Search size={13} className="text-[var(--text-muted)]" />
            <input
              value={query}
              onChange={(e) => setQuery(e.target.value)}
              placeholder="搜索标题、内容或题号…"
              className="w-full bg-transparent text-[12.5px] text-[var(--text-primary)] outline-none placeholder:text-[var(--text-muted)]"
            />
          </div>

          <div className="flex flex-wrap gap-1">
            {NOTE_CATEGORIES.map((c) => {
              const active = catFilter === c;
              return (
                <button
                  key={c}
                  onClick={() => setCatFilter(c)}
                  style={{
                    backgroundColor: active ? "var(--accent-bg)" : "var(--bg-subtle)",
                    color: active ? "var(--accent-fg)" : "var(--text-secondary)",
                  }}
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                >
                  {c}
                </button>
              );
            })}
          </div>
        </div>

        <div className="flex-1 space-y-1 overflow-y-auto p-2.5">
          {notes.length === 0 ? (
            <div className="px-3 py-10 text-center text-[12.5px] text-[var(--text-muted)]">
              还没有笔记
              <div className="mt-1 text-[11.5px]">
                可点右上角新建，或在刷题/AI 讲解时一键保存
              </div>
            </div>
          ) : (
            notes.map((n) => {
              const active = n.id === selectedId;
              return (
                <button
                  key={n.id}
                  onClick={() => selectNote(n, undefined, true)}
                  style={{
                    backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                    borderColor: active ? "var(--border-strong)" : "transparent",
                  }}
                  className="w-full rounded-xl border px-3 py-2.5 text-left transition-colors hover:bg-[var(--bg-elevated)]"
                >
                  <div className="flex items-center justify-between gap-1.5">
                    <span className="truncate text-[13px] font-medium text-[var(--text-primary)]">
                      {n.title}
                    </span>
                    {n.pinned && <Pin size={12} className="shrink-0 text-[var(--guess-fg)]" />}
                  </div>
                  <div className="mt-1 flex items-center gap-1.5 text-[11px] text-[var(--text-muted)]">
                    <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[var(--text-secondary)]">
                      {n.category}
                    </span>
                    {n.question_id && (
                      <span className="font-mono-num rounded bg-[var(--bg-subtle)] px-1.5 py-0.5">
                        {n.question_id}
                      </span>
                    )}
                    <span className="font-mono-num ml-auto">{n.updated_at.slice(5, 16).replace("T", " ")}</span>
                  </div>
                </button>
              );
            })
          )}
        </div>
      </aside>
      )}

      {/* Right Editor / Reader Workspace */}
      {showDetailPane && (!activeNote ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 p-8 text-center">
          <div className="flex h-12 w-12 items-center justify-center rounded-2xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] text-[var(--text-muted)]">
            <StickyNote size={22} strokeWidth={1.5} />
          </div>
          <div className="text-[15px] font-medium">记录你的托业备考笔记</div>
          <p className="max-w-sm text-[13px] text-[var(--text-secondary)]">
            支持 Markdown 与表格排版；刷题解析和 AI 逐题讲解的内容也可以一键收藏到这里集中复习。
          </p>
          <button
            onClick={() => void handleCreate()}
            style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
            className="mt-2 flex items-center gap-1.5 rounded-lg px-4 py-2 text-[13px] font-semibold"
          >
            <Plus size={14} />
            <span>新建第一篇笔记</span>
          </button>
        </div>
      ) : (
        <div className="flex min-w-0 flex-1 flex-col">
          {/* Top toolbar */}
          <div className="glass-chrome flex shrink-0 flex-wrap items-center justify-between gap-2 border-b border-[var(--border-subtle)] px-3 py-2 sm:h-13 sm:flex-nowrap sm:gap-3 sm:px-6 sm:py-0">
            <div className="flex min-w-0 flex-1 items-center gap-2 sm:gap-2.5">
              {isMobile && (
                <button
                  type="button"
                  onClick={() => setMobileShowDetail(false)}
                  className="btn-press flex h-8 w-8 shrink-0 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-secondary)]"
                >
                  <ArrowLeft size={15} />
                </button>
              )}
              <input
                value={title}
                onChange={(e) => {
                  setTitle(e.target.value);
                  setDirty(true);
                }}
                placeholder="笔记标题"
                className="min-w-0 flex-1 bg-transparent text-[15px] font-semibold text-[var(--text-primary)] outline-none sm:text-[15.5px]"
              />
              <select
                value={category}
                onChange={(e) => {
                  setCategory(e.target.value);
                  setDirty(true);
                }}
                className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1 text-[12px] text-[var(--text-secondary)] outline-none"
              >
                {EDIT_CATEGORIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              {!isMobile && activeNote.question_id && (
                <span className="font-mono-num rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11.5px] text-[var(--text-secondary)]">
                  关联 {activeNote.question_id}
                </span>
              )}
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {/* View mode toggle */}
              <div className="flex items-center gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                {(
                  isMobile
                    ? [
                        { id: "read", label: "阅读", icon: Eye },
                        { id: "edit", label: "编辑", icon: Edit3 },
                      ]
                    : [
                        { id: "read", label: "阅读", icon: Eye },
                        { id: "edit", label: "编辑", icon: Edit3 },
                        { id: "split", label: "分屏", icon: Columns2 },
                      ]
                ).map((m) => {
                  const Icon = m.icon;
                  const active = viewMode === m.id;
                  return (
                    <button
                      key={m.id}
                      onClick={() => setViewMode(m.id as "read" | "edit" | "split")}
                      style={{
                        backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                        color: active ? "var(--text-primary)" : "var(--text-secondary)",
                      }}
                      className="flex items-center gap-1 rounded-md px-2 py-1 text-[11.5px] font-medium"
                    >
                      <Icon size={12} />
                      <span>{m.label}</span>
                    </button>
                  );
                })}
              </div>

              <button
                onClick={() => void handleTogglePin()}
                title={activeNote.pinned ? "取消置顶" : "置顶笔记"}
                style={{
                  color: activeNote.pinned ? "var(--guess-fg)" : "var(--text-secondary)",
                }}
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] hover:bg-[var(--bg-elevated)]"
              >
                <Pin size={14} />
              </button>

              <button
                onClick={() => void handleSave()}
                style={{
                  backgroundColor: dirty ? "var(--accent-bg)" : "var(--bg-surface)",
                  color: dirty ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12px] font-semibold"
                title={`快捷键 ${MOD_KEY_LABEL}+S`}
              >
                <Save size={13} />
                <span>{saveToast ?? (dirty ? "保存" : "已保存")}</span>
              </button>

              <button
                onClick={() => void handleDelete()}
                title="删除笔记"
                className="flex h-8 w-8 items-center justify-center rounded-lg border border-[var(--border-subtle)] text-[var(--text-muted)] hover:border-[var(--wrong-border)] hover:text-[var(--wrong-fg)]"
              >
                <Trash2 size={14} />
              </button>
            </div>
          </div>

          {/* Content area */}
          <div className="flex min-h-0 flex-1 overflow-hidden">
            {(viewMode === "edit" || viewMode === "split") && (
              <textarea
                value={content}
                onChange={(e) => {
                  setContent(e.target.value);
                  setDirty(true);
                }}
                placeholder={`支持 Markdown 语法（标题、加粗、列表、表格、> [!IMPORTANT] 重点卡片）… 按 ${MOD_KEY_LABEL}+S 保存`}
                className={`glass-reading h-full resize-none p-6 font-mono text-[13.5px] leading-[1.8] text-[var(--text-primary)] outline-none ${
                  viewMode === "split"
                    ? "w-1/2 border-r border-[var(--border-subtle)]"
                    : "w-full"
                }`}
              />
            )}

            {(viewMode === "read" || viewMode === "split") && (
              <div
                className={`h-full overflow-y-auto px-3.5 py-4 sm:px-7 sm:py-6 ${
                  viewMode === "split" && !isMobile ? "w-1/2" : "w-full"
                }`}
              >
                <div className="glass-reading mx-auto mb-10 max-w-3xl rounded-2xl border border-[var(--border-subtle)] px-4 py-5 sm:px-8 sm:py-7">
                  {content.trim() ? (
                    <MarkdownView content={content} />
                  ) : (
                    <div className="py-12 text-center text-[13px] text-[var(--text-muted)]">
                      内容为空，点击右上角「编辑」开始记录
                    </div>
                  )}
                </div>
              </div>
            )}
          </div>
        </div>
      ))}
    </div>
  );
}
