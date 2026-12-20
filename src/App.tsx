import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { CommandPalette } from "./components/CommandPalette";
import { MobileTabBar } from "./components/MobileTabBar";
import { ResourceSetupScreen } from "./components/ResourceSetupScreen";
import { Sidebar } from "./components/Sidebar";
import { TitleBar } from "./components/TitleBar";
import { ToastContainer, toast } from "./components/ui";
import { WordSelectionPopover } from "./components/WordSelectionPopover";
import { api } from "./lib/api";
import { useIsMobileLayout } from "./lib/platform";
import type {
  AppOverview,
  CategoryStat,
  MockAbortResultDto,
  MockReportDto,
  NavTab,
  PageImgFilter,
  ResourceStatusDto,
  StudyScope,
  TestProgress,
  ThemeMode,
} from "./lib/types";
import { GuidesPage } from "./pages/GuidesPage";
import { HomePage } from "./pages/HomePage";
import { MockExamPage } from "./pages/MockExamPage";
import { MockRunnerPage } from "./pages/MockRunnerPage";
import { NotesPage } from "./pages/NotesPage";
import { PracticePage } from "./pages/PracticePage";
import { ReminderPopupPage } from "./pages/ReminderPopupPage";
import { SettingsPage } from "./pages/SettingsPage";
import { StatsPage } from "./pages/StatsPage";
import { VocabBookPage } from "./pages/VocabBookPage";
import { WrongBookPage } from "./pages/WrongBookPage";

