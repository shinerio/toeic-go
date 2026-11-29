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
        borderRight: "1px solid var(--border-subtle)",
      }}
      className="glass-chrome flex h-full shrink-0 flex-col justify-between transition-[width] duration-150"
    >
      <div>
        {/* Mode badge + collapse toggle */}
        <div className="flex h-11 items-center justify-between px-3">
          {!collapsed && (
            <span className="truncate rounded-md border border-[var(--border-subtle)] bg-[var(--bg-subtle)] px-2 py-0.5 text-[11px] font-medium text-[var(--text-secondary)]">
              {showListening ? "Listening + Reading" : "Reading Only"}
            </span>
          )}
          <button
            onClick={onToggleCollapse}
            title={collapsed ? "展开导航" : "收起导航"}
            style={{ color: "var(--text-secondary)" }}
            className="btn-press flex h-7 w-7 items-center justify-center rounded-lg hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
          >
            {collapsed ? <PanelLeftOpen size={15} strokeWidth={1.6} /> : <PanelLeftClose size={15} strokeWidth={1.6} />}
          </button>
        </div>

        {/* Daily goal mini bar */}
        {!collapsed && (
          <div className="surface-card mx-3 mb-3.5 rounded-xl px-3 py-2.5">
            <div className="flex items-center justify-between text-[12px]">
              <span style={{ color: "var(--text-secondary)" }}>
                {pct >= 100 ? "今日已达标" : "今日刷题"}
              </span>
              <span
                style={{ color: pct >= 100 ? "var(--correct-fg)" : "var(--text-primary)" }}
                className="font-mono-num font-medium"
              >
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
                className="h-full rounded-full transition-[width] duration-300"
              />
            </div>
          </div>
        )}

        {/* Nav list */}
        <nav className="flex flex-col gap-0.5 px-2">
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
                  borderColor: active ? "var(--border-subtle)" : "transparent",
                  color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  boxShadow: active ? "var(--surface-highlight)" : undefined,
                }}
                className="btn-press group relative flex h-9 items-center justify-between rounded-lg border px-2.5 text-[13.5px] font-medium hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
              >
                {active && (
                  <span
                    style={{ backgroundColor: "var(--accent-bg)" }}
                    className="absolute left-0 top-1/2 h-4 w-[2.5px] -translate-y-1/2 rounded-r-full"
                  />
                )}
                <span className="flex items-center gap-2.5 truncate">
                  <Icon size={16} strokeWidth={1.65} className="shrink-0" />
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
          title="切换暗炭磨砂 / 浅色磨砂主题"
          style={{ color: "var(--text-secondary)" }}
          className="btn-press flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          {theme === "dark" ? <Sun size={16} strokeWidth={1.6} /> : <Moon size={16} strokeWidth={1.6} />}
          {!collapsed && <span>{theme === "dark" ? "浅色磨砂" : "暗炭磨砂"}</span>}
        </button>
        <button
          onClick={() => onSelectTab("settings")}
          title="设置"
          style={{
            backgroundColor: activeTab === "settings" ? "var(--bg-elevated)" : "transparent",
            borderColor: activeTab === "settings" ? "var(--border-subtle)" : "transparent",
            color: activeTab === "settings" ? "var(--text-primary)" : "var(--text-secondary)",
          }}
          className="btn-press flex h-9 items-center gap-2.5 rounded-lg border px-2.5 text-[13px] hover:bg-[var(--bg-elevated)] hover:text-[var(--text-primary)]"
        >
          <Settings size={16} strokeWidth={1.6} />
          {!collapsed && <span>设置</span>}
        </button>
        <button
          onClick={() => void api.quitApp()}
          title="彻底退出程序（同时关闭托盘）"
          style={{ color: "var(--text-muted)" }}
          className="btn-press flex h-9 items-center gap-2.5 rounded-lg px-2.5 text-[13px] hover:bg-[var(--wrong-bg)] hover:text-[var(--wrong-fg)]"
        >
          <LogOut size={15} strokeWidth={1.6} />
          {!collapsed && <span>退出程序</span>}
        </button>
      </div>
    </aside>
  );
}
