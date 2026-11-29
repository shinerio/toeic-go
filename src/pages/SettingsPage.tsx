import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { Bell, Check, CloudUpload, Download, FolderArchive, FolderOpen, GitBranch, Headphones, Loader2, Plus, Save, Sparkles, Trash2, Upload, Volume2 } from "lucide-react";
import { api } from "../lib/api";
import type {
  AppOverview,
  GistBackupResultDto,
  PageImgFilter,
  ReminderRuleDto,
  ResourceStatusDto,
  StudyScope,
  ThemeMode,
} from "../lib/types";

const PART_META: { part: number; desc: string; listening: boolean }[] = [
  { part: 1, desc: "照片描述", listening: true },
  { part: 2, desc: "问句应答", listening: true },
  { part: 3, desc: "简短对话", listening: true },
  { part: 4, desc: "简短独白", listening: true },
  { part: 5, desc: "词法单句", listening: false },
  { part: 6, desc: "篇章填空", listening: false },
  { part: 7, desc: "阅读理解", listening: false },
];

const PART_DESC_MAP: Record<number, string> = Object.fromEntries(
  PART_META.map((p) => [p.part, p.desc])
);

function formatRuleParts(rule: ReminderRuleDto): { text: string; title: string } {
  const parts =
    rule.target_parts && rule.target_parts.length > 0
      ? rule.target_parts
      : [rule.target_part ?? 5];
  if (parts.length === 1) {
    const p = parts[0];
    const desc = PART_DESC_MAP[p];
    const label = desc ? `Part ${p} · ${desc}` : `Part ${p}`;
    return { text: label, title: label };
  }
  const shortText = `Part ${parts.join("+")} 混合`;
  const fullTitle = parts
    .map((p) => (PART_DESC_MAP[p] ? `Part ${p} ${PART_DESC_MAP[p]}` : `Part ${p}`))
    .join(" + ");
  return { text: shortText, title: fullTitle };
}

interface SettingsPageProps {
  overview: AppOverview | null;
  theme: ThemeMode;
  pageImgFilter: PageImgFilter;
  dailyGoal: number;
  studyScope: StudyScope;
  audioAutoPlay: boolean;
  audioRate: number;
  flashcardAutoPronounce: boolean;
  wordSelectAutoPronounce: boolean;
  onChangeTheme: (t: ThemeMode) => void;
  onChangePageImgFilter: (f: PageImgFilter) => void;
  onChangeDailyGoal: (g: number) => Promise<void>;
  onChangeStudyScope: (s: StudyScope) => Promise<void>;
  onChangeAudioAutoPlay: (v: boolean) => void;
  onChangeAudioRate: (r: number) => void;
  onChangeFlashcardAutoPronounce: (v: boolean) => void;
  onChangeWordSelectAutoPronounce: (v: boolean) => void;
  onResourcesImported: () => Promise<void>;
}

