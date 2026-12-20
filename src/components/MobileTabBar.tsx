import { useState } from "react";
import {
  BarChart3,
  BookMarked,
  BookOpen,
  Clock,
  Languages,
  Layers,
  Menu,
  Moon,
  Settings,
  StickyNote,
  Sun,
  X,
} from "lucide-react";
import type { NavTab, ThemeMode } from "../lib/types";

interface MobileTabBarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  wrongCount: number;
  vocabCount: number;
  todayDone: number;
  dailyGoal: number;
  showListening: boolean;
}

const MORE_TABS: NavTab[] = ["notes", "guides", "stats", "settings"];

export function MobileTabBar({
  activeTab,
  onSelectTab,
  theme,
  onToggleTheme,
  wrongCount,
  vocabCount,
  todayDone,
  dailyGoal,
  showListening,
}: MobileTabBarProps) {
  const [moreOpen, setMoreOpen] = useState(false);

  const primaryTabs: {
    id: NavTab;
    label: string;
    icon: typeof Layers;
    badge?: number;
  }[] = [
    { id: "home", label: "刷题", icon: Layers },
    { id: "wrong_book", label: "错题", icon: BookMarked, badge: wrongCount },
    { id: "vocab_book", label: "单词", icon: Languages, badge: vocabCount },
    { id: "mock", label: "模考", icon: Clock },
  ];

  const secondaryItems: {
    id: NavTab;
    label: string;
    desc: string;
    icon: typeof StickyNote;
  }[] = [
    { id: "notes", label: "我的笔记", desc: "Markdown 笔记与 AI 收藏", icon: StickyNote },
    { id: "guides", label: "速查手册", desc: "24 篇高频考点与语法", icon: BookOpen },
    { id: "stats", label: "统计看板", desc: "正确率与薄弱项诊断", icon: BarChart3 },
    { id: "settings", label: "设置中心", desc: "AI 接口 · Gist 同步 · 素材", icon: Settings },
  ];

  const isMoreActive = MORE_TABS.includes(activeTab);
  const pct = Math.min(100, Math.round((todayDone / Math.max(1, dailyGoal)) * 100));

  return (
    <>
      {/* "More" Bottom Sheet */}
      {moreOpen && (
        <div
          onClick={() => setMoreOpen(false)}
          className="glass-backdrop fixed inset-0 z-40 flex items-end justify-center"
        >
          <div
            onClick={(e) => e.stopPropagation()}
            className="glass-panel safe-bottom animate-slide-up w-full rounded-t-2xl border-t border-[var(--border-strong)] px-4 pb-4 pt-3"
          >
            {/* Drag handle + header */}
            <div className="mb-3 flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="text-[14.5px] font-semibold text-[var(--text-primary)]">
                  更多功能
                </span>
                <span className="rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[10.5px] font-medium text-[var(--text-secondary)]">
                  {showListening ? "听读完整版" : "仅阅读模式"}
                </span>
              </div>
              <button
                type="button"
                onClick={() => setMoreOpen(false)}
                className="flex h-8 w-8 items-center justify-center rounded-lg text-[var(--text-secondary)] hover:bg-[var(--bg-elevated)]"
              >
                <X size={16} />
              </button>
            </div>

            {/* Daily goal bar */}
            <div className="surface-card mb-3.5 rounded-xl px-3.5 py-2.5">
              <div className="flex items-center justify-between text-[12px]">
                <span className="text-[var(--text-secondary)]">
                  {pct >= 100 ? "今日目标已达成" : "今日刷题进度"}
                </span>
                <span
                  style={{ color: pct >= 100 ? "var(--correct-fg)" : "var(--text-primary)" }}
                  className="font-mono-num font-semibold"
                >
                  {todayDone}
                  <span className="text-[var(--text-muted)]"> / {dailyGoal}</span>
                </span>
              </div>
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
                <div
                  style={{
                    width: `${pct}%`,
                    backgroundColor: pct >= 100 ? "var(--correct-fg)" : "var(--accent-bg)",
                  }}
                  className="h-full rounded-full transition-[width] duration-300"
                />
              </div>
            </div>

            {/* 2x2 grid for secondary modules */}
            <div className="grid grid-cols-2 gap-2.5">
              {secondaryItems.map((item) => {
                const Icon = item.icon;
                const active = activeTab === item.id;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectTab(item.id);
                      setMoreOpen(false);
                    }}
                    style={{
                      backgroundColor: active ? "var(--bg-elevated)" : "var(--bg-surface)",
                      borderColor: active ? "var(--border-strong)" : "var(--border-subtle)",
                    }}
                    className="btn-press flex items-start gap-2.5 rounded-xl border p-3 text-left"
                  >
                    <Icon
                      size={18}
                      strokeWidth={1.7}
                      className="mt-0.5 shrink-0 text-[var(--text-primary)]"
                    />
                    <div className="min-w-0">
                      <div className="text-[13.5px] font-semibold text-[var(--text-primary)]">
                        {item.label}
                      </div>
                      <div className="mt-0.5 line-clamp-1 text-[11px] text-[var(--text-muted)]">
                        {item.desc}
                      </div>
                    </div>
                  </button>
                );
              })}
            </div>

            {/* Theme toggle row */}
            <button
              type="button"
              onClick={onToggleTheme}
              className="btn-press mt-3 flex w-full items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3.5 py-2.5 text-[13px] font-medium text-[var(--text-primary)]"
            >
              <span className="flex items-center gap-2">
                {theme === "dark" ? <Sun size={16} /> : <Moon size={16} />}
                <span>切换外观主题</span>
              </span>
              <span className="text-[12px] text-[var(--text-muted)]">
                当前：{theme === "dark" ? "暗炭磨砂" : "浅色磨砂"}
              </span>
            </button>
          </div>
        </div>
      )}

      {/* Fixed Bottom Tab Bar */}
      <nav
        style={{ borderTop: "1px solid var(--border-subtle)" }}
        className="glass-chrome safe-bottom safe-x z-30 shrink-0"
      >
        <div className="grid h-[54px] grid-cols-5 items-center px-1">
          {primaryTabs.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => {
                  setMoreOpen(false);
                  onSelectTab(item.id);
                }}
                style={{
                  color: active ? "var(--text-primary)" : "var(--text-muted)",
                }}
                className="btn-press relative flex h-full flex-col items-center justify-center gap-0.5"
              >
                <div className="relative">
                  <Icon size={20} strokeWidth={active ? 2.1 : 1.65} />
                  {item.badge !== undefined && item.badge > 0 && (
                    <span
                      style={{
                        backgroundColor: "var(--guess-bg)",
                        color: "var(--guess-fg)",
                        border: "1px solid var(--guess-border)",
                      }}
                      className="font-mono-num absolute -right-3 -top-1.5 min-w-[16px] rounded-full px-1 text-center text-[9.5px] font-semibold leading-[14px]"
                    >
                      {item.badge > 99 ? "99+" : item.badge}
                    </span>
                  )}
                </div>
                <span className="text-[10.5px] font-medium leading-none">{item.label}</span>
              </button>
            );
          })}

          <button
            type="button"
            onClick={() => setMoreOpen((v) => !v)}
            style={{
              color: isMoreActive || moreOpen ? "var(--text-primary)" : "var(--text-muted)",
            }}
            className="btn-press flex h-full flex-col items-center justify-center gap-0.5"
          >
            <Menu size={20} strokeWidth={isMoreActive || moreOpen ? 2.1 : 1.65} />
            <span className="text-[10.5px] font-medium leading-none">更多</span>
          </button>
        </div>
      </nav>
    </>
  );
}