export default function App() {
  // Independent lightweight bottom-right reminder popup window route
  if (
    window.location.hash === "#/reminder-popup" ||
    Boolean((window as unknown as { __TOEIC_POPUP__?: boolean }).__TOEIC_POPUP__)
  ) {
    return <ReminderPopupPage />;
  }

  const isMobile = useIsMobileLayout();
  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [pageImgFilter, setPageImgFilter] = useState<PageImgFilter>("dark_invert");
  const [studyScope, setStudyScope] = useState<StudyScope>("all");
  const [audioAutoPlay, setAudioAutoPlay] = useState(true);
  const [audioRate, setAudioRate] = useState(1.0);
  const [listeningBlindRetry, setListeningBlindRetry] = useState(true);
  const [flashcardAutoPronounce, setFlashcardAutoPronounce] = useState(true);
  const [wordSelectAutoPronounce, setWordSelectAutoPronounce] = useState(true);

  const [resourceStatus, setResourceStatus] = useState<ResourceStatusDto | null>(null);
  const [overview, setOverview] = useState<AppOverview | null>(null);
  const [tests, setTests] = useState<TestProgress[]>([]);
  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeMockId, setActiveMockId] = useState<string | null>(null);
  const [activeQuestionCtx, setActiveQuestionCtx] = useState<{ id: string; stem: string } | null>(null);
  const [pendingMockReport, setPendingMockReport] = useState<MockReportDto | null>(null);
  const [pendingMockAbortResult, setPendingMockAbortResult] =
    useState<MockAbortResultDto | null>(null);
  const [cmdOpen, setCmdOpen] = useState(false);

  const showError = (err: unknown) => {
    toast.error(String(err));
  };

  const refreshData = useCallback(async () => {
    try {
      const [resStatus, settings] = await Promise.all([
        api.getResourceStatus(),
        api.getSettings(),
      ]);
      setResourceStatus(resStatus);
      const savedTheme = (settings.theme as ThemeMode) || "dark";
      setTheme(savedTheme);
      document.documentElement.setAttribute("data-theme", savedTheme);
      const savedFilter = (settings.page_img_filter as PageImgFilter) || "dark_invert";
      setPageImgFilter(savedFilter);
      const savedScope = (settings.study_scope as StudyScope) || "all";
      setStudyScope(savedScope === "reading_only" ? "reading_only" : "all");
      setAudioAutoPlay((settings.audio_autoplay ?? "1") !== "0");
      const parsedRate = Number(settings.audio_rate ?? "1.0");
      setAudioRate(Number.isFinite(parsedRate) && parsedRate >= 0.5 && parsedRate <= 2.0 ? parsedRate : 1.0);
      setListeningBlindRetry((settings.listening_blind_retry ?? "1") !== "0");
      setFlashcardAutoPronounce((settings.flashcard_auto_pronounce ?? "1") !== "0");
      setWordSelectAutoPronounce((settings.word_select_auto_pronounce ?? "1") !== "0");

      if (!resStatus.ready) {
        return;
      }

      const [ov, ts, cats] = await Promise.all([
        api.getAppOverview(),
        api.listTestsProgress(),
        api.listCategories(),
      ]);
      setOverview(ov);
      setTests(ts);
      setCategories(cats);
    } catch (e) {
      showError(e);
    }
  }, []);

  useEffect(() => {
    void refreshData();
  }, [refreshData]);

  // Sync busy state to Rust reminder scheduler (Do-Not-Disturb during practice/mock)
  useEffect(() => {
    void api.setActiveSessionBusy(Boolean(activeSessionId || activeMockId));
  }, [activeSessionId, activeMockId]);

  // Listen for reminder popup / tray quick-start open-session event
  useEffect(() => {
    let unlisten: (() => void) | undefined;
    void listen<string>("reminder:open-session", (ev) => {
      if (ev.payload) {
        setActiveMockId(null);
        setActiveSessionId(ev.payload);
      }
    }).then((fn) => {
      unlisten = fn;
    });
    return () => unlisten?.();
  }, []);

  // Global Ctrl+K Command Palette shortcut
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if ((e.ctrlKey || e.metaKey) && (e.key === "k" || e.key === "K")) {
        e.preventDefault();
        setCmdOpen((v) => !v);
      }
    };
    window.addEventListener("keydown", onKeyDown);
    return () => window.removeEventListener("keydown", onKeyDown);
  }, []);

  const handleChangeTheme = async (next: ThemeMode) => {
    setTheme(next);
    document.documentElement.setAttribute("data-theme", next);
    const nextFilter: PageImgFilter = next === "light" ? "original" : "dark_invert";
    setPageImgFilter(nextFilter);
    try {
      await api.setSetting("theme", next);
      await api.setSetting("page_img_filter", nextFilter);
    } catch {
      // ignore
    }
  };

  const handleChangeFilter = async (next: PageImgFilter) => {
    setPageImgFilter(next);
    try {
      await api.setSetting("page_img_filter", next);
    } catch {
      // ignore
    }
  };

  const handleChangeDailyGoal = async (goal: number) => {
    await api.setSetting("daily_goal", String(goal));
    await refreshData();
  };

  const handleChangeStudyScope = async (next: StudyScope) => {
    setStudyScope(next);
    try {
      await api.setSetting("study_scope", next);
    } catch {
      // ignore
    }
  };

  const handleChangeAudioAutoPlay = (next: boolean) => {
    setAudioAutoPlay(next);
    void api.setSetting("audio_autoplay", next ? "1" : "0").catch(() => {});
  };

  const handleChangeAudioRate = (next: number) => {
    setAudioRate(next);
    void api.setSetting("audio_rate", String(next)).catch(() => {});
  };

  const handleChangeListeningBlindRetry = (next: boolean) => {
    setListeningBlindRetry(next);
    void api.setSetting("listening_blind_retry", next ? "1" : "0").catch(() => {});
  };

  const handleChangeFlashcardAutoPronounce = (next: boolean) => {
    setFlashcardAutoPronounce(next);
    void api.setSetting("flashcard_auto_pronounce", next ? "1" : "0").catch(() => {});
  };

  const handleChangeWordSelectAutoPronounce = (next: boolean) => {
    setWordSelectAutoPronounce(next);
    void api.setSetting("word_select_auto_pronounce", next ? "1" : "0").catch(() => {});
  };

  const handleStartSet = async (
    testNo: number,
    part: number | null,
    onlyUnattempted: boolean,
    section?: "listening" | "reading" | "all" | null
  ) => {
    try {
      const sid = await api.startSetSession(testNo, part, onlyUnattempted, section);
      setActiveSessionId(sid);
    } catch (e) {
      showError(e);
    }
  };

  const handleStartDrill = async (
    part: number,
    category: string | null,
    count: number
  ) => {
    try {
      const sid = await api.startDrillSession(part, category, count);
      setActiveSessionId(sid);
    } catch (e) {
      showError(e);
    }
  };

  const handleStartWrongRetry = async (
    part: number | null,
    category: string | null,
    onlyReady: boolean
  ) => {
    try {
      const sid = await api.startWrongBookSession(part, category, onlyReady, 20);
      setActiveSessionId(sid);
    } catch (e) {
      showError(e);
    }
  };

  // First-run onboarding when standalone exe launches without resources/
  if (resourceStatus && !resourceStatus.ready) {
    return (
      <div className="app-glass-shell flex h-full w-full flex-col overflow-hidden text-[var(--text-primary)]">
        <TitleBar contextLabel="首次素材导入" showCommandTrigger={false} />
        <div className="min-h-0 flex-1">
          <ResourceSetupScreen status={resourceStatus} onImported={refreshData} />
        </div>
        <ToastContainer />
      </div>
    );
  }

  // Zen focus mode: Mock Exam Runner
  if (activeMockId) {
    return (
      <div className="app-glass-shell flex h-full w-full flex-col overflow-hidden text-[var(--text-primary)]">
        <TitleBar contextLabel="全真限时考场" showCommandTrigger={false} />
        <div className="min-h-0 flex-1">
          <WordSelectionPopover
            autoPronounce={wordSelectAutoPronounce}
            onAdded={() => void refreshData()}
          />
          <MockRunnerPage
            sessionId={activeMockId}
            pageImgFilter={pageImgFilter}
            onChangePageImgFilter={handleChangeFilter}
            onPausedExit={() => {
              setActiveMockId(null);
              setPendingMockAbortResult(null);
              setActiveTab("mock");
              void refreshData();
            }}
            onAbortedExit={(res) => {
              setActiveMockId(null);
              setPendingMockReport(null);
              if (res.answered_count > 0) {
                setPendingMockAbortResult(res);
              } else {
                setPendingMockAbortResult(null);
                toast.info("已强制退出模考，未记录任何成绩与进度");
              }
              setActiveTab("mock");
              void refreshData();
            }}
            onSubmitted={(rep) => {
              setActiveMockId(null);
              setPendingMockAbortResult(null);
              setPendingMockReport(rep);
              setActiveTab("mock");
              void refreshData();
            }}
          />
        </div>
        <ToastContainer />
      </div>
    );
  }

  const showListening = Boolean(resourceStatus?.has_listening) && studyScope !== "reading_only";

  const TAB_LABELS: Record<NavTab, string> = {
    home: showListening ? "听读备考工作台" : "阅读备考工作台",
    wrong_book: "错题库",
    vocab_book: "单词库",
    notes: "我的笔记",
    mock: "全真模考",
    stats: "统计看板",
    guides: "速查手册",
    settings: "设置中心",
  };

  // Zen focus mode: Practice / Wrong-Book Review
  if (activeSessionId) {
    return (
      <div className="app-glass-shell flex h-full w-full flex-col overflow-hidden text-[var(--text-primary)]">
        <TitleBar
          contextLabel="专注刷题模式"
          onOpenCommandPalette={() => setCmdOpen(true)}
        />
        <div className="min-h-0 flex-1">
          <WordSelectionPopover
            questionId={activeQuestionCtx?.id ?? null}
            fallbackContext={activeQuestionCtx?.stem ?? ""}
            autoPronounce={wordSelectAutoPronounce}
            onAdded={() => void refreshData()}
          />
          <PracticePage
            sessionId={activeSessionId}
            pageImgFilter={pageImgFilter}
            onChangePageImgFilter={handleChangeFilter}
            audioAutoPlay={audioAutoPlay}
            audioRate={audioRate}
            listeningBlindRetry={listeningBlindRetry}
            onChangeAudioAutoPlay={handleChangeAudioAutoPlay}
            onChangeAudioRate={handleChangeAudioRate}
            onChangeListeningBlindRetry={handleChangeListeningBlindRetry}
            onActiveQuestionChange={setActiveQuestionCtx}
            onExit={() => {
              setActiveSessionId(null);
              void refreshData();
            }}
            onQuickMore={async () => {
              await handleStartDrill(5, null, 5);
            }}
            onGoWrongBook={() => {
              setActiveSessionId(null);
              setActiveTab("wrong_book");
              void refreshData();
            }}
          />
        </div>
        <CommandPalette
          open={cmdOpen}
          onClose={() => setCmdOpen(false)}
          overview={overview}
          tests={tests}
          theme={theme}
          showListening={showListening}
          flashcardAutoPronounce={flashcardAutoPronounce}
          wordSelectAutoPronounce={wordSelectAutoPronounce}
          onSelectTab={(tab) => {
            setActiveSessionId(null);
            setActiveTab(tab);
          }}
          onOpenSession={(sid) => setActiveSessionId(sid)}
          onStartSet={handleStartSet}
          onStartDrill={handleStartDrill}
          onStartWrongReview={() => handleStartWrongRetry(null, null, false)}
          onToggleTheme={() => void handleChangeTheme(theme === "dark" ? "light" : "dark")}
          onToggleFlashcardAutoPronounce={() => {
            const next = !flashcardAutoPronounce;
            handleChangeFlashcardAutoPronounce(next);
            toast.info(next ? "已开启闪卡自动播音" : "已关闭闪卡自动播音");
          }}
          onToggleWordSelectAutoPronounce={() => {
            const next = !wordSelectAutoPronounce;
            handleChangeWordSelectAutoPronounce(next);
            toast.info(next ? "已开启划词自动播音" : "已关闭划词自动播音");
          }}
          onQuickGistBackup={async () => {
            try {
              toast.info("正在备份学习记录到 GitHub Gist…");
              const res = await api.backupToGist(true);
              toast.success(`Gist 备份完成：${res.summary}`);
            } catch (e) {
              toast.error(String(e));
            }
          }}
          onTestReminderPopup={async () => {
            try {
              await api.testReminderPopup();
              toast.success("已在右下角弹出提醒预览");
            } catch (e) {
              toast.error(String(e));
            }
          }}
          onQuitApp={() => void api.quitApp()}
        />
        <ToastContainer />
      </div>
    );
  }

  return (
    <div className="app-glass-shell flex h-full w-full flex-col overflow-hidden text-[var(--text-primary)]">
      <TitleBar
        contextLabel={TAB_LABELS[activeTab]}
        onOpenCommandPalette={() => setCmdOpen(true)}
      />
      <div className="flex min-h-0 flex-1 overflow-hidden">
        <WordSelectionPopover
          autoPronounce={wordSelectAutoPronounce}
          onAdded={() => void refreshData()}
        />
        {!isMobile && (
          <Sidebar
            activeTab={activeTab}
            onSelectTab={setActiveTab}
            collapsed={collapsed}
            onToggleCollapse={() => setCollapsed((c) => !c)}
            theme={theme}
            onToggleTheme={() => void handleChangeTheme(theme === "dark" ? "light" : "dark")}
            wrongCount={overview?.wrong_unmastered ?? 0}
            vocabCount={overview?.vocab_unmastered ?? 0}
            todayDone={overview?.today_done ?? 0}
            dailyGoal={overview?.daily_goal ?? 20}
            showListening={showListening}
          />
        )}

        <main className="relative min-w-0 flex-1 overflow-hidden">
          {activeTab === "home" && (
            <HomePage
              overview={overview}
              tests={tests}
              categories={categories}
              showListening={showListening}
              onStartSet={handleStartSet}
              onStartDrill={handleStartDrill}
              onOpenSession={(sid) => setActiveSessionId(sid)}
              onStartWrongReview={() => handleStartWrongRetry(null, null, false)}
            />
          )}

          {activeTab === "wrong_book" && (
            <WrongBookPage
              categories={categories}
              showListening={showListening}
              onStartRetry={handleStartWrongRetry}
              onMutated={() => void refreshData()}
            />
          )}

          {activeTab === "vocab_book" && (
            <VocabBookPage
              flashcardAutoPronounce={flashcardAutoPronounce}
              onChangeFlashcardAutoPronounce={handleChangeFlashcardAutoPronounce}
              onMutated={() => void refreshData()}
            />
          )}

          {activeTab === "notes" && <NotesPage />}

          {activeTab === "mock" && (
            <MockExamPage
              showListening={showListening}
              initialReport={pendingMockReport}
              initialAbortResult={pendingMockAbortResult}
              onClearInitialReport={() => setPendingMockReport(null)}
              onClearInitialAbortResult={() => setPendingMockAbortResult(null)}
              onOpenMockRunner={(sid) => setActiveMockId(sid)}
              onOpenReviewSession={(sid) => setActiveSessionId(sid)}
            />
          )}

          {activeTab === "stats" && (
            <StatsPage
              onDrillWeakCategory={(part, cat) => handleStartDrill(part, cat, 10)}
              onOpenMockReport={async (sid) => {
                const rep = await api.getMockReport(sid);
                setPendingMockReport(rep);
                setActiveTab("mock");
              }}
            />
          )}

          {activeTab === "guides" && <GuidesPage />}

          {activeTab === "settings" && (
            <SettingsPage
              overview={overview}
              theme={theme}
              pageImgFilter={pageImgFilter}
              dailyGoal={overview?.daily_goal ?? 20}
              studyScope={studyScope}
              audioAutoPlay={audioAutoPlay}
              audioRate={audioRate}
              listeningBlindRetry={listeningBlindRetry}
              flashcardAutoPronounce={flashcardAutoPronounce}
              wordSelectAutoPronounce={wordSelectAutoPronounce}
              onChangeTheme={handleChangeTheme}
              onChangePageImgFilter={handleChangeFilter}
              onChangeDailyGoal={handleChangeDailyGoal}
              onChangeStudyScope={handleChangeStudyScope}
              onChangeAudioAutoPlay={handleChangeAudioAutoPlay}
              onChangeAudioRate={handleChangeAudioRate}
              onChangeListeningBlindRetry={handleChangeListeningBlindRetry}
              onChangeFlashcardAutoPronounce={handleChangeFlashcardAutoPronounce}
              onChangeWordSelectAutoPronounce={handleChangeWordSelectAutoPronounce}
              onResourcesImported={refreshData}
            />
          )}
        </main>
      </div>

      {isMobile && (
        <MobileTabBar
          activeTab={activeTab}
          onSelectTab={setActiveTab}
          theme={theme}
          onToggleTheme={() => void handleChangeTheme(theme === "dark" ? "light" : "dark")}
          wrongCount={overview?.wrong_unmastered ?? 0}
          vocabCount={overview?.vocab_unmastered ?? 0}
          todayDone={overview?.today_done ?? 0}
          dailyGoal={overview?.daily_goal ?? 20}
          showListening={showListening}
        />
      )}

      <CommandPalette
        open={cmdOpen}
        onClose={() => setCmdOpen(false)}
        overview={overview}
        tests={tests}
        theme={theme}
        showListening={showListening}
        flashcardAutoPronounce={flashcardAutoPronounce}
        wordSelectAutoPronounce={wordSelectAutoPronounce}
        onSelectTab={setActiveTab}
        onOpenSession={(sid) => setActiveSessionId(sid)}
        onStartSet={handleStartSet}
        onStartDrill={handleStartDrill}
        onStartWrongReview={() => handleStartWrongRetry(null, null, false)}
        onToggleTheme={() => void handleChangeTheme(theme === "dark" ? "light" : "dark")}
        onToggleFlashcardAutoPronounce={() => {
          const next = !flashcardAutoPronounce;
          handleChangeFlashcardAutoPronounce(next);
          toast.info(next ? "已开启闪卡自动播音" : "已关闭闪卡自动播音");
        }}
        onToggleWordSelectAutoPronounce={() => {
          const next = !wordSelectAutoPronounce;
          handleChangeWordSelectAutoPronounce(next);
          toast.info(next ? "已开启划词自动播音" : "已关闭划词自动播音");
        }}
        onQuickGistBackup={async () => {
          try {
            toast.info("正在备份学习记录到 GitHub Gist…");
            const res = await api.backupToGist(true);
            toast.success(`Gist 备份完成：${res.summary}`);
          } catch (e) {
            toast.error(String(e));
          }
        }}
        onTestReminderPopup={async () => {
          try {
            await api.testReminderPopup();
            toast.success("已在右下角弹出提醒预览");
          } catch (e) {
            toast.error(String(e));
          }
        }}
        onQuitApp={() => void api.quitApp()}
      />
      <ToastContainer />
    </div>
  );
}
