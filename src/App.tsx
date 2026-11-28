import { useCallback, useEffect, useState } from "react";
import { listen } from "@tauri-apps/api/event";
import { ResourceSetupScreen } from "./components/ResourceSetupScreen";
import { Sidebar } from "./components/Sidebar";
import { WordSelectionPopover } from "./components/WordSelectionPopover";
import { api } from "./lib/api";
import type {
  AppOverview,
  CategoryStat,
  MockReportDto,
  NavTab,
  PageImgFilter,
  ResourceStatusDto,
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

  const [activeTab, setActiveTab] = useState<NavTab>("home");
  const [collapsed, setCollapsed] = useState(false);
  const [theme, setTheme] = useState<ThemeMode>("dark");
  const [pageImgFilter, setPageImgFilter] = useState<PageImgFilter>("dark_invert");

  const [resourceStatus, setResourceStatus] = useState<ResourceStatusDto | null>(null);
  const [overview, setOverview] = useState<AppOverview | null>(null);
  const [tests, setTests] = useState<TestProgress[]>([]);
  const [categories, setCategories] = useState<CategoryStat[]>([]);
  const [activeSessionId, setActiveSessionId] = useState<string | null>(null);
  const [activeMockId, setActiveMockId] = useState<string | null>(null);
  const [activeQuestionCtx, setActiveQuestionCtx] = useState<{ id: string; stem: string } | null>(null);
  const [pendingMockReport, setPendingMockReport] = useState<MockReportDto | null>(null);
  const [toastErr, setToastErr] = useState<string | null>(null);

  const showError = (err: unknown) => {
    setToastErr(String(err));
    window.setTimeout(() => setToastErr(null), 4000);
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

  const handleStartSet = async (
    testNo: number,
    part: number | null,
    onlyUnattempted: boolean
  ) => {
    try {
      const sid = await api.startSetSession(testNo, part, onlyUnattempted);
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
      <ResourceSetupScreen
        status={resourceStatus}
        onImported={refreshData}
      />
    );
  }

  // Zen focus mode: Mock Exam Runner
  if (activeMockId) {
    return (
      <div className="h-full w-full">
        <WordSelectionPopover onAdded={() => void refreshData()} />
        <MockRunnerPage
          sessionId={activeMockId}
          pageImgFilter={pageImgFilter}
          onChangePageImgFilter={handleChangeFilter}
          onPausedExit={() => {
            setActiveMockId(null);
            setActiveTab("mock");
            void refreshData();
          }}
          onSubmitted={(rep) => {
            setActiveMockId(null);
            setPendingMockReport(rep);
            setActiveTab("mock");
            void refreshData();
          }}
        />
      </div>
    );
  }

  // Zen focus mode: Practice / Wrong-Book Review
  if (activeSessionId) {
    return (
      <div className="h-full w-full">
        <WordSelectionPopover
          questionId={activeQuestionCtx?.id ?? null}
          fallbackContext={activeQuestionCtx?.stem ?? ""}
          onAdded={() => void refreshData()}
        />
        <PracticePage
          sessionId={activeSessionId}
          pageImgFilter={pageImgFilter}
          onChangePageImgFilter={handleChangeFilter}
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
    );
  }

  return (
    <div className="flex h-full w-full overflow-hidden bg-[var(--bg-canvas)] text-[var(--text-primary)]">
      <WordSelectionPopover onAdded={() => void refreshData()} />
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
      />

      <main className="relative min-w-0 flex-1 overflow-hidden">
        {toastErr && (
          <div
            style={{
              backgroundColor: "var(--wrong-bg)",
              borderColor: "var(--wrong-border)",
              color: "var(--wrong-fg)",
            }}
            className="absolute right-6 top-4 z-50 max-w-md rounded-xl border px-4 py-2.5 text-[13px] shadow-lg backdrop-blur"
          >
            {toastErr}
          </div>
        )}

        {activeTab === "home" && (
          <HomePage
            overview={overview}
            tests={tests}
            categories={categories}
            onStartSet={handleStartSet}
            onStartDrill={handleStartDrill}
            onOpenSession={(sid) => setActiveSessionId(sid)}
            onStartWrongReview={() => handleStartWrongRetry(null, null, false)}
          />
        )}

        {activeTab === "wrong_book" && (
          <WrongBookPage
            categories={categories}
            onStartRetry={handleStartWrongRetry}
            onMutated={() => void refreshData()}
          />
        )}

        {activeTab === "vocab_book" && (
          <VocabBookPage onMutated={() => void refreshData()} />
        )}

        {activeTab === "notes" && <NotesPage />}

        {activeTab === "mock" && (
          <MockExamPage
            initialReport={pendingMockReport}
            onClearInitialReport={() => setPendingMockReport(null)}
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
            onChangeTheme={handleChangeTheme}
            onChangePageImgFilter={handleChangeFilter}
            onChangeDailyGoal={handleChangeDailyGoal}
            onResourcesImported={refreshData}
          />
        )}
      </main>
    </div>
  );
}
