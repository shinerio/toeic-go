import {
  BarChart3,
  BookMarked,
  BookOpen,
  Clock,
  Languages,
  Layers,
  LogOut,
  Moon,
  PanelLeftClose,
  PanelLeftOpen,
  Settings,
  StickyNote,
  Sun,
} from "lucide-react";
import type { NavTab, ThemeMode } from "../lib/types";
import { api } from "../lib/api";

interface SidebarProps {
  activeTab: NavTab;
  onSelectTab: (tab: NavTab) => void;
  collapsed: boolean;
  onToggleCollapse: () => void;
  theme: ThemeMode;
  onToggleTheme: () => void;
  wrongCount: number;
  vocabCount: number;
  todayDone: number;
  dailyGoal: number;
  showListening: boolean;
}

export function Sidebar({
  activeTab,
  onSelectTab,
  collapsed,
  onToggleCollapse,
  theme,
  onToggleTheme,
  wrongCount,
  vocabCount,
  todayDone,
  dailyGoal,
  showListening,
}: SidebarProps) {
  const navItems: {
    id: NavTab;
    label: string;
    icon: typeof Layers;
    badge?: number;
    beta?: boolean;
  }[] = [
    { id: "home", label: "开始刷题", icon: Layers },
    { id: "wrong_book", label: "错题库", icon: BookMarked, badge: wrongCount },
    { id: "vocab_book", label: "单词库", icon: Languages, badge: vocabCount },
    { id: "notes", label: "我的笔记", icon: StickyNote },
    { id: "mock", label: "全真模考", icon: Clock },
    { id: "stats", label: "统计看板", icon: BarChart3 },
    { id: "guides", label: "速查手册", icon: BookOpen },
  ];

  const pct = Math.min(100, Math.round((todayDone / Math.max(1, dailyGoal)) * 100));

  return (
    <aside
      style={{
        width: collapsed ? 60 : 220,
        backgroundColor: "var(--bg-sidebar)",
        borderRight: "1px solid var(--border-subtle)",
      }}
      className="flex h-full shrink-0 flex-col justify-between transition-[width] duration-150"
    >
      <div>
        {/* Brand header */}
        <div className="flex h-14 items-center justify-between px-3.5">
          {!collapsed && (
            <div className="flex items-center gap-2.5">
              <div
                style={{
                  backgroundColor: "var(--accent-bg)",
                  color: "var(--accent-fg)",
                }}
                className="flex h-7 w-7 items-center justify-center rounded-lg text-sm font-bold tracking-tight"
              >
                T
              </div>
              <div className="leading-tight">
                <div className="text-[14px] font-semibold tracking-tight">TOEIC Go</div>
                <div style={{ color: "var(--text-muted)" }} className="text-[11px]">
                  {showListening ? "Listening + Reading" : "Reading Only"}
                </div>
              </div>
            </div>
          )}
          <button
            onClick={onToggleCollapse}
            title={collapsed ? "展开导航" : "收起导航"}
            style={{ color: "var(--text-secondary)" }}
            className="flex h-8 w-8 items-center justify-center rounded-lg transition-colors hover:bg-[var(--bg-elevated)]"
          >
            {collapsed ? <PanelLeftOpen size={16} strokeWidth={1.6} /> : <PanelLeftClose size={16} strokeWidth={1.6} />}
          </button>
        </div>

        {/* Daily goal mini bar */}
        {!collapsed && (
          <div className="mx-3 mb-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-3 py-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-secondary)" }}>今日刷题</span>
              <span className="font-mono-num font-medium">
                {todayDone}
                <span style={{ color: "var(--text-muted)" }}> / {dailyGoal}</span>
              </span>
            </div>
            <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[var(--bg-subtle)]">
              <div
                style={{
                  width: `${pct}%`,
                  backgroundColor: pct >= 100 ? "var(--correct-fg)" : "var(--accent-bg)",
                }}
                className="h-full rounded-full transition-all duration-300"
              />
            </div>
          </div>
        )}

        {/* Nav list */}
        <nav className="flex flex-col gap-1 px-2">
          {navItems.map((item) => {
            const Icon = item.icon;
            const active = activeTab === item.id;
            return (
              <button
                key={item.id}
                onClick={() => onSelectTab(item.id)}
                title={collapsed ? item.label : undefined}
                style={{
                  backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                }}
                className="group flex h-9 items-center justify-between rounded-lg px-2.5 text-[13.5px] font-medium transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                <span className="flex items-center gap-2.5 truncate">
                  <Icon size={16} strokeWidth={1.6} className="shrink-0" />
                  {!collapsed && <span className="truncate">{item.label}</span>}
                </span>
                {!collapsed && item.badge !== undefined && item.badge > 0 && (
                  <span
                    style={{
                      backgroundColor: "var(--guess-bg)",
                      color: "var(--guess-fg)",
                      border: "1px solid var(--guess-border)",
                    }}
                    className="font-mono-num rounded-md px-1.5 py-0.5 text-[11px] leading-none"
                  >
                    {item.badge}
                  </span>
                )}
                {!collapsed && item.beta && (
                  <span
                    style={{ color: "var(--text-muted)" }}
                    className="rounded border border-[var(--border-subtle)] px-1 py-0.5 text-[10px] leading-none"
                  >
                    Beta
                  </span>
                )}
              </button>
            );
          })}
        </nav>
      </div>

      {/* Bottom controls */}
      <div className="flex flex-col gap-1 border-t border-[var(--border-subtle)] p-2">
        <button
          onClick={onToggleTheme}
          title="切换深色 / 浅色纸墨主题"
          style={{ color: "var(--text-secondary)" }}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          {theme === "dark" ? <Sun size={16} strokeWidth={1.6} /> : <Moon size={16} strokeWidth={1.6} />}
          {!collapsed && <span>{theme === "dark" ? "浅色纸墨" : "温润暗炭"}</span>}
        </button>
        <button
          onClick={() => onSelectTab("settings")}
          title="设置"
          style={{
            backgroundColor: activeTab === "settings" ? "var(--bg-elevated)" : "transparent",
            color: activeTab === "settings" ? "var(--text-primary)" : "var(--text-secondary)",
          }}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <Settings size={16} strokeWidth={1.6} />
          {!collapsed && <span>设置</span>}
        </button>
        <button
          onClick={() => void api.quitApp()}
          title="彻底退出程序（同时关闭托盘）"
          style={{ color: "var(--text-muted)" }}
          className="flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] transition-colors hover:bg-[var(--wrong-bg)] hover:text-[var(--wrong-fg)]"
        >
          <LogOut size={15} strokeWidth={1.6} />
          {!collapsed && <span>退出程序</span>}
        </button>
      </div>
    </aside>
  );
}