export function SettingsPage({
  overview,
  theme,
  pageImgFilter,
  dailyGoal,
  studyScope,
  audioAutoPlay,
  audioRate,
  flashcardAutoPronounce,
  wordSelectAutoPronounce,
  onChangeTheme,
  onChangePageImgFilter,
  onChangeDailyGoal,
  onChangeStudyScope,
  onChangeAudioAutoPlay,
  onChangeAudioRate,
  onChangeFlashcardAutoPronounce,
  onChangeWordSelectAutoPronounce,
  onResourcesImported,
}: SettingsPageProps) {
  const [goalInput, setGoalInput] = useState(String(dailyGoal));
  const [savedMsg, setSavedMsg] = useState(false);

  // Close-to-tray, autostart & mute-after-goal
  const [closeToTray, setCloseToTray] = useState(true);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
  const [autostartErr, setAutostartErr] = useState<string | null>(null);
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
  const [qCountInput, setQCountInput] = useState("5");
  const [selectedParts, setSelectedParts] = useState<number[]>([5]);
  const [preferWrong, setPreferWrong] = useState(true);
  const [reminderMsg, setReminderMsg] = useState<string | null>(null);

  // Resource pack import/overwrite
  const [resStatus, setResStatus] = useState<ResourceStatusDto | null>(null);
  const [resImporting, setResImporting] = useState(false);
  const [resMsg, setResMsg] = useState<string | null>(null);

  // Git / GitHub Gist Cloud Auto-Backup
  const [gistToken, setGistToken] = useState("");
  const [gistId, setGistId] = useState("");
  const [gistHtmlUrl, setGistHtmlUrl] = useState("");
  const [gistAutoBackup, setGistAutoBackup] = useState(false);
  const [gistIntervalInput, setGistIntervalInput] = useState("30");
  const [gistLastAt, setGistLastAt] = useState("");
  const [gistBusy, setGistBusy] = useState<"test" | "backup" | "restore" | null>(null);
  const [gistMsg, setGistMsg] = useState<string | null>(null);
  const [gistErr, setGistErr] = useState<string | null>(null);

  const loadExtra = useCallback(async () => {
    const [settings, rules, rstat, autoOn, gstat] = await Promise.all([
      api.getSettings(),
      api.listReminders(),
      api.getResourceStatus(),
      api.getAutostartEnabled().catch(() => false),
      api.getGistBackupStatus().catch(() => null),
    ]);
    setCloseToTray((settings.close_to_tray ?? "1") === "1");
    setAutostartEnabled(autoOn);
    setMuteAfterGoal((settings.mute_after_goal ?? "1") !== "0");
    setAiBaseUrl(settings.ai_base_url ?? "");
    setAiApiKey(settings.ai_api_key ?? "");
    setAiModel(settings.ai_model ?? "");
    setGistToken(settings.gist_token ?? "");
    setGistId(gstat?.gist_id ?? settings.gist_id ?? "");
    setGistHtmlUrl(gstat?.html_url ?? settings.gist_html_url ?? "");
    setGistAutoBackup(gstat ? gstat.auto_backup : settings.gist_auto_backup === "1");
    setGistIntervalInput(
      String(gstat?.auto_interval_min ?? (Number(settings.gist_auto_interval_min) || 30))
    );
    setGistLastAt(gstat?.last_backup_at ?? settings.gist_last_backup_at ?? "");
    if (gstat?.last_status && gstat.last_status !== "ok") {
      setGistErr(gstat.last_status);
    }
    setReminders(rules);
    setResStatus(rstat);
  }, []);

  useEffect(() => {
    void loadExtra();
  }, [loadExtra]);

  // Refresh Gist status live when background auto-backup completes
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<GistBackupResultDto>("backup:completed", (ev) => {
      setGistId(ev.payload.gist_id);
      setGistHtmlUrl(ev.payload.html_url);
      setGistLastAt(ev.payload.backed_up_at);
      setGistErr(null);
      setGistMsg(`后台自动备份完成（${ev.payload.summary}）`);
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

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

  const handleToggleAutostart = async () => {
    if (autostartBusy) return;
    setAutostartBusy(true);
    setAutostartErr(null);
    try {
      const next = await api.setAutostartEnabled(!autostartEnabled);
      setAutostartEnabled(next);
    } catch (e) {
      setAutostartErr(String(e));
    } finally {
      setAutostartBusy(false);
    }
  };

  const handleToggleMuteAfterGoal = async () => {
    const next = !muteAfterGoal;
    setMuteAfterGoal(next);
    await api.setSetting("mute_after_goal", next ? "1" : "0");
  };

  const handleTogglePart = (part: number) => {
    setSelectedParts((prev) => {
      if (prev.includes(part)) {
        if (prev.length <= 1) return prev; // keep at least 1 selected
        return prev.filter((p) => p !== part);
      }
      return [...prev, part].sort((a, b) => a - b);
    });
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

  const handleSaveGistConfig = async (overrideAuto?: boolean) => {
    const parsedMin = Math.max(
      5,
      Math.min(1440, Math.round(Number(gistIntervalInput) || 30))
    );
    setGistIntervalInput(String(parsedMin));
    const nextAuto = overrideAuto ?? gistAutoBackup;
    await Promise.all([
      api.setSetting("gist_token", gistToken.trim()),
      api.setSetting("gist_id", gistId.trim()),
      api.setSetting("gist_auto_backup", nextAuto ? "1" : "0"),
      api.setSetting("gist_auto_interval_min", String(parsedMin)),
    ]);
    setGistErr(null);
    setGistMsg("Gist 备份配置已保存至本地 data/user.db");
  };

  const handleToggleGistAuto = async () => {
    const next = !gistAutoBackup;
    setGistAutoBackup(next);
    await handleSaveGistConfig(next);
  };

  const handleTestGist = async () => {
    setGistBusy("test");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig();
      const msg = await api.testGistConnection();
      setGistMsg(msg);
    } catch (e) {
      setGistErr(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleBackupNow = async () => {
    setGistBusy("backup");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig();
      const res = await api.backupToGist(true);
      setGistId(res.gist_id);
      setGistHtmlUrl(res.html_url);
      setGistLastAt(res.backed_up_at);
      setGistMsg(`备份成功：${res.summary}`);
    } catch (e) {
      setGistErr(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleRestoreGist = async () => {
    const confirmed = window.confirm(
      "将从 GitHub Gist 恢复学习记录并覆盖当前本地进度（恢复前会自动在 data/ 下保留 .bak 安全备份，且保留本地 AI Key 与 Gist Token）。确定继续吗？"
    );
    if (!confirmed) return;
    setGistBusy("restore");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig();
      const res = await api.restoreFromGist();
      setGistId(res.gist_id);
      await Promise.all([loadExtra(), onResourcesImported()]);
      setGistMsg(`恢复成功（快照时间 ${res.exported_at}）：${res.summary}`);
    } catch (e) {
      setGistErr(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleAddReminder = async () => {
    setReminderMsg(null);
    const parsedMin = Math.max(1, Math.min(720, Math.round(Number(intervalMinInput) || 1)));
    const parsedCount = Math.max(1, Math.min(30, Math.round(Number(qCountInput) || 5)));
    setIntervalMinInput(String(parsedMin));
    setQCountInput(String(parsedCount));
    const availableParts = resStatus?.has_listening
      ? selectedParts
      : selectedParts.filter((p) => p >= 5);
    const finalParts = availableParts.length > 0 ? availableParts : [5];
    try {
      await api.createReminder(
        ruleType,
        ruleType === "interval" ? parsedMin : null,
        ruleType === "daily" ? timeHhmm : null,
        parsedCount,
        finalParts,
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
        `导入覆盖成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}（个人数据未受影响）`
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

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="font-medium">开机自动启动</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                随 Windows 登录自动启动；若开启「最小化到系统托盘」，开机后将静默驻留托盘并按规则定时提醒
              </div>
              {autostartErr && (
                <div className="mt-1 text-[11.5px] text-[var(--wrong-fg)]">{autostartErr}</div>
              )}
            </div>
            <button
              disabled={autostartBusy}
              onClick={() => void handleToggleAutostart()}
              style={{
                backgroundColor: autostartEnabled ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: autostartEnabled ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold disabled:opacity-60"
            >
              {autostartBusy ? "切换中…" : autostartEnabled ? "已开启" : "已关闭"}
            </button>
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

          {/* Add rule box */}
          <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5 text-[12.5px]">
            <div className="flex flex-wrap items-center gap-2">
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

              <div className="flex items-center gap-1">
                <input
                  type="number"
                  min={1}
                  max={30}
                  value={qCountInput}
                  onChange={(e) => setQCountInput(e.target.value)}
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

            {/* Multi-select Part chips */}
            <div className="space-y-2 border-t border-[var(--border-subtle)] pt-2.5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                <span>
                  选择出题范围（可多选，均衡混合出题 · 已选 {selectedParts.filter((p) => resStatus?.has_listening || p >= 5).length} 项）
                </span>
                <div className="flex items-center gap-1.5">
                  {resStatus?.has_listening && (
                    <button
                      type="button"
                      onClick={() => setSelectedParts([1, 2, 3, 4])}
                      className="rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      全选听力
                    </button>
                  )}
                  <button
                    type="button"
                    onClick={() => setSelectedParts([5, 6, 7])}
                    className="rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                  >
                    全选阅读
                  </button>
                  {resStatus?.has_listening && (
                    <button
                      type="button"
                      onClick={() => setSelectedParts([1, 2, 3, 4, 5, 6, 7])}
                      className="rounded px-1.5 py-0.5 text-[11px] hover:bg-[var(--bg-subtle)] hover:text-[var(--text-primary)]"
                    >
                      听读全混
                    </button>
                  )}
                </div>
              </div>
              <div className="flex flex-wrap gap-1.5">
                {PART_META.filter((m) => !m.listening || resStatus?.has_listening).map((m) => {
                  const active = selectedParts.includes(m.part);
                  return (
                    <button
                      key={m.part}
                      type="button"
                      onClick={() => handleTogglePart(m.part)}
                      style={{
                        backgroundColor: active ? "var(--accent-bg)" : "var(--bg-surface)",
                        color: active ? "var(--accent-fg)" : "var(--text-secondary)",
                        borderColor: active ? "var(--accent-bg)" : "var(--border-subtle)",
                      }}
                      className="flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium transition-colors hover:border-[var(--border-strong)]"
                    >
                      {active && <Check size={11} strokeWidth={2.5} />}
                      <span>
                        Part {m.part} · {m.desc}
                      </span>
                    </button>
                  );
                })}
              </div>
            </div>
          </div>

          {/* Rule list */}
          {reminders.length === 0 ? (
            <div className="text-center text-[12.5px] text-[var(--text-muted)]">
              尚未添加定时提醒规则（仅最小化到系统托盘时生效；主窗口打开或达今日目标后自动静默）
            </div>
          ) : (
            <div className="space-y-2">
              {reminders.map((r) => {
                const partDisplay = formatRuleParts(r);
                return (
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
                      <span
                        title={partDisplay.title}
                        className="text-[var(--text-secondary)]"
                      >
                        · 做 {r.question_count} 题 {partDisplay.text}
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
                );
              })}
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

        {/* 3. Git / GitHub Gist Cloud Auto-Backup */}
        <div className="space-y-3.5 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[14.5px] font-semibold">
              <GitBranch size={15} />
              <span>Git 学习记录自动备份（GitHub Gist 私密仓库）</span>
            </div>
            {gistLastAt && (
              <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                上次备份：{gistLastAt.replace("T", " ")}
              </span>
            )}
          </div>
          <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
            通过 GitHub Gist（底层为独立 Git 仓库，自动保留历史版本记录）备份刷题进度、错题本、生词库、核心词进度、笔记、AI 讲解与提醒规则；默认创建 <span className="font-medium text-[var(--text-primary)]">私密 Gist</span>，本地 AI Key 与 GitHub Token 绝不上传。
          </p>

          <div className="grid grid-cols-1 gap-3 text-[13px] sm:grid-cols-2">
            <div>
              <label className="text-[12px] text-[var(--text-muted)]">
                GitHub Personal Access Token（勾选 gist 权限）
              </label>
              <input
                type="password"
                value={gistToken}
                onChange={(e) => setGistToken(e.target.value)}
                placeholder="ghp_... 或 github_pat_..."
                className="font-mono-num mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
              />
            </div>
            <div>
              <label className="text-[12px] text-[var(--text-muted)]">
                Gist ID（留空则首次备份自动创建 / 恢复时自动查找）
              </label>
              <input
                value={gistId}
                onChange={(e) => setGistId(e.target.value)}
                placeholder="自动生成，或填入已有备份 Gist ID"
                className="font-mono-num mt-1 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
              />
            </div>
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="font-medium">定时增量自动备份</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                仅在检测到学习记录发生变动时推送新的 Git 版本，无变动自动跳过
              </div>
            </div>
            <div className="flex items-center gap-2">
              <div className="flex items-center gap-1 text-[12px] text-[var(--text-secondary)]">
                <span>每</span>
                <input
                  type="number"
                  min={5}
                  max={1440}
                  value={gistIntervalInput}
                  onChange={(e) => setGistIntervalInput(e.target.value)}
                  className="font-mono-num w-14 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-1.5 py-1 text-center text-[12px] outline-none"
                />
                <span>分钟</span>
              </div>
              <button
                onClick={() => void handleToggleGistAuto()}
                style={{
                  backgroundColor: gistAutoBackup ? "var(--accent-bg)" : "var(--bg-subtle)",
                  color: gistAutoBackup ? "var(--accent-fg)" : "var(--text-secondary)",
                }}
                className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold"
              >
                {gistAutoBackup ? "已开启" : "已关闭"}
              </button>
            </div>
          </div>

          {gistHtmlUrl && (
            <div className="font-mono-num truncate text-[11.5px] text-[var(--text-muted)]">
              Gist 地址：{gistHtmlUrl}
            </div>
          )}

          {gistErr && (
            <div className="rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] px-3 py-2 text-[12px] text-[var(--wrong-fg)]">
              {gistErr}
            </div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
            <div className="text-[12px] text-[var(--correct-fg)]">
              {gistMsg ?? (
                <span className="text-[var(--text-muted)]">
                  未配置 Gist 不影响任何离线功能，恢复前自动保存本地 .bak 副本
                </span>
              )}
            </div>
            <div className="flex flex-wrap items-center gap-2">
              <button
                disabled={gistBusy !== null}
                onClick={() => void handleTestGist()}
                className="rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                {gistBusy === "test" ? "校验中…" : "测试连接"}
              </button>
              <button
                disabled={gistBusy !== null}
                onClick={() => void handleSaveGistConfig()}
                className="flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12px] font-medium hover:border-[var(--border-strong)] disabled:opacity-50"
              >
                <Save size={12} />
                <span>保存配置</span>
              </button>
              <button
                disabled={gistBusy !== null}
                onClick={() => void handleRestoreGist()}
                className="flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
              >
                {gistBusy === "restore" ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <Download size={12} />
                )}
                <span>{gistBusy === "restore" ? "恢复中…" : "从 Gist 恢复"}</span>
              </button>
              <button
                disabled={gistBusy !== null}
                onClick={() => void handleBackupNow()}
                style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                className="flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-50"
              >
                {gistBusy === "backup" ? (
                  <Loader2 size={12} className="animate-spin" />
                ) : (
                  <CloudUpload size={12} />
                )}
                <span>{gistBusy === "backup" ? "备份中…" : "立即备份"}</span>
              </button>
            </div>
          </div>
        </div>

        {/* 4. General: Daily goal / Theme / Page Image Filter */}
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

        {/* Vocabulary & Word Selection Auto-Pronounce Preferences */}
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex items-center gap-2 text-[14px] font-medium">
            <Volume2 size={15} />
            <span>单词朗读与自动播音</span>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="font-medium">单词闪卡复习自动播音</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                进入陌生词闪卡或核心词闪卡复习、切换到下一词时自动朗读英文发音（默认开启）
              </div>
            </div>
            <button
              onClick={() => onChangeFlashcardAutoPronounce(!flashcardAutoPronounce)}
              style={{
                backgroundColor: flashcardAutoPronounce ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: flashcardAutoPronounce ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold"
            >
              {flashcardAutoPronounce ? "已开启" : "已关闭"}
            </button>
          </div>

          <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
            <div>
              <div className="font-medium">划词选卡自动播音</div>
              <div className="text-[11.5px] text-[var(--text-muted)]">
                在题干、解析、手册或笔记中鼠标划词弹出释义卡片时自动朗读英文发音（默认开启）
              </div>
            </div>
            <button
              onClick={() => onChangeWordSelectAutoPronounce(!wordSelectAutoPronounce)}
              style={{
                backgroundColor: wordSelectAutoPronounce ? "var(--accent-bg)" : "var(--bg-subtle)",
                color: wordSelectAutoPronounce ? "var(--accent-fg)" : "var(--text-secondary)",
              }}
              className="shrink-0 rounded-lg px-3 py-1 text-[12px] font-semibold"
            >
              {wordSelectAutoPronounce ? "已开启" : "已关闭"}
            </button>
          </div>
        </div>

        {/* Listening display & playback preferences (only when full listening pack is installed) */}
        {resStatus?.has_listening && (
          <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
            <div className="flex items-center gap-2 text-[14px] font-medium">
              <Headphones size={15} />
              <span>听力练习与界面模式偏好</span>
            </div>

            <div className="flex items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
              <div>
                <div className="font-medium">工作台与模考科目范围</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  可随时切为「仅阅读专注模式」隐藏听力入口，不影响本地已安装的完整素材包
                </div>
              </div>
              <div className="flex gap-1 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                {(
                  [
                    { id: "all", label: "听力+阅读" },
                    { id: "reading_only", label: "仅阅读" },
                  ] as const
                ).map((opt) => (
                  <button
                    key={opt.id}
                    onClick={() => void onChangeStudyScope(opt.id)}
                    style={{
                      backgroundColor:
                        studyScope === opt.id ? "var(--accent-bg)" : "transparent",
                      color: studyScope === opt.id ? "var(--accent-fg)" : "var(--text-secondary)",
                    }}
                    className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                  >
                    {opt.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
              <div>
                <div className="font-medium">切换听力题自动播音 &amp; 默认语速</div>
                <div className="text-[11.5px] text-[var(--text-muted)]">
                  听力默认隐藏原文；刷题中按 T 或点击「显示原文并再朗诵一遍」立即展开原文并重播
                </div>
              </div>
              <div className="flex items-center gap-2">
                <button
                  onClick={() => onChangeAudioAutoPlay(!audioAutoPlay)}
                  style={{
                    backgroundColor: audioAutoPlay ? "var(--accent-bg)" : "var(--bg-subtle)",
                    color: audioAutoPlay ? "var(--accent-fg)" : "var(--text-secondary)",
                  }}
                  className="rounded-md px-2.5 py-1 text-[12px] font-medium"
                >
                  {audioAutoPlay ? "自动播放" : "手动播放"}
                </button>
                <div className="flex gap-0.5 rounded-lg bg-[var(--bg-subtle)] p-0.5">
                  {[0.8, 1.0, 1.2, 1.5].map((r) => (
                    <button
                      key={r}
                      onClick={() => onChangeAudioRate(r)}
                      style={{
                        backgroundColor: audioRate === r ? "var(--accent-bg)" : "transparent",
                        color: audioRate === r ? "var(--accent-fg)" : "var(--text-secondary)",
                      }}
                      className="font-mono-num rounded-md px-2 py-1 text-[11.5px] font-medium"
                    >
                      {r}x
                    </button>
                  ))}
                </div>
              </div>
            </div>
          </div>
        )}

        {/* Resource Pack Management */}
        <div className="space-y-3 rounded-xl border border-[var(--border-subtle)] bg-[var(--bg-surface)] p-4">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <div className="flex items-center gap-2 text-[13.5px] font-medium">
              <FolderArchive size={15} />
              <span>离线素材包管理（支持听力+阅读包 / 仅阅读包热切换）</span>
              {resStatus && (
                <span
                  style={{
                    backgroundColor: resStatus.has_listening
                      ? "var(--correct-bg)"
                      : "var(--bg-subtle)",
                    color: resStatus.has_listening
                      ? "var(--correct-fg)"
                      : "var(--text-secondary)",
                  }}
                  className="rounded-md px-2 py-0.5 text-[11px] font-medium"
                >
                  {resStatus.has_listening ? "完整版 · 听力+阅读" : "轻量版 · 仅阅读"}
                </span>
              )}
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
              <span>{resImporting ? "导入中…" : "导入 resources-*.zip"}</span>
            </button>
          </div>
          <div className="text-[12px] text-[var(--text-secondary)]">
            {resStatus
              ? `当前素材：共 ${resStatus.question_count} 题（听力 ${resStatus.listening_count} 题 · 阅读 ${resStatus.reading_count} 题）· ${resStatus.audio_count} 段音频 · ${resStatus.image_count} 张配图 · ${resStatus.guide_count} 篇速查手册。可随时导入 resources-full.zip 或 resources-reading.zip 覆盖，绝不触碰个人数据（data/user.db）。`
              : "导入或切换离线题库、音频、词典、页图与速查手册压缩包。"}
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
