import { useEffect, useMemo, useRef, useState } from "react";
import { MOD_KEY_LABEL } from "../lib/platform";
import {
  BarChart3,
  Bell,
  BookMarked,
  BookOpen,
  Clock,
  CloudUpload,
  Headphones,
  Languages,
  Layers,
  LogOut,
  Moon,
  Play,
  RotateCcw,
  Search,
  Settings,
  StickyNote,
  Sun,
  Volume2,
  Zap,
} from "lucide-react";
import type { AppOverview, NavTab, TestProgress, ThemeMode } from "../lib/types";

export interface CommandItem {
  id: string;
  group: string;
  label: string;
  hint?: string;
  keywords: string;
  icon: typeof Layers;
  run: () => void | Promise<void>;
}

interface CommandPaletteProps {
  open: boolean;
  onClose: () => void;
  overview: AppOverview | null;
  tests: TestProgress[];
  theme: ThemeMode;
  showListening: boolean;
  flashcardAutoPronounce: boolean;
  wordSelectAutoPronounce: boolean;
  onSelectTab: (tab: NavTab) => void;
  onOpenSession: (sid: string) => void;
  onStartSet: (
    testNo: number,
    part: number | null,
    onlyUnattempted: boolean,
    section?: "listening" | "reading" | "all" | null
  ) => Promise<void>;
  onStartDrill: (part: number, category: string | null, count: number) => Promise<void>;
  onStartWrongReview: () => Promise<void>;
  onToggleTheme: () => void;
  onToggleFlashcardAutoPronounce: () => void;
  onToggleWordSelectAutoPronounce: () => void;
  onQuickGistBackup: () => Promise<void>;
  onTestReminderPopup: () => Promise<void>;
  onQuitApp: () => void;
}

