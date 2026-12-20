import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { isIOS, OS_NAME, TRAY_NAME, useIsMobileLayout } from "../lib/platform";
import {
  Bell,
  Check,
  CloudUpload,
  Download,
  FolderArchive,
  FolderOpen,
  GitBranch,
  Globe,
  Headphones,
  Loader2,
  Plus,
  RefreshCw,
  Save,
  SlidersHorizontal,
  Sparkles,
  Trash2,
  Upload,
  Volume2,
} from "lucide-react";
import {
  ConfirmModal,
  CustomCheckbox,
  SegmentedControl,
  ToggleSwitch,
  toast,
} from "../components/ui";
import { api } from "../lib/api";
import type {
  AppOverview,
  GistBackupResultDto,
  InboxZipDto,
  PageImgFilter,
  ProxyMode,
  ReminderRuleDto,
  ResourceStatusDto,
  StudyScope,
  SystemProxyInfoDto,
  ThemeMode,
} from "../lib/types";

type SettingsSection = "general" | "reminders" | "audio" | "ai" | "sync" | "network";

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
  listeningBlindRetry: boolean;
  flashcardAutoPronounce: boolean;
  wordSelectAutoPronounce: boolean;
  onChangeTheme: (t: ThemeMode) => void;
  onChangePageImgFilter: (f: PageImgFilter) => void;
  onChangeDailyGoal: (g: number) => Promise<void>;
  onChangeStudyScope: (s: StudyScope) => Promise<void>;
  onChangeAudioAutoPlay: (v: boolean) => void;
  onChangeAudioRate: (r: number) => void;
  onChangeListeningBlindRetry: (v: boolean) => void;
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
  listeningBlindRetry,
  flashcardAutoPronounce,
  wordSelectAutoPronounce,
  onChangeTheme,
  onChangePageImgFilter,
  onChangeDailyGoal,
  onChangeStudyScope,
  onChangeAudioAutoPlay,
  onChangeAudioRate,
  onChangeListeningBlindRetry,
  onChangeFlashcardAutoPronounce,
  onChangeWordSelectAutoPronounce,
  onResourcesImported,
}: SettingsPageProps) {
  const isMobile = useIsMobileLayout();
  const [section, setSection] = useState<SettingsSection>(isIOS ? "sync" : "reminders");
  const [goalInput, setGoalInput] = useState(String(dailyGoal));

  // Close-to-tray, autostart & mute-after-goal
  const [closeToTray, setCloseToTray] = useState(true);
  const [autostartEnabled, setAutostartEnabled] = useState(false);
  const [autostartBusy, setAutostartBusy] = useState(false);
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

  // Resource pack import/overwrite
  const [resStatus, setResStatus] = useState<ResourceStatusDto | null>(null);
  const [resImporting, setResImporting] = useState(false);
  const [resMsg, setResMsg] = useState<string | null>(null);
  const [inboxZips, setInboxZips] = useState<InboxZipDto[]>([]);
  const [resUrl, setResUrl] = useState("");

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
  const [restoreConfirmOpen, setRestoreConfirmOpen] = useState(false);

  // Network Proxy settings
  const [proxyMode, setProxyMode] = useState<ProxyMode>("system");
  const [proxyUrl, setProxyUrl] = useState("");
  const [proxyNoProxy, setProxyNoProxy] = useState("localhost,127.0.0.1");
  const [proxyUseAi, setProxyUseAi] = useState(true);
  const [proxyUseGist, setProxyUseGist] = useState(true);
  const [proxyUseResources, setProxyUseResources] = useState(false);
  const [sysProxyInfo, setSysProxyInfo] = useState<SystemProxyInfoDto | null>(null);
  const [proxyRefreshing, setProxyRefreshing] = useState(false);
  const [proxyTesting, setProxyTesting] = useState(false);
  const [proxyMsg, setProxyMsg] = useState<string | null>(null);
  const [proxyErr, setProxyErr] = useState<string | null>(null);

  const loadExtra = useCallback(async () => {
    const [settings, rules, rstat, autoOn, gstat, sysProxy] = await Promise.all([
      api.getSettings(),
      api.listReminders(),
      api.getResourceStatus(),
      api.getAutostartEnabled().catch(() => false),
      api.getGistBackupStatus().catch(() => null),
      api.getSystemProxyInfo().catch(() => null),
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
    const rawMode = (settings.proxy_mode ?? "system").trim().toLowerCase();
    setProxyMode(rawMode === "off" ? "off" : rawMode === "custom" ? "custom" : "system");
    setProxyUrl(settings.proxy_url ?? "");
    setProxyNoProxy(settings.proxy_no_proxy ?? "localhost,127.0.0.1");
    setProxyUseAi((settings.proxy_use_ai ?? "1") !== "0");
    setProxyUseGist((settings.proxy_use_gist ?? "1") !== "0");
    setProxyUseResources((settings.proxy_use_resources ?? "0") === "1");
    setSysProxyInfo(sysProxy);
    setReminders(rules);
    setResStatus(rstat);
  }, []);

  useEffect(() => {
    void loadExtra();
  }, [loadExtra]);

  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<GistBackupResultDto>("backup:completed", (ev) => {
      setGistId(ev.payload.gist_id);
      setGistHtmlUrl(ev.payload.html_url);
      setGistLastAt(ev.payload.backed_up_at);
      setGistErr(null);
      setGistMsg(`后台自动备份完成（${ev.payload.summary}）`);
      toast.success("后台 Gist 自动备份已完成");
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  const handleSaveGoal = async () => {
    const parsed = Math.max(5, Math.min(200, Number(goalInput) || 20));
    setGoalInput(String(parsed));
    await onChangeDailyGoal(parsed);
    toast.success(`每日刷题目标已更新为 ${parsed} 题`);
  };

  const handleToggleCloseToTray = async (next: boolean) => {
    setCloseToTray(next);
    await api.setSetting("close_to_tray", next ? "1" : "0");
    toast.info(next ? `已开启关闭窗口最小化到${TRAY_NAME}` : "关闭窗口将直接退出程序");
  };

  const handleToggleAutostart = async (next: boolean) => {
    if (autostartBusy) return;
    setAutostartBusy(true);
    try {
      const actual = await api.setAutostartEnabled(next);
      setAutostartEnabled(actual);
      toast.success(actual ? `已开启 ${OS_NAME} 开机自启` : "已关闭开机自启");
    } catch (e) {
      toast.error(String(e));
    } finally {
      setAutostartBusy(false);
    }
  };

  const handleToggleMuteAfterGoal = async (next: boolean) => {
    setMuteAfterGoal(next);
    await api.setSetting("mute_after_goal", next ? "1" : "0");
    toast.info(next ? "今日达标后将自动免打扰" : "达标后仍按定时规则提醒");
  };

  const handleTogglePart = (part: number) => {
    setSelectedParts((prev) => {
      if (prev.includes(part)) {
        if (prev.length <= 1) return prev;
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
    toast.success("AI 接口配置已保存");
  };

  const handleTestAi = async () => {
    setAiTesting(true);
    setAiStatus(null);
    try {
      await Promise.all([
        api.setSetting("ai_base_url", aiBaseUrl.trim()),
        api.setSetting("ai_api_key", aiApiKey.trim()),
        api.setSetting("ai_model", aiModel.trim()),
      ]);
      const msg = await api.testAiConnection();
      setAiStatus(msg);
      toast.success(msg);
    } catch (e) {
      setAiStatus(String(e));
      toast.error(String(e));
    } finally {
      setAiTesting(false);
    }
  };

  const handleSaveProxyConfig = async (overrideMode?: ProxyMode, silent = false) => {
    const mode = overrideMode ?? proxyMode;
    await Promise.all([
      api.setSetting("proxy_mode", mode),
      api.setSetting("proxy_url", proxyUrl.trim()),
      api.setSetting("proxy_no_proxy", proxyNoProxy.trim()),
      api.setSetting("proxy_use_ai", proxyUseAi ? "1" : "0"),
      api.setSetting("proxy_use_gist", proxyUseGist ? "1" : "0"),
      api.setSetting("proxy_use_resources", proxyUseResources ? "1" : "0"),
    ]);
    setProxyErr(null);
    if (!silent) {
      setProxyMsg("网络代理配置已保存至本机 data/user.db");
      toast.success("网络代理配置已保存");
    }
  };

  const handleChangeProxyMode = async (next: ProxyMode) => {
    setProxyMode(next);
    setProxyMsg(null);
    setProxyErr(null);
    await api.setSetting("proxy_mode", next);
    if (next === "system") {
      const info = await api.getSystemProxyInfo().catch(() => null);
      if (info) setSysProxyInfo(info);
    }
    const label =
      next === "system" ? "使用系统代理" : next === "custom" ? "自定义代理" : "关闭代理（全局直连）";
    toast.info(`已切换为：${label}`);
  };

  const handleRefreshSystemProxy = async () => {
    setProxyRefreshing(true);
    try {
      const info = await api.getSystemProxyInfo();
      setSysProxyInfo(info);
      toast.info(info.detected ? `已检测到系统代理：${info.summary}` : "当前未检测到系统代理");
    } catch (e) {
      toast.error(String(e));
    } finally {
      setProxyRefreshing(false);
    }
  };

  const handleTestProxy = async () => {
    setProxyTesting(true);
    setProxyMsg(null);
    setProxyErr(null);
    try {
      await handleSaveProxyConfig(undefined, true);
      const res = await api.testProxyConnection();
      setProxyMsg(res.message);
      toast.success(res.message);
    } catch (e) {
      setProxyErr(String(e));
      toast.error(String(e));
    } finally {
      setProxyTesting(false);
    }
  };

  const handleToggleProxyFeature = async (
    feature: "ai" | "gist" | "resources",
    next: boolean
  ) => {
    const key =
      feature === "ai"
        ? "proxy_use_ai"
        : feature === "gist"
          ? "proxy_use_gist"
          : "proxy_use_resources";
    const name =
      feature === "ai"
        ? "AI 私教模型"
        : feature === "gist"
          ? "Git / Gist 同步"
          : "在线素材包下载";
    if (feature === "ai") setProxyUseAi(next);
    if (feature === "gist") setProxyUseGist(next);
    if (feature === "resources") setProxyUseResources(next);
    await api.setSetting(key, next ? "1" : "0");
    toast.info(next ? `${name}已启用网络代理` : `${name}已切换为强制直连`);
  };

  const proxyBadgeText =
    proxyMode === "off"
      ? "全局已关闭"
      : proxyMode === "system"
        ? sysProxyInfo?.detected
          ? "系统代理"
          : "系统代理（未检测到）"
        : proxyUrl.trim()
          ? "自定义代理"
          : "自定义代理（未填地址）";

  const handleSaveGistConfig = async (overrideAuto?: boolean, silent = false) => {
    const parsedMin = Math.max(5, Math.min(1440, Math.round(Number(gistIntervalInput) || 30)));
    setGistIntervalInput(String(parsedMin));
    const nextAuto = overrideAuto ?? gistAutoBackup;
    await Promise.all([
      api.setSetting("gist_token", gistToken.trim()),
      api.setSetting("gist_id", gistId.trim()),
      api.setSetting("gist_auto_backup", nextAuto ? "1" : "0"),
      api.setSetting("gist_auto_interval_min", String(parsedMin)),
    ]);
    setGistErr(null);
    if (!silent) {
      setGistMsg("Gist 备份配置已保存至本地 data/user.db");
      toast.success("Gist 备份配置已保存");
    }
  };

  const handleToggleGistAuto = async (next: boolean) => {
    setGistAutoBackup(next);
    await handleSaveGistConfig(next, true);
    toast.info(next ? "已开启定时增量自动备份" : "已关闭定时自动备份");
  };

  const handleTestGist = async () => {
    setGistBusy("test");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig(undefined, true);
      const msg = await api.testGistConnection();
      setGistMsg(msg);
      toast.success(msg);
    } catch (e) {
      setGistErr(String(e));
      toast.error(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleBackupNow = async () => {
    setGistBusy("backup");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig(undefined, true);
      const res = await api.backupToGist(true);
      setGistId(res.gist_id);
      setGistHtmlUrl(res.html_url);
      setGistLastAt(res.backed_up_at);
      setGistMsg(`备份成功：${res.summary}`);
      toast.success(`备份成功：${res.summary}`);
    } catch (e) {
      setGistErr(String(e));
      toast.error(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleConfirmRestoreGist = async () => {
    setRestoreConfirmOpen(false);
    setGistBusy("restore");
    setGistMsg(null);
    setGistErr(null);
    try {
      await handleSaveGistConfig(undefined, true);
      const res = await api.restoreFromGist();
      setGistId(res.gist_id);
      await Promise.all([loadExtra(), onResourcesImported()]);
      setGistMsg(`恢复成功（快照时间 ${res.exported_at}）：${res.summary}`);
      toast.success("学习记录已从 GitHub Gist 恢复");
    } catch (e) {
      setGistErr(String(e));
      toast.error(String(e));
    } finally {
      setGistBusy(null);
    }
  };

  const handleAddReminder = async () => {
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
      toast.success("已添加定时提醒规则");
    } catch (e) {
      toast.error(`添加失败：${String(e)}`);
    }
  };

  const handleTestPopup = async () => {
    try {
      await api.testReminderPopup();
      toast.success("已在屏幕右下角弹出提醒卡片");
    } catch (e) {
      toast.error(`弹窗失败：${String(e)}`);
    }
  };

  const handleImportResources = async () => {
    setResMsg(null);
    setResImporting(true);
    try {
      const chosen = await api.pickResourcesZip();
      if (!chosen) return;
      setResMsg("正在校验并覆盖素材包，请稍候…");
      const next = await api.importResourcesZip(chosen);
      setResStatus(next);
      await onResourcesImported();
      const okMsg = `导入成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}`;
      setResMsg(okMsg);
      toast.success("离线素材包导入覆盖完成");
    } catch (e) {
      setResMsg(`导入失败：${String(e)}`);
      toast.error(String(e));
    } finally {
      setResImporting(false);
    }
  };

  const handleScanInbox = async () => {
    try {
      const list = await api.listInboxZips();
      setInboxZips(list);
      if (list.length === 0) {
        toast.info("暂未在 TOEIC Go 文件夹中发现 .zip 素材包");
      }
    } catch (e) {
      toast.error(String(e));
    }
  };

  const handleImportZipPath = async (zipPath: string) => {
    setResMsg("正在校验并覆盖素材包，请稍候…");
    setResImporting(true);
    try {
      const next = await api.importResourcesZip(zipPath);
      setResStatus(next);
      await onResourcesImported();
      setResMsg(
        `导入成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}`
      );
      toast.success("离线素材包导入覆盖完成");
    } catch (e) {
      setResMsg(`导入失败：${String(e)}`);
      toast.error(String(e));
    } finally {
      setResImporting(false);
    }
  };

  const handleImportFromUrl = async () => {
    if (!resUrl.trim()) return;
    setResMsg("正在下载并校验素材包，请保持 App 在前台…");
    setResImporting(true);
    try {
      const next = await api.importResourcesFromUrl(resUrl.trim());
      setResStatus(next);
      await onResourcesImported();
      setResMsg(
        `导入成功（${next.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}）：${next.question_count} 题 · ${next.guide_count} 篇手册 · ${next.image_count} 张配图${next.audio_count > 0 ? ` · ${next.audio_count} 段音频` : ""}`
      );
      toast.success("离线素材包下载导入完成");
    } catch (e) {
      setResMsg(`导入失败：${String(e)}`);
      toast.error(String(e));
    } finally {
      setResImporting(false);
    }
  };

  const navSections: { id: SettingsSection; label: string; desc: string; icon: typeof Bell }[] = [
    ...(!isIOS
      ? [{ id: "reminders" as SettingsSection, label: "定时促学", desc: "自启 · 托盘 · 混合出题", icon: Bell }]
      : []),
    { id: "audio", label: "听力与朗读", desc: "闪卡播音 · 倍速 · 科目", icon: Volume2 },
    { id: "ai", label: "AI 私教接口", desc: "OpenAI 兼容流式讲解", icon: Sparkles },
    { id: "sync", label: "云备份与素材", desc: "Git Gist · 素材包导入", icon: GitBranch },
    { id: "network", label: "网络代理", desc: "系统代理 · 自定义 · 分功能", icon: Globe },
    { id: "general", label: "常规与外观", desc: "目标 · 主题 · 页图滤镜", icon: SlidersHorizontal },
  ];

  return (
    <div className={isMobile ? "flex h-full flex-col overflow-hidden" : "flex h-full overflow-hidden"}>
      {/* Left Settings Category Rail (Desktop) / Top Scrollable Tabs (Mobile) */}
      {isMobile ? (
        <div className="glass-chrome flex shrink-0 gap-1.5 overflow-x-auto border-b border-[var(--border-subtle)] px-3 py-2.5">
          {navSections.map((item) => {
            const Icon = item.icon;
            const active = section === item.id;
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => setSection(item.id)}
                style={{
                  backgroundColor: active ? "var(--accent-bg)" : "var(--bg-surface)",
                  color: active ? "var(--accent-fg)" : "var(--text-secondary)",
                  borderColor: active ? "var(--accent-bg)" : "var(--border-subtle)",
                }}
                className="btn-press flex shrink-0 items-center gap-1.5 rounded-lg border px-3 py-1.5 text-[12.5px] font-medium"
              >
                <Icon size={13.5} />
                <span>{item.label}</span>
              </button>
            );
          })}
        </div>
      ) : (
        <aside className="glass-chrome w-56 shrink-0 border-r border-[var(--border-subtle)] px-4 py-6">
          <div className="px-2 pb-4">
            <h1 className="text-[18px] font-semibold tracking-tight">设置中心</h1>
            <p className="mt-1 text-[11.5px] leading-relaxed text-[var(--text-muted)]">
              配置保存在本地 data/user.db
            </p>
          </div>
          <nav className="space-y-1">
            {navSections.map((item) => {
              const Icon = item.icon;
              const active = section === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setSection(item.id)}
                  style={{
                    backgroundColor: active ? "var(--bg-elevated)" : "transparent",
                    borderColor: active ? "var(--border-strong)" : "transparent",
                    color: active ? "var(--text-primary)" : "var(--text-secondary)",
                  }}
                  className="btn-press flex w-full items-start gap-2.5 rounded-xl border px-3 py-2.5 text-left hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                >
                  <Icon size={15} strokeWidth={1.7} className="mt-0.5 shrink-0" />
                  <div className="min-w-0">
                    <div className="text-[13px] font-medium leading-tight">{item.label}</div>
                    <div className="mt-0.5 truncate text-[11px] text-[var(--text-muted)]">
                      {item.desc}
                    </div>
                  </div>
                </button>
              );
            })}
          </nav>
        </aside>
      )}

      {/* Right Focused Panel */}
      <div className="flex-1 overflow-y-auto px-4 py-4 sm:px-8 sm:py-7">
        <div key={section} className="animate-fade-up mx-auto max-w-2xl space-y-5 pb-10">
          {/* 1. Reminders & Startup */}
          {section === "reminders" && (
            <>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-[17px] font-semibold tracking-tight">
                    定时促学提醒与开机自启
                  </h2>
                  <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                    最小化至{TRAY_NAME}后，按规则在屏幕右下角弹出微任务卡片
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => void handleTestPopup()}
                  className="btn-press rounded-lg border border-[var(--border-strong)] bg-[var(--bg-elevated)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--accent-bg)] hover:text-[var(--accent-fg)]"
                >
                  立即测试弹窗效果
                </button>
              </div>

              {/* System behavior switches */}
              <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">开机自动启动</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      随 {OS_NAME} 登录启动；配合「最小化到{TRAY_NAME}」开机后静默驻留后台
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={autostartEnabled}
                    disabled={autostartBusy}
                    onChange={(v) => void handleToggleAutostart(v)}
                    label="开机自动启动"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">关闭主窗口时最小化到{TRAY_NAME}</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      主窗口打开（含刷题/模考中）自动静默，仅在后台驻留或最小化态触发提醒
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={closeToTray}
                    onChange={(v) => void handleToggleCloseToTray(v)}
                    label={`关闭主窗口时最小化到${TRAY_NAME}`}
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="flex flex-wrap items-center gap-2 text-[13.5px] font-medium">
                      <span>今日达标后自动免打扰</span>
                      {muteAfterGoal && overview && overview.today_done >= overview.daily_goal && (
                        <span className="font-mono-num rounded bg-[var(--guess-bg)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--guess-fg)]">
                          已达标 ({overview.today_done}/{overview.daily_goal}) · 静默中
                        </span>
                      )}
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      达成每日刷题目标后当日不再弹窗；关闭后达标仍按规则继续提醒
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={muteAfterGoal}
                    onChange={(v) => void handleToggleMuteAfterGoal(v)}
                    label="今日达标后自动免打扰"
                  />
                </div>
              </div>

              {/* Add rule card */}
              <div className="surface-card space-y-3.5 rounded-xl p-4">
                <div className="flex flex-wrap items-center gap-2.5 text-[12.5px]">
                  <SegmentedControl
                    value={ruleType}
                    onChange={setRuleType}
                    options={[
                      { value: "interval", label: "每隔 X 分钟" },
                      { value: "daily", label: "每天定点" },
                    ]}
                  />

                  {ruleType === "interval" ? (
                    <div className="flex items-center gap-1.5">
                      <input
                        type="number"
                        min={1}
                        max={720}
                        value={intervalMinInput}
                        onChange={(e) => setIntervalMinInput(e.target.value)}
                        className="font-mono-num w-16 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-center outline-none focus:border-[var(--border-strong)]"
                      />
                      <span className="text-[var(--text-secondary)]">分钟</span>
                    </div>
                  ) : (
                    <input
                      type="time"
                      value={timeHhmm}
                      onChange={(e) => setTimeHhmm(e.target.value)}
                      className="font-mono-num rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1 outline-none focus:border-[var(--border-strong)]"
                    />
                  )}

                  <div className="flex items-center gap-1.5">
                    <input
                      type="number"
                      min={1}
                      max={30}
                      value={qCountInput}
                      onChange={(e) => setQCountInput(e.target.value)}
                      className="font-mono-num w-14 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2 py-1 text-center outline-none focus:border-[var(--border-strong)]"
                    />
                    <span className="text-[var(--text-secondary)]">题</span>
                  </div>

                  <CustomCheckbox
                    checked={preferWrong}
                    onChange={setPreferWrong}
                    label="优先错题"
                  />

                  <button
                    type="button"
                    onClick={() => void handleAddReminder()}
                    style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                    className="btn-press ml-auto flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold"
                  >
                    <Plus size={13} />
                    <span>添加规则</span>
                  </button>
                </div>

                {/* Multi-select Part chips */}
                <div className="space-y-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="flex flex-wrap items-center justify-between gap-2 text-[11.5px] text-[var(--text-muted)]">
                    <span>
                      出题范围（可多选均衡混合 · 已选{" "}
                      {selectedParts.filter((p) => resStatus?.has_listening || p >= 5).length} 项）
                    </span>
                    <div className="flex items-center gap-1">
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
                            backgroundColor: active ? "var(--accent-bg)" : "var(--bg-canvas)",
                            color: active ? "var(--accent-fg)" : "var(--text-secondary)",
                            borderColor: active ? "var(--accent-bg)" : "var(--border-subtle)",
                          }}
                          className="btn-press flex items-center gap-1 rounded-lg border px-2.5 py-1 text-[12px] font-medium hover:border-[var(--border-strong)]"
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

              {/* Active rule list */}
              {reminders.length === 0 ? (
                <div className="surface-card rounded-xl py-8 text-center text-[12.5px] text-[var(--text-muted)]">
                  尚未添加定时提醒规则，可在上方组合任意 Part 创建
                </div>
              ) : (
                <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                  {reminders.map((r) => {
                    const partDisplay = formatRuleParts(r);
                    return (
                      <div
                        key={r.id}
                        className="flex items-center justify-between gap-3 px-4 py-3 text-[13px]"
                      >
                        <div className="flex flex-wrap items-center gap-2">
                          <span className="font-mono-num font-semibold">
                            {r.type === "interval"
                              ? `每 ${r.interval_minutes} 分钟`
                              : `每天 ${r.time_hhmm}`}
                          </span>
                          <span title={partDisplay.title} className="text-[var(--text-secondary)]">
                            · 做 {r.question_count} 题 {partDisplay.text}
                          </span>
                          {r.prefer_wrong && (
                            <span className="rounded bg-[var(--guess-bg)] px-1.5 py-0.5 text-[11px] text-[var(--guess-fg)]">
                              优先错题
                            </span>
                          )}
                        </div>
                        <div className="flex items-center gap-3">
                          <ToggleSwitch
                            checked={r.enabled}
                            onChange={(next) =>
                              void api.toggleReminder(r.id, next).then(loadExtra)
                            }
                            label="启用该规则"
                          />
                          <button
                            type="button"
                            onClick={() => void api.deleteReminder(r.id).then(loadExtra)}
                            title="删除规则"
                            className="flex h-7 w-7 items-center justify-center rounded-md text-[var(--text-muted)] hover:bg-[var(--bg-subtle)] hover:text-[var(--wrong-fg)]"
                          >
                            <Trash2 size={13} />
                          </button>
                        </div>
                      </div>
                    );
                  })}
                </div>
              )}
            </>
          )}

          {/* 2. Audio & Pronounce */}
          {section === "audio" && (
            <>
              <div>
                <h2 className="text-[17px] font-semibold tracking-tight">听力与单词自动播音</h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  管理闪卡复习、划词弹窗发音以及听力真题播放偏好
                </p>
              </div>

              <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">单词闪卡复习自动播音</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      陌生词闪卡与核心词闪卡切到新词时自动朗读美音发音（默认开启）
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={flashcardAutoPronounce}
                    onChange={(v) => {
                      onChangeFlashcardAutoPronounce(v);
                      toast.info(v ? "已开启闪卡自动播音" : "已关闭闪卡自动播音");
                    }}
                    label="单词闪卡复习自动播音"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">划词选卡自动播音</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      在题干、解析、手册或笔记中鼠标划词弹出释义卡片时自动朗读发音（默认开启）
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={wordSelectAutoPronounce}
                    onChange={(v) => {
                      onChangeWordSelectAutoPronounce(v);
                      toast.info(v ? "已开启划词自动播音" : "已关闭划词自动播音");
                    }}
                    label="划词选卡自动播音"
                  />
                </div>
              </div>

              {resStatus?.has_listening && (
                <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                  <div className="flex items-center gap-2 px-4 py-3 text-[13px] font-medium text-[var(--text-secondary)]">
                    <Headphones size={14} />
                    <span>听力真题练习偏好</span>
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium">工作台与模考科目范围</div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        可随时切为「仅阅读」隐藏听力入口，不影响已安装的完整素材包
                      </div>
                    </div>
                    <SegmentedControl
                      value={studyScope}
                      onChange={(s) => void onChangeStudyScope(s)}
                      options={[
                        { value: "all", label: "听力+阅读" },
                        { value: "reading_only", label: "仅阅读" },
                      ]}
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium">切换听力题自动播音</div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        听力默认隐藏原文；刷题中按 T 或点击「显示原文并再朗诵一遍」重播
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={audioAutoPlay}
                      onChange={onChangeAudioAutoPlay}
                      label="切换听力题自动播音"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium">听力答错盲听重听再选（精听模式）</div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        答错时不直接剧透正确答案，可点击「重听再选」反复盲听或随时「手动揭晓答案」
                      </div>
                    </div>
                    <ToggleSwitch
                      checked={listeningBlindRetry}
                      onChange={(v) => {
                        onChangeListeningBlindRetry(v);
                        toast.info(v ? "已开启听力答错重听再选" : "已切换为答错立即揭晓答案");
                      }}
                      label="听力答错盲听重听再选"
                    />
                  </div>

                  <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-3.5">
                    <div>
                      <div className="text-[13.5px] font-medium">默认播放语速</div>
                      <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                        日常推荐 1.25x 提速训练，练题时也可随时点击倍速或按 [ / ] 调整
                      </div>
                    </div>
                    <SegmentedControl
                      size="sm"
                      value={audioRate}
                      onChange={onChangeAudioRate}
                      options={[
                        { value: 0.8, label: "0.8x" },
                        { value: 1.0, label: "1.0x" },
                        { value: 1.15, label: "1.15x" },
                        { value: 1.25, label: "1.25x" },
                        { value: 1.5, label: "1.5x" },
                      ]}
                    />
                  </div>
                </div>
              )}
            </>
          )}

          {/* 3. AI Explain Config */}
          {section === "ai" && (
            <>
              <div>
                <h2 className="text-[17px] font-semibold tracking-tight">AI 私教接口配置</h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  OpenAI 兼容接口，Rust 侧流式直连无 CORS；同时驱动逐题讲解、划词教学与闪卡精讲
                </p>
              </div>

              <div className="surface-card space-y-4 rounded-xl p-5">
                <div className="grid grid-cols-1 gap-3.5 text-[13px]">
                  <div>
                    <label className="text-[12px] text-[var(--text-muted)]">
                      API Base URL（如 https://api.deepseek.com/v1 / OpenAI / OpenRouter / 本地 Ollama）
                    </label>
                    <input
                      value={aiBaseUrl}
                      onChange={(e) => setAiBaseUrl(e.target.value)}
                      placeholder="https://api.deepseek.com/v1"
                      className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div className="grid grid-cols-1 gap-3.5 sm:grid-cols-2">
                    <div>
                      <label className="text-[12px] text-[var(--text-muted)]">API Key</label>
                      <input
                        type="password"
                        value={aiApiKey}
                        onChange={(e) => setAiApiKey(e.target.value)}
                        placeholder="sk-..."
                        className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                    <div>
                      <label className="text-[12px] text-[var(--text-muted)]">模型名称</label>
                      <input
                        value={aiModel}
                        onChange={(e) => setAiModel(e.target.value)}
                        placeholder="deepseek-chat / gpt-4o-mini"
                        className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                      />
                    </div>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span>AI 请求使用网络代理</span>
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--text-secondary)]">
                        {proxyBadgeText}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      关闭即强制直连；使用国内模型接口或本地 Ollama 时建议关闭
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSection("network")}
                      className="rounded-md px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                    >
                      代理设置
                    </button>
                    <ToggleSwitch
                      checked={proxyUseAi}
                      onChange={(v) => void handleToggleProxyFeature("ai", v)}
                      label="AI 请求使用网络代理"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5">
                  <div className="text-[12px] text-[var(--text-secondary)]">
                    {aiStatus ?? "未配置 AI 不影响任何离线刷题、听力、词典与模考功能"}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={aiTesting}
                      onClick={() => void handleTestAi()}
                      className="btn-press rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                    >
                      {aiTesting ? "测试中…" : "测试连接"}
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveAi()}
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      className="btn-press flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold"
                    >
                      <Save size={13} />
                      <span>保存配置</span>
                    </button>
                  </div>
                </div>
              </div>
            </>
          )}

          {/* 4. Gist Cloud Auto-Backup & Offline Resource Pack */}
          {section === "sync" && (
            <>
              <div>
                <h2 className="text-[17px] font-semibold tracking-tight">云端备份与离线素材包</h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  通过 GitHub Gist（私密 Git 仓库）自动增量同步学习记录，或热切换听力/阅读素材包
                </p>
              </div>

              {/* Git / Gist Backup Card */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[14px] font-semibold">
                    <GitBranch size={15} />
                    <span>Git 学习记录自动备份（GitHub Gist · toeic-go-backup）</span>
                  </div>
                  {gistLastAt && (
                    <span className="font-mono-num text-[11.5px] text-[var(--text-muted)]">
                      上次备份：{gistLastAt.replace("T", " ")}
                    </span>
                  )}
                </div>

                <p className="text-[12px] leading-relaxed text-[var(--text-secondary)]">
                  默认创建 <span className="font-medium text-[var(--text-primary)]">私密 Gist</span>{" "}
                  保留完整 Git 版本历史；AI API Key 与 GitHub Token 仅存本地绝不上传。换机恢复时留空 Gist ID 即可自动查找。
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
                      className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                  <div>
                    <label className="text-[12px] text-[var(--text-muted)]">
                      Gist ID（留空则首次备份自动创建）
                    </label>
                    <input
                      value={gistId}
                      onChange={(e) => setGistId(e.target.value)}
                      placeholder="自动生成或填入已有 Gist ID"
                      className="font-mono-num mt-1.5 w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
                  <div>
                    <div className="font-medium">定时增量自动备份</div>
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      仅检测到数据变动时推送新版本，无变动自动跳过
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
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
                    <ToggleSwitch
                      checked={gistAutoBackup}
                      onChange={(v) => void handleToggleGistAuto(v)}
                      label="定时增量自动备份"
                    />
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[13px]">
                  <div className="min-w-0">
                    <div className="flex flex-wrap items-center gap-2 font-medium">
                      <span>Git 同步使用网络代理</span>
                      <span className="rounded bg-[var(--bg-subtle)] px-1.5 py-0.5 text-[11px] font-normal text-[var(--text-secondary)]">
                        {proxyBadgeText}
                      </span>
                    </div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      作用于连接校验、手动/定时备份与云端恢复；与 AI 模型代理开关相互独立
                    </div>
                  </div>
                  <div className="flex items-center gap-2.5">
                    <button
                      type="button"
                      onClick={() => setSection("network")}
                      className="rounded-md px-2 py-1 text-[11.5px] text-[var(--text-secondary)] hover:bg-[var(--bg-surface)] hover:text-[var(--text-primary)]"
                    >
                      代理设置
                    </button>
                    <ToggleSwitch
                      checked={proxyUseGist}
                      onChange={(v) => void handleToggleProxyFeature("gist", v)}
                      label="Git 同步使用网络代理"
                    />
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

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3">
                  <div className="text-[12px] text-[var(--correct-fg)]">
                    {gistMsg ?? (
                      <span className="text-[var(--text-muted)]">
                        恢复前自动在 data/ 下生成 .bak 安全副本
                      </span>
                    )}
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <button
                      type="button"
                      disabled={gistBusy !== null}
                      onClick={() => void handleTestGist()}
                      className="btn-press rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                    >
                      {gistBusy === "test" ? "校验中…" : "测试连接"}
                    </button>
                    <button
                      type="button"
                      disabled={gistBusy !== null}
                      onClick={() => void handleSaveGistConfig()}
                      className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] px-3 py-1.5 text-[12px] font-medium hover:border-[var(--border-strong)] disabled:opacity-50"
                    >
                      <Save size={12} />
                      <span>保存</span>
                    </button>
                    <button
                      type="button"
                      disabled={gistBusy !== null}
                      onClick={() => setRestoreConfirmOpen(true)}
                      className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3 py-1.5 text-[12px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                    >
                      {gistBusy === "restore" ? (
                        <Loader2 size={12} className="animate-spin" />
                      ) : (
                        <Download size={12} />
                      )}
                      <span>{gistBusy === "restore" ? "恢复中…" : "从 Gist 恢复"}</span>
                    </button>
                    <button
                      type="button"
                      disabled={gistBusy !== null}
                      onClick={() => void handleBackupNow()}
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      className="btn-press flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-50"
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

              {/* Resource Pack Card */}
              <div className="surface-card space-y-3 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="flex items-center gap-2 text-[14px] font-semibold">
                    <FolderArchive size={15} />
                    <span>离线素材包管理</span>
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
                        className="rounded px-2 py-0.5 text-[11px] font-medium"
                      >
                        {resStatus.has_listening ? "听力+阅读完整包" : "仅阅读轻量包"}
                      </span>
                    )}
                  </div>
                  {!isIOS && (
                    <button
                      type="button"
                      disabled={resImporting}
                      onClick={() => void handleImportResources()}
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      className="btn-press flex items-center gap-1.5 rounded-lg px-3.5 py-1.5 text-[12px] font-semibold disabled:opacity-50"
                    >
                      {resImporting ? (
                        <Loader2 size={13} className="animate-spin" />
                      ) : (
                        <Upload size={13} />
                      )}
                      <span>{resImporting ? "导入覆盖中…" : "选择 zip 导入/切换"}</span>
                    </button>
                  )}
                </div>

                {isIOS && (
                  <div className="space-y-3 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] p-3.5">
                    <div className="flex items-center justify-between gap-2">
                      <span className="text-[12.5px] font-medium">
                        扫描「文件 → TOEIC Go」目录中的 .zip
                      </span>
                      <button
                        type="button"
                        disabled={resImporting}
                        onClick={() => void handleScanInbox()}
                        className="btn-press inline-flex items-center gap-1 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)]"
                      >
                        <RefreshCw size={12} />
                        <span>扫描</span>
                      </button>
                    </div>
                    {inboxZips.length > 0 && (
                      <div className="space-y-1.5">
                        {inboxZips.map((z) => (
                          <div
                            key={z.path}
                            className="flex items-center justify-between gap-2 rounded-lg border border-[var(--border-strong)] bg-[var(--bg-surface)] px-3 py-1.5"
                          >
                            <span className="truncate text-[12px] font-medium">{z.name}</span>
                            <button
                              type="button"
                              disabled={resImporting}
                              onClick={() => void handleImportZipPath(z.path)}
                              style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                              className="btn-press shrink-0 rounded-md px-2.5 py-1 text-[11.5px] font-semibold disabled:opacity-45"
                            >
                              覆盖导入
                            </button>
                          </div>
                        ))}
                      </div>
                    )}
                    <div className="flex flex-col gap-2 border-t border-[var(--border-subtle)] pt-2.5 sm:flex-row">
                      <div className="flex min-w-0 flex-1 items-center gap-1.5 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1.5">
                        <Globe size={13} className="shrink-0 text-[var(--text-muted)]" />
                        <input
                          type="url"
                          value={resUrl}
                          onChange={(e) => setResUrl(e.target.value)}
                          placeholder="输入局域网 / URL 直链下载素材包…"
                          className="min-w-0 flex-1 bg-transparent text-[12.5px] outline-none"
                        />
                      </div>
                      <button
                        type="button"
                        disabled={resImporting || !resUrl.trim()}
                        onClick={() => void handleImportFromUrl()}
                        style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                        className="btn-press flex shrink-0 items-center justify-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold disabled:opacity-45"
                      >
                        <Download size={12.5} />
                        <span>下载覆盖</span>
                      </button>
                    </div>
                  </div>
                )}

                {resStatus && (
                  <div className="font-mono-num rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-2.5 text-[12px] text-[var(--text-secondary)]">
                    当前已装载：共 {resStatus.question_count} 题
                    {resStatus.listening_count > 0
                      ? `（听力 ${resStatus.listening_count} + 阅读 ${resStatus.reading_count}）`
                      : `（仅阅读 ${resStatus.reading_count}）`}{" "}
                    · {resStatus.guide_count} 篇手册 · {resStatus.image_count} 张配图
                    {resStatus.audio_count > 0 ? ` · ${resStatus.audio_count} 段音频` : ""}
                  </div>
                )}

                {resMsg && (
                  <div className="text-[12px] text-[var(--correct-fg)]">{resMsg}</div>
                )}

                {overview && (
                  <div className="flex items-start gap-2 pt-1 text-[11.5px] text-[var(--text-muted)]">
                    <FolderOpen size={13} className="mt-0.5 shrink-0" />
                    <span className="font-mono-num break-all">
                      便携根目录：{overview.portable_root} · 个人库：{overview.data_dir}
                    </span>
                  </div>
                )}
              </div>
            </>
          )}

          {/* 5. Network Proxy */}
          {section === "network" && (
            <>
              <div>
                <h2 className="text-[17px] font-semibold tracking-tight">网络代理</h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  支持自动跟随系统代理或手动配置 HTTP / SOCKS5 代理，并可按功能独立控制是否使用代理
                </p>
              </div>

              {/* Proxy server configuration card */}
              <div className="surface-card space-y-4 rounded-xl p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <div className="text-[14px] font-semibold">代理服务器模式</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      对下方开启了代理开关的功能生效；未开启开关的功能始终强制直连
                    </div>
                  </div>
                  <SegmentedControl
                    value={proxyMode}
                    onChange={(m) => void handleChangeProxyMode(m)}
                    options={[
                      { value: "system", label: "使用系统代理" },
                      { value: "custom", label: "自定义代理" },
                      { value: "off", label: "关闭代理" },
                    ]}
                  />
                </div>

                {proxyMode === "system" && (
                  <div className="rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3.5 py-3 text-[12.5px]">
                    <div className="flex flex-wrap items-center justify-between gap-2">
                      <div className="flex items-center gap-2 font-medium text-[var(--text-primary)]">
                        <span
                          className="h-2 w-2 rounded-full"
                          style={{
                            backgroundColor: sysProxyInfo?.detected
                              ? "var(--correct-fg)"
                              : "var(--text-muted)",
                          }}
                        />
                        <span>系统代理实时检测</span>
                      </div>
                      <button
                        type="button"
                        disabled={proxyRefreshing}
                        onClick={() => void handleRefreshSystemProxy()}
                        className="btn-press inline-flex items-center gap-1 rounded-md border border-[var(--border-subtle)] bg-[var(--bg-surface)] px-2.5 py-1 text-[11.5px] text-[var(--text-secondary)] hover:border-[var(--border-strong)] hover:text-[var(--text-primary)] disabled:opacity-50"
                      >
                        <RefreshCw size={11.5} className={proxyRefreshing ? "animate-spin" : ""} />
                        <span>刷新检测</span>
                      </button>
                    </div>
                    <div className="font-mono-num mt-1.5 break-all text-[12px] text-[var(--text-secondary)]">
                      {sysProxyInfo?.summary ?? "正在检测系统代理状态…"}
                    </div>
                    <div className="mt-1.5 text-[11.5px] text-[var(--text-muted)]">
                      {isIOS
                        ? "iOS 端优先读取系统环境变量；如需指定代理服务器建议切换至「自定义代理」。"
                        : `自动读取环境变量（HTTPS_PROXY / HTTP_PROXY / ALL_PROXY）及 ${OS_NAME} 系统网络代理配置。`}
                    </div>
                  </div>
                )}

                {proxyMode === "custom" && (
                  <div className="space-y-1.5 text-[13px]">
                    <label className="text-[12px] text-[var(--text-muted)]">
                      代理服务器地址（支持 http:// · https:// · socks5:// · socks5h://）
                    </label>
                    <input
                      value={proxyUrl}
                      onChange={(e) => setProxyUrl(e.target.value)}
                      placeholder="http://127.0.0.1:7890 或 socks5://127.0.0.1:7890"
                      className="font-mono-num w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                    />
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      如需认证可写成{" "}
                      <span className="font-mono-num">http://user:pass@127.0.0.1:7890</span>
                      ；省略协议头时默认按 HTTP 代理处理
                    </div>
                  </div>
                )}

                {proxyMode !== "off" && (
                  <div className="space-y-1.5 text-[13px]">
                    <label className="text-[12px] text-[var(--text-muted)]">
                      绕过代理列表（No Proxy，可选，逗号分隔）
                    </label>
                    <input
                      value={proxyNoProxy}
                      onChange={(e) => setProxyNoProxy(e.target.value)}
                      placeholder="localhost,127.0.0.1,192.168.0.0/16"
                      className="font-mono-num w-full rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 outline-none focus:border-[var(--border-strong)]"
                    />
                    <div className="text-[11.5px] text-[var(--text-muted)]">
                      匹配的域名、IP 或网段（如本地 Ollama 或局域网服务）将自动直连，不经过代理
                    </div>
                  </div>
                )}

                {proxyErr && (
                  <div className="rounded-lg border border-[var(--wrong-border)] bg-[var(--wrong-bg)] px-3 py-2 text-[12px] text-[var(--wrong-fg)]">
                    {proxyErr}
                  </div>
                )}

                <div className="flex flex-wrap items-center justify-between gap-2 border-t border-[var(--border-subtle)] pt-3.5">
                  <div className="text-[12px] text-[var(--correct-fg)]">
                    {proxyMsg ?? (
                      <span className="text-[var(--text-muted)]">
                        代理配置仅存本机 data/user.db，不会随 Gist 云备份上传
                      </span>
                    )}
                  </div>
                  <div className="flex items-center gap-2">
                    <button
                      type="button"
                      disabled={proxyTesting}
                      onClick={() => void handleTestProxy()}
                      className="btn-press flex items-center gap-1 rounded-lg border border-[var(--border-strong)] px-3.5 py-1.5 text-[12.5px] font-medium hover:bg-[var(--bg-elevated)] disabled:opacity-50"
                    >
                      {proxyTesting && <Loader2 size={12.5} className="animate-spin" />}
                      <span>{proxyTesting ? "测试中…" : "测试代理"}</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => void handleSaveProxyConfig()}
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      className="btn-press flex items-center gap-1 rounded-lg px-3.5 py-1.5 text-[12.5px] font-semibold"
                    >
                      <Save size={13} />
                      <span>保存配置</span>
                    </button>
                  </div>
                </div>
              </div>

              {/* Per-feature proxy switches */}
              <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                <div className="px-4 py-3.5">
                  <div className="text-[14px] font-semibold">按功能分开设置是否使用代理</div>
                  <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                    关闭对应开关后，该功能将强制直连（忽略系统代理与自定义代理）
                  </div>
                  {proxyMode === "off" && (
                    <div className="mt-2 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-3 py-2 text-[11.5px] text-[var(--text-secondary)]">
                      当前代理模式为「关闭代理」，所有功能均直连；切换到「使用系统代理」或「自定义代理」后以下独立开关立即生效。
                    </div>
                  )}
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">AI 私教模型</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      逐题 AI 讲解、划词词汇教学、闪卡精讲与 AI 连接测试（国内模型或本地 Ollama 建议关闭）
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={proxyUseAi}
                    onChange={(v) => void handleToggleProxyFeature("ai", v)}
                    label="AI 私教模型使用代理"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">Git / GitHub Gist 同步</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      学习记录手动备份、后台定时增量备份、换机恢复与 Token 连通性校验
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={proxyUseGist}
                    onChange={(v) => void handleToggleProxyFeature("gist", v)}
                    label="Git 同步使用代理"
                  />
                </div>

                <div className="flex items-center justify-between gap-4 px-4 py-3.5">
                  <div>
                    <div className="text-[13.5px] font-medium">在线素材包下载</div>
                    <div className="mt-0.5 text-[11.5px] text-[var(--text-muted)]">
                      通过 HTTP/HTTPS 直链下载离线素材包（局域网传输建议保持关闭）
                    </div>
                  </div>
                  <ToggleSwitch
                    checked={proxyUseResources}
                    onChange={(v) => void handleToggleProxyFeature("resources", v)}
                    label="在线素材包下载使用代理"
                  />
                </div>
              </div>
            </>
          )}

          {/* 6. General & Appearance */}
          {section === "general" && (
            <>
              <div>
                <h2 className="text-[17px] font-semibold tracking-tight">常规与外观</h2>
                <p className="mt-0.5 text-[12.5px] text-[var(--text-secondary)]">
                  每日刷题目标、护眼主题与原书扫描页图滤镜
                </p>
              </div>

              <div className="surface-card divide-y divide-[var(--border-subtle)] rounded-xl">
                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                  <div>
                    <div className="text-[13.5px] font-medium">每日刷题目标</div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      用于侧边栏进度条、统计看板及「今日达标自动免打扰」判定
                    </div>
                  </div>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min={5}
                      max={200}
                      value={goalInput}
                      onChange={(e) => setGoalInput(e.target.value)}
                      className="font-mono-num w-20 rounded-lg border border-[var(--border-subtle)] bg-[var(--bg-canvas)] px-2.5 py-1.5 text-center text-[13px] outline-none focus:border-[var(--border-strong)]"
                    />
                    <button
                      type="button"
                      onClick={() => void handleSaveGoal()}
                      style={{ backgroundColor: "var(--accent-bg)", color: "var(--accent-fg)" }}
                      className="btn-press flex items-center gap-1 rounded-lg px-3 py-1.5 text-[12px] font-semibold"
                    >
                      <Save size={12.5} />
                      <span>保存</span>
                    </button>
                  </div>
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                  <div>
                    <div className="text-[13.5px] font-medium">界面主题</div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      暗炭磨砂（默认暖炭玻璃） / 浅色磨砂（晨雾暖璃）
                    </div>
                  </div>
                  <SegmentedControl
                    value={theme}
                    onChange={onChangeTheme}
                    options={[
                      { value: "dark", label: "暗炭磨砂" },
                      { value: "light", label: "浅色磨砂" },
                    ]}
                  />
                </div>

                <div className="flex flex-wrap items-center justify-between gap-3 px-4 py-4">
                  <div>
                    <div className="text-[13.5px] font-medium">Part 6/7 原书页图默认滤镜</div>
                    <div className="mt-0.5 text-[12px] text-[var(--text-muted)]">
                      深色模式下推荐「暗色护眼」，无缝融合白底扫描页图
                    </div>
                  </div>
                  <SegmentedControl
                    value={pageImgFilter}
                    onChange={onChangePageImgFilter}
                    options={[
                      { value: "dark_invert", label: "暗色护眼" },
                      { value: "soft_dim", label: "柔光原图" },
                      { value: "original", label: "原色" },
                    ]}
                  />
                </div>
              </div>
            </>
          )}
        </div>
      </div>

      {/* Built-in dark/light ConfirmModal replacing window.confirm */}
      <ConfirmModal
        open={restoreConfirmOpen}
        title="确认从 GitHub Gist 恢复学习记录？"
        description="将使用云端 Gist 快照覆盖当前本地学习进度、错题本、生词库与笔记。恢复前会自动在 data/ 目录保留一份 .bak 安全备份，且不会覆盖你本地的 AI API Key 与 GitHub Token。"
        confirmText="确认恢复"
        cancelText="取消"
        busy={gistBusy === "restore"}
        onConfirm={() => void handleConfirmRestoreGist()}
        onCancel={() => setRestoreConfirmOpen(false)}
      />
    </div>
  );
}
