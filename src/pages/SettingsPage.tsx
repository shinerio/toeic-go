import { useCallback, useEffect, useState } from "react";
import { Bell, FolderArchive, FolderOpen, Loader2, Plus, Save, Sparkles, Trash2, Upload } from "lucide-react";
import { api } from "../lib/api";
import type {
  AppOverview,
  PageImgFilter,
  ReminderRuleDto,
  ResourceStatusDto,
  ThemeMode,
} from "../lib/types";

interface SettingsPageProps {
  overview: AppOverview | null;
  theme: ThemeMode;
  pageImgFilter: PageImgFilter;
  dailyGoal: number;
  onChangeTheme: (t: ThemeMode) => void;
  onChangePageImgFilter: (f: PageImgFilter) => void;
  onChangeDailyGoal: (g: number) => Promise<void>;
  onResourcesImported: () => Promise<void>;
}

export function SettingsPage({
  overview,
  theme,
  pageImgFilter,
  dailyGoal,
  onChangeTheme,
  onChangePageImgFilter,
  onChangeDailyGoal,
  onResourcesImported,
}: SettingsPageProps) {
  const [goalInput, setGoalInput] = useState(String(dailyGoal));
  const [savedMsg, setSavedMsg] = useState(false);

  // Close-to-tray & mute-after-goal
  const [closeToTray, setCloseToTray] = useState(true);
  const [muteAfterGoal, setMuteAfterGoal] = useState(true);

  // AI settings
  const [aiBaseUrl, setAiBaseUrl] = useState("");
  const [aiApiKey, setAiApiKey] = useState("");
  const [aiModel, setAiModel] = useState("");
  const [aiStatus, setAiStatus] = useState<string | null>(null);
  const [aiTesting, setAiTesting] = useState(false);

  // Reminders
  const [reminders, setReminders] = useState<ReminderRuleDto[]>([]);
  const [ruleType, setRuleType] = useState<"interval" | "daily">("interval");
  const [intervalMinInput, setIntervalMinInput] = useState("60");
  const [timeHhmm, setTimeHhmm] = useState("20:00");
  const [qCount, setQCount] = useState(5);
  const [targetPart, setTargetPart] = useState<number>(5);
  const [preferWrong, setPreferWrong] = useState(true);
  const [reminderMsg, setReminderMsg] = useState<string | null>(null);

  // Resource pack import/overwrite
  const [resStatus, setResStatus] = useState<ResourceStatusDto | null>(null);
  const [resImporting, setResImporting] = useState(false);
  const [resMsg, setResMsg] = useState<string | null>(null);

  const loadExtra = useCallback(async () => {
    const [settings, rules, rstat] = await Promise.all([
      api.getSettings(),
      api.listReminders(),
      api.getResourceStatus(),
    ]);
    setCloseToTray((settings.close_to_tray ?? "1") === "1");
    setMuteAfterGoal((settings.mute_after_goal ?? "1") !== "0");
    setAiBaseUrl(settings.ai_base_url ?? "");
    setAiApiKey(settings.ai_api_key ?? "");
    setAiModel(settings.ai_model ?? "");
    setReminders(rules);
    setResStatus(rstat);
  }, []);

  useEffect(() => {
    void loadExtra();
  }, [loadExtra]);

  const handleSaveGoal = async () => {
    const parsed = Math.max(5, Math.min(200, Number(goalInput) || 20));
    setGoalInput(String(parsed));
    await onChangeDailyGoal(parsed);
    setSavedMsg(true);
    window.setTimeout(() => setSavedMsg(false), 1800);
  };

  const handleToggleCloseToTray = async () => {
    const next = !closeToTray;
    setCloseToTray(next);
    await api.setSetting("close_to_tray", next ? "1" : "0");
  };

  const handleToggleMuteAfterGoal = async () => {
    const next = !muteAfterGoal;
    setMuteAfterGoal(next);
    await api.setSetting("mute_after_goal", next ? "1" : "0");
  };

  const handleSaveAi = async () => {
    await Promise.all([
      api.setSetting("ai_base_url", aiBaseUrl.trim()),
      api.setSetting("ai_api_key", aiApiKey.trim()),
      api.setSetting("ai_model", aiModel.trim()),
    ]);
    setAiStatus("AI 配置已保存至 data/user.db");
  };

  const handleTestAi = async () => {
    setAiTesting(true);
    setAiStatus(null);
    try {
      await handleSaveAi();
      const msg = await api.testAiConnection();
      setAiStatus(msg);
    } catch (e) {
      setAiStatus(String(e));
    } finally {
      setAiTesting(false);
    }
  };

  const handleAddReminder = async () => {
    setReminderMsg(null);
    const parsedMin = Math.max(1, Math.min(720, Math.round(Number(intervalMinInput) || 1)));
    setIntervalMinInput(String(parsedMin));
    try {
      await api.createReminder(
        ruleType,
        ruleType === "interval" ? parsedMin : null,
        ruleType === "daily" ? timeHhmm : null,
        qCount,
        targetPart === 0 ? null : targetPart,
        preferWrong
      );
      await loadExtra();
      setReminderMsg("已添加提醒规则");
      window.setTimeout(() => setReminderMsg(null), 2500);
    } catch (e) {
      setReminderMsg(`添加失败：${String(e)}`);
    }
  };

  const handleTestPopup = async () => {
    setReminderMsg(null);
    try {
      await api.testReminderPopup();
      setReminderMsg("已在屏幕右下角弹出提醒卡片");
      window.setTimeout(() => setReminderMsg(null), 2500);
    } catch (e) {
      setReminderMsg(`弹窗失败：${String(e)}`);
    }
  };

  const handleImportResources = async () => {
    setResMsg(null);
    setResImporting(true);
    try {
      const chosen = await api.pickResourcesZip();
      if (!chosen) {
        return;
      }
      setResMsg("正在校验并覆盖素材包，请稍候…");
      const next = await api.importResourcesZip(chosen);
      setResStatus(next);
      await onResourcesImported();
      setResMsg(
        `导入覆盖成功：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图（个人数据未受影响）`
      );
    } catch (e) {
      setResMsg(`导入失败：${String(e)}`);
    } finally {
      setResImporting(false);
    }
  };

  return (
    <div className="h-full overflow-y-auto px-8 py-7">
      <div className="mx-auto max-w-3xl space-y-5 pb-10">
        <div>
          <h1 className="text-[20px] font-semibold tracking-tight">设置、定时提醒与 AI 配置</h1>
          <p className="mt-1 text-[13px] text-[var(--text-secondary)]">
            所有配置均保存在 exe 同级 data/user.db 中，免安装便携可随时备份
          </p>
        </div>

        {/* 1. Reminder Engine (F4) */}
        <div className="space-y-4 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14.5px] font-semibold">
              <Bell size={15} />
              <span>定时促学提醒（右下角置顶微任务小窗）</span>
            </div>
            <div className="flex items-center gap-2">
              {reminderMsg && (
                <span className="text-[12px] text-[var(--correct-fg)]">{reminderMsg}</span>
              )}
              <button
                onClick={() => void handleTestPopup()}
                className="rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1 text-[12px] font-medium hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
              >
                立即测试弹窗效果
              </button>
            </div>
          </div>

          <div className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="font-medium">关闭主窗口时最小化到系统托盘</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                定时提醒仅在程序最小化到系统托盘时触发；主窗口打开（含刷题/模考中）与达成今日目标后自动免打扰
              </div>
            </div>
            <button
              onClick={() => void handleToggleCloseToTray()}
              style={{
                backgroundColor: closeToTray ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: closeToTray ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold"
            >
              {closeToTray ? "已开启" : "已关闭"}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="flex flex-wrap items-center gap-2 font-medium">
                <span>今日达标后自动免打扰</span>
                {muteAfterGoal &&
                  overview &&
                  overview.today_done >= overview.daily_goal && (
                    <span className="font-mono-num rounded bg-[var(--guess-bg)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--guess-fg)]">
                      今日已达标 ({overview.today_done}/{overview.daily_goal}) · 当前静默中
                    </span>
                  )}
              </div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                开启后今日刷题达到每日目标即不再弹窗；关闭后达标仍按定时规则继续提醒，促进多学
              </div>
            </div>
            <button
              onClick={() => void handleToggleMuteAfterGoal()}
              style={{
                backgroundColor: muteAfterGoal ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: muteAfterGoal ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold"
            >
              {muteAfterGoal ? "已开启" : "已关闭"}
            </button>
          </div>

          {/* Add rule row */}
          <div className="flex flex-wrap items-center gap-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3 text-[12.5px]">
            <select
              value={ruleType}
              onChange={(e) => setRuleType(e.target.value as "interval" | "daily")}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
            >
              <option value="interval">每隔 X 分钟</option>
              <option value="daily">每天定点</option>
            </select>

            {ruleType === "interval" ? (
              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={720}
                  value={intervalMinInput}
                  onChange={(e) => setIntervalMinInput(e.target.value)}
                  className="font-mono-num w-16 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-center outline-none"
                />
                <span className="text-[var(--text-secondary)]">分钟</span>
              </div>
            ) : (
              <input
                type="time"
                value={timeHhmm}
                onChange={(e) => setTimeHhmm(e.target.value)}
                className="font-mono-num rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5 outline-none"
              />
            )}

            <select
              value={targetPart}
              onChange={(e) => setTargetPart(Number(e.target.value))}
              className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 outline-none"
            >
              <option value={5}>Part 5 (推荐)</option>
              <option value={6}>Part 6</option>
              <option value={7}>Part 7</option>
            </select>

            <div className="flex items-center gap-1">
              <input
                type="number"
                min={1}
                max={30}
                value={qCount}
                onChange={(e) => setQCount(Number(e.target.value) || 5)}
                className="font-mono-num w-14 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2 py-1.5 text-center outline-none"
              />
              <span className="text-[var(--text-secondary)]">题</span>
            </div>

            <label className="flex cursor-pointer items-center gap-1.5 text-[var(--text-secondary)]">
              <input
                type="checkbox"
                checked={preferWrong}
                onChange={(e) => setPreferWrong(e.target.checked)}
              />
              <span>优先错题</span>
            </label>

            <button
              onClick={() => void handleAddReminder()}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="ml-auto flex items-center gap-1 rounded-lg px-3 py-1.5 font-semibold"
            >
              <Plus size={13} />
              <span>添加规则</span>
            </button>
          </div>

          {/* Rule list */}
          {reminders.length === 0 ? (
            <div className="text-center text-[12.5px] text-[var(--text-muted)]">
              尚未添加定时提醒规则（仅最小化到系统托盘时生效；主窗口打开或达今日目标后自动静默）
            </div>
          ) : (
            <div className="space-y-2">
              {reminders.map((r) => (
                <div
                  key={r.id}
                  className="flex items-center justify-between rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]"
                >
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-mono-num font-semibold">
                      {r.type === "interval"
                        ? `每 ${r.interval_minutes} 分钟`
                        : `每天 ${r.time_hhmm}`}
                    </span>
                    <span className="text-[var(--text-secondary)]">
                      · 做 {r.question_count} 题 Part {r.target_part ?? 5}
                    </span>
                    {r.prefer_wrong && (
                      <span className="rounded bg-[var(--guess-bg)] px-1.5 py-0.5 text-[11px] text-[var(--guess-fg)]">
                        优先错题
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      onClick={() =>
                        void api.toggleReminder(r.id, !r.enabled).then(loadExtra)
                      }
                      style={{
                        backgroundColor: r.enabled ? "var(--correct-bg)" : "var(--bg-subtle)",
                        color: r.enabled ? "var(--correct-fg)" : "var(--text-muted)",
                      }}
                      className="rounded-md px-2.5 py-1 text-[11.5px] font-medium"
                    >
                      {r.enabled ? "已启用" : "已停用"}
                    </button>
                    <button
                      onClick={() => void api.deleteReminder(r.id).then(loadExtra)}
                      className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:text-[var(--wrong-fg)]"
                    >
                      <Trash2 size={13} />
                    </button>
                  </div>
                </div>
              ))}
            </div>
          )}
        </div>

        {/* 2. AI Explain Config (F5) */}
        <div className="space-y-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex items-center gap-2 text-[14.5px] font-semibold">
            <Sparkles size={15} />
            <span>AI 逐题讲解接口配置（OpenAI 兼容，Rust 侧流式直连无 CORS）</span>
          </div>
          <div className="grid grid-cols-1 gap-3 text-[13px]">
            <div>
              <label className="text-[12px] text-[var(--text-muted)]">
                API Base URL（例如 https://api.openai.com/v1 或 DeepSeek / OpenRouter / 本地 Ollama）
              </label>
              <input
                value={aiBaseUrl}
                onChange={(e) => setAiBaseUrl(e.target.value)}
                placeholder="https://api.deepseek.com/v1"
                className="font-mono-num mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
              />
            </div>
            <div className="grid grid-cols-2 gap-3">
              <div>
                <label className="text-[12px] text-[var(--text-muted)]">API Key</label>
                <input
                  type="password"
                  value={aiApiKey}
                  onChange={(e) => setAiApiKey(e.target.value)}
                  placeholder="sk-..."
                  className="font-mono-num mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                />
              </div>
              <div>
                <label className="text-[12px] text-[var(--text-muted)]">模型名称</label>
                <input
                  value={aiModel}
                  onChange={(e) => setAiModel(e.target.value)}
                  placeholder="deepseek-chat / gpt-4o-mini"
                  className="font-mono-num mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                />
              </div>
            </div>
          </div>
          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[12px] text-[var(--text-secondary)]">
              {aiStatus ?? "未配置 AI 不影响任何离线刷题、错题与模考功能"}
            </div>
            <div className="flex items-center gap-2">
              <button
                disabled={aiTesting}
                onClick={() => void handleTestAi()}
                className="rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                {aiTesting ? "测试中…" : "测试连接"}
              </button>
              <button
                onClick={() => void handleSaveAi()}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold"
              >
                <Save size={13} />
                <span>保存配置</span>
              </button>
            </div>
          </div>
        </div>

        {/* 3. General: Daily goal / Theme / Page Image Filter */}
        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div>
            <div className="text-[14px] font-medium">每日刷题目标</div>
            <div className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
              开启「今日达标后自动免打扰」时，达标后当日定时提醒自动静默
            </div>
          </div>
          <div className="flex items-center gap-2">
            <input
              type="number"
              min={5}
              max={200}
              value={goalInput}
              onChange={(e) => setGoalInput(e.target.value)}
              className="font-mono-num w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-center text-[13.5px] outline-none"
            />
            <button
              onClick={() => void handleSaveGoal()}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12.5px] font-semibold"
            >
              <Save size={13} />
              <span>{savedMsg ? "已保存" : "保存"}</span>
            </button>
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div>
            <div className="text-[14px] font-medium">界面主题</div>
            <div className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
              温润暗炭（默认） / 温润纸墨浅色
            </div>
          </div>
          <div className="flex gap-1.5 rounded-lg bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "dark", label: "温润暗炭" },
                { id: "light", label: "纸墨浅色" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => onChangeTheme(opt.id)}
                style={{
                  backgroundColor: theme === opt.id ? "var(--accent-bg)" : "transparent",
                  color: theme === opt.id ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="rounded-md px-3 py-1 text-[12.5px] font-medium"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        <div className="flex items-center justify-between rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div>
            <div className="text-[14px] font-medium">Part 6/7 原书页图默认滤镜</div>
            <div className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
              深色模式下推荐「暗色护眼」无缝融合白底页图
            </div>
          </div>
          <div className="flex gap-1 rounded-lg bg-[var(--bg-subtle)] p-1">
            {(
              [
                { id: "dark_invert", label: "暗色护眼" },
                { id: "soft_dim", label: "柔光原图" },
                { id: "original", label: "原色" },
              ] as const
            ).map((opt) => (
              <button
                key={opt.id}
                onClick={() => onChangePageImgFilter(opt.id)}
                style={{
                  backgroundColor: pageImgFilter === opt.id ? "var(--accent-bg)" : "transparent",
                  color: pageImgFilter === opt.id ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="rounded-md px-2.5 py-1 text-[12px] font-medium"
              >
                {opt.label}
              </button>
            ))}
          </div>
        </div>

        {/* Resource Pack Management */}
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13.5px] font-medium">
              <FolderArchive size={15} />
              <span>离线素材包管理（导入 / 覆盖 resources.zip）</span>
            </div>
            <button
              disabled={resImporting}
              onClick={() => void handleImportResources()}
              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
              className="flex items-center gap-1.5 rounded-lg px-3 py-1.5 text-[12px] font-semibold transition-opacity hover:opacity-90 disabled:opacity-50"
            >
              {resImporting ? (
                <Loader2 size={13} className="animate-spin" />
              ) : (
                <Upload size={13} />
              )}
              <span>{resImporting ? "导入中…" : "选择 resources.zip 导入覆盖"}</span>
            </button>
          </div>
          <div className="text-[12px] text-[var(--text-secondary)]">
            {resStatus
              ? `当前素材状态：${resStatus.question_count} 道题目 · ${resStatus.guide_count} 篇速查手册 · ${resStatus.image_count} 张配图。导入覆盖仅更新只读 resources/ 目录，不会触碰你的个人刷题/笔记数据（data/user.db）。`
              : "导入或更新离线题库、词典、页图与速查手册压缩包。"}
          </div>
          {resMsg && (
            <div className="rounded-lg bg-[var(--bg-canvas)] px-3 py-2 text-[12px] text-[var(--text-primary)]">
              {resMsg}
            </div>
          )}
        </div>

        {/* Portable paths */}
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-2 text-[13.5px] font-medium">
            <FolderOpen size={15} />
            <span>绿色便携存储路径</span>
          </div>
          <div className="space-y-2 text-[12.5px]">
            <div>
              <div className="text-[var(--text-muted)]">程序根目录</div>
              <div className="selectable-text font-mono-num mt-0.5 rounded-lg bg-[var(--bg-canvas)] px-3 py-1.5 text-[var(--text-secondary)]">
                {overview?.portable_root ?? "-"}
              </div>
            </div>
            <div>
              <div className="text-[var(--text-muted)]">用户数据目录（备份/迁移只需拷贝此文件夹）</div>
              <div className="selectable-text font-mono-num mt-0.5 rounded-lg bg-[var(--bg-canvas)] px-3 py-1.5 text-[var(--correct-fg)]">
                {overview?.data_dir ?? "-"}
              </div>
            </div>
          </div>
        </div>
      </div>
    </div>
  );
}