export function CommandPalette({
  open,
  onClose,
  overview,
  tests,
  theme,
  showListening,
  flashcardAutoPronounce,
  wordSelectAutoPronounce,
  onSelectTab,
  onOpenSession,
  onStartSet,
  onStartDrill,
  onStartWrongReview,
  onToggleTheme,
  onToggleFlashcardAutoPronounce,
  onToggleWordSelectAutoPronounce,
  onQuickGistBackup,
  onTestReminderPopup,
  onQuitApp,
}: CommandPaletteProps) {
  const [query, setQuery] = useState("");
  const [selectedIdx, setSelectedIdx] = useState(0);
  const inputRef = useRef<HTMLInputElement | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    if (open) {
      setQuery("");
      setSelectedIdx(0);
      window.setTimeout(() => inputRef.current?.focus(), 20);
    }
  }, [open]);

  const commands = useMemo<CommandItem[]>(() => {
    const list: CommandItem[] = [];

    // 1. Quick Resume & Drills
    if (overview?.active_session_id) {
      list.push({
        id: "resume",
        group: "快速开始",
        label: `继续上次进度：${overview.active_session_title ?? "刷题会话"}`,
        hint: "继续",
        keywords: "resume jixu 继续 上次 进度",
        icon: RotateCcw,
        run: () => onOpenSession(overview.active_session_id!),
      });
    }
    if ((overview?.wrong_unmastered ?? 0) > 0) {
      list.push({
        id: "wrong-review",
        group: "快速开始",
        label: `立刻复盘待巩固错题（未掌握 ${overview?.wrong_unmastered} 题）`,
        hint: "错题",
        keywords: "wrong cuoti fupan 错题 复盘",
        icon: BookMarked,
        run: onStartWrongReview,
      });
    }
    list.push({
      id: "drill-p5",
      group: "快速开始",
      label: "碎片速刷 · 10 道 Part 5 词法单句",
      hint: "Part 5",
      keywords: "p5 part5 词法 单句 语法 速刷 drill",
      icon: Zap,
      run: () => onStartDrill(5, null, 10),
    });
    if (showListening) {
      list.push({
        id: "drill-p2",
        group: "快速开始",
        label: "听力速刷 · 10 道 Part 2 问句应答",
        hint: "Part 2",
        keywords: "p2 part2 听力 问句 应答 listening",
        icon: Headphones,
        run: () => onStartDrill(2, null, 10),
      });
      list.push({
        id: "drill-p3",
        group: "快速开始",
        label: "听力精练 · 3 组 Part 3 简短对话（9 题）",
        hint: "Part 3",
        keywords: "p3 part3 听力 对话 listening",
        icon: Headphones,
        run: () => onStartDrill(3, null, 9),
      });
    }

    // 2. Navigation
    const navs: { tab: NavTab; label: string; kw: string; icon: typeof Layers }[] = [
      { tab: "home", label: "前往：开始刷题工作台", kw: "home 首页 刷题 工作台", icon: Layers },
      { tab: "wrong_book", label: "前往：错题库", kw: "wrong 错题库 cuoti", icon: BookMarked },
      { tab: "vocab_book", label: "前往：单词库与闪卡复习", kw: "vocab 单词库 闪卡 生词 核心词", icon: Languages },
      { tab: "notes", label: "前往：我的笔记", kw: "notes 笔记 markdown", icon: StickyNote },
      { tab: "mock", label: "前往：全真与迷你模考", kw: "mock 模考 考试 联考", icon: Clock },
      { tab: "stats", label: "前往：统计看板与弱项诊断", kw: "stats 统计 看板 数据", icon: BarChart3 },
      { tab: "guides", label: "前往：速查手册", kw: "guides 手册 语法 攻略", icon: BookOpen },
      { tab: "settings", label: "前往：设置、提醒、AI 与云备份", kw: "settings 设置 提醒 ai gist 备份", icon: Settings },
    ];
    for (const n of navs) {
      list.push({
        id: `nav-${n.tab}`,
        group: "页面导航",
        label: n.label,
        keywords: n.kw,
        icon: n.icon,
        run: () => onSelectTab(n.tab),
      });
    }

    // 3. System Actions
    list.push(
      {
        id: "act-theme",
        group: "快捷操作",
        label: theme === "dark" ? "切换界面主题：浅色磨砂" : "切换界面主题：暗炭磨砂",
        hint: "外观",
        keywords: "theme dark light 主题 浅色 深色 暗黑",
        icon: theme === "dark" ? Sun : Moon,
        run: onToggleTheme,
      },
      {
        id: "act-fc-voice",
        group: "快捷操作",
        label: flashcardAutoPronounce ? "关闭单词闪卡自动播音" : "开启单词闪卡自动播音",
        hint: flashcardAutoPronounce ? "当前开启" : "当前关闭",
        keywords: "flashcard voice 闪卡 播音 静音 朗读",
        icon: Volume2,
        run: onToggleFlashcardAutoPronounce,
      },
      {
        id: "act-sel-voice",
        group: "快捷操作",
        label: wordSelectAutoPronounce ? "关闭划词选卡自动播音" : "开启划词选卡自动播音",
        hint: wordSelectAutoPronounce ? "当前开启" : "当前关闭",
        keywords: "selection word voice 划词 选卡 播音 静音",
        icon: Volume2,
        run: onToggleWordSelectAutoPronounce,
      },
      {
        id: "act-gist-backup",
        group: "快捷操作",
        label: "立即备份学习记录到 GitHub Gist",
        hint: "Git Gist",
        keywords: "git gist backup cloud 备份 同步 云端",
        icon: CloudUpload,
        run: onQuickGistBackup,
      },
      {
        id: "act-test-popup",
        group: "快捷操作",
        label: "立即预览右下角定时提醒弹窗",
        hint: "提醒",
        keywords: "reminder popup test 提醒 弹窗 测试",
        icon: Bell,
        run: onTestReminderPopup,
      },
      {
        id: "act-quit",
        group: "快捷操作",
        label: "彻底退出 TOEIC Go（停止后台托盘）",
        keywords: "quit exit 退出 关闭",
        icon: LogOut,
        run: onQuitApp,
      }
    );

    // 4. Direct Test Set Launchers
    const visibleTests = showListening ? tests : tests.filter((t) => t.reading_total > 0);
    for (const t of visibleTests) {
      const noStr = String(t.test_no).padStart(2, "0");
      if (showListening && t.listening_total > 0) {
        list.push({
          id: `test-l-${t.test_no}`,
          group: "直达套卷",
          label: `开始 Test ${noStr} · 听力全套 (${t.listening_done}/${t.listening_total})`,
          hint: "听力",
          keywords: `test ${t.test_no} t${noStr} t${t.test_no} listening 听力 套卷`,
          icon: Headphones,
          run: () => onStartSet(t.test_no, null, true, "listening"),
        });
      }
      if (t.reading_total > 0) {
        list.push({
          id: `test-r-${t.test_no}`,
          group: "直达套卷",
          label: `开始 Test ${noStr} · 阅读全套 (${t.reading_done}/${t.reading_total})`,
          hint: "阅读",
          keywords: `test ${t.test_no} t${noStr} t${t.test_no} reading 阅读 套卷`,
          icon: Play,
          run: () => onStartSet(t.test_no, null, true, showListening && t.listening_total > 0 ? "reading" : null),
        });
      }
    }

    return list;
  }, [
    overview,
    tests,
    theme,
    showListening,
    flashcardAutoPronounce,
    wordSelectAutoPronounce,
    onSelectTab,
    onOpenSession,
    onStartSet,
    onStartDrill,
    onStartWrongReview,
    onToggleTheme,
    onToggleFlashcardAutoPronounce,
    onToggleWordSelectAutoPronounce,
    onQuickGistBackup,
    onTestReminderPopup,
    onQuitApp,
  ]);

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    if (!q) {
      // Without query, show high-signal groups first and first 6 test items
      const main = commands.filter((c) => c.group !== "直达套卷");
      const sets = commands.filter((c) => c.group === "直达套卷").slice(0, 6);
      return [...main, ...sets];
    }
    const tokens = q.split(/\s+/).filter(Boolean);
    return commands
      .filter((c) => {
        const hay = `${c.label} ${c.group} ${c.hint ?? ""} ${c.keywords}`.toLowerCase();
        return tokens.every((tk) => hay.includes(tk));
      })
      .slice(0, 24);
  }, [commands, query]);

  useEffect(() => {
    setSelectedIdx(0);
  }, [query]);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === "Escape") {
        e.preventDefault();
        onClose();
      } else if (e.key === "ArrowDown") {
        e.preventDefault();
        setSelectedIdx((i) => Math.min(Math.max(0, filtered.length - 1), i + 1));
      } else if (e.key === "ArrowUp") {
        e.preventDefault();
        setSelectedIdx((i) => Math.max(0, i - 1));
      } else if (e.key === "Enter" && filtered[selectedIdx]) {
        e.preventDefault();
        const cmd = filtered[selectedIdx];
        onClose();
        void cmd.run();
      }
    };
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, [open, filtered, selectedIdx, onClose]);

  useEffect(() => {
    const el = listRef.current?.querySelector(`[data-cmd-idx="${selectedIdx}"]`);
    if (el) el.scrollIntoView({ block: "nearest" });
  }, [selectedIdx]);

  if (!open) return null;

  return (
    <div
      onMouseDown={(e) => {
        if (e.target === e.currentTarget) onClose();
      }}
      className="glass-backdrop fixed inset-0 z-[85] flex items-start justify-center pt-[12vh]"
    >
      <div className="glass-panel animate-scale-in w-full max-w-xl overflow-hidden rounded-2xl border border-[var(--border-strong)]">
        {/* Search Input */}
        <div className="flex items-center gap-2.5 border-b border-[var(--border-subtle)] px-4 py-3">
          <Search size={16} className="shrink-0 text-[var(--text-muted)]" />
          <input
            ref={inputRef}
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="输入命令、套卷号（如 T03）、页面或操作…"
            className="w-full bg-transparent text-[14px] text-[var(--text-primary)] placeholder-[var(--text-muted)] outline-none"
          />
          <span className="kbd-cap shrink-0">Esc</span>
        </div>

        {/* Results */}
        <div ref={listRef} className="max-h-[400px] overflow-y-auto p-2">
          {filtered.length === 0 ? (
            <div className="py-10 text-center text-[13px] text-[var(--text-muted)]">
              没有匹配的命令或套卷
            </div>
          ) : (
            filtered.map((item, idx) => {
              const Icon = item.icon;
              const active = idx === selectedIdx;
              const showGroup = idx === 0 || filtered[idx - 1].group !== item.group;
              return (
                <div key={item.id}>
                  {showGroup && (
                    <div className="px-2.5 pb-1 pt-2 text-[11px] font-medium text-[var(--text-muted)]">
                      {item.group}
                    </div>
                  )}
                  <button
                    type="button"
                    data-cmd-idx={idx}
                    onMouseEnter={() => setSelectedIdx(idx)}
                    onClick={() => {
                      onClose();
                      void item.run();
                    }}
                    style={{
                      backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                      color: active ? "var(--text-primary)" : "var(--text-secondary)",
                    }}
                    className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-[13px] transition-colors"
                  >
                    <span className="flex min-w-0 items-center gap-2.5">
                      <Icon
                        size={15}
                        strokeWidth={1.65}
                        className={active ? "shrink-0 text-[var(--text-primary)]" : "shrink-0 text-[var(--text-muted)]"}
                      />
                      <span className="truncate font-medium">{item.label}</span>
                    </span>
                    {item.hint && (
                      <span className="font-mono-num ml-2 shrink-0 rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[10.5px] text-[var(--text-muted)]">
                        {item.hint}
                      </span>
                    )}
                  </button>
                </div>
              );
            })
          )}
        </div>

        {/* Footer hints */}
        <div className="flex items-center justify-between border-t border-[var(--border-subtle)] px-4 py-2 text-[11px] text-[var(--text-muted)]">
          <div className="flex items-center gap-3">
            <span>
              <span className="kbd-cap mr-1">↑↓</span>选择
            </span>
            <span>
              <span className="kbd-cap mr-1">Enter</span>执行
            </span>
          </div>
          <span>随时按 {MOD_KEY_LABEL} + K 唤出命令面板</span>
        </div>
      </div>
    </div>
  );
}
