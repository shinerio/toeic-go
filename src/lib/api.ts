import { invoke } from "@tauri-apps/api/core";
import { TOEICRES_BASE } from "./platform";
import type {
  ActivePopupPayload,
  AiNoteDto,
  AppOverview,
  CategoryStat,
  CoreVocabListSummaryDto,
  CoreVocabPageDto,
  DashboardStatsDto,
  GistBackupResultDto,
  GistRestoreResultDto,
  GistStatusDto,
  GuideEntry,
  InboxZipDto,
  MockAbortResultDto,
  MockReportDto,
  MockSessionSummaryDto,
  MockSpec,
  ProxyTestResultDto,
  ReminderRuleDto,
  ResourceStatusDto,
  ReviewVocabResult,
  SessionDetailDto,
  SubmitAnswerResult,
  SystemProxyInfoDto,
  TestProgress,
  UserNoteDto,
  VocabBookItemDto,
  WordLookupDto,
  WrongBookItemDto,
  WrongMetaDto,
} from "./types";

export function pageImageUrl(pageNo: number): string {
  return `${TOEICRES_BASE}/images/read_page_${pageNo}.png`;
}

export function resourceImageUrl(fileName: string): string {
  return `${TOEICRES_BASE}/images/${encodeURIComponent(fileName)}`;
}

export const api = {
  getAppOverview: () => invoke<AppOverview>("get_app_overview"),
  listTestsProgress: () => invoke<TestProgress[]>("list_tests_progress"),
  listCategories: () => invoke<CategoryStat[]>("list_categories"),

  startSetSession: (
    testNo: number,
    part: number | null,
    onlyUnattempted: boolean,
    section?: "listening" | "reading" | "all" | null
  ) =>
    invoke<string>("start_set_session", {
      testNo,
      part,
      section: section ?? null,
      onlyUnattempted,
    }),

  startDrillSession: (part: number, category: string | null, count: number) =>
    invoke<string>("start_drill_session", {
      part,
      category,
      count,
    }),

  startWrongBookSession: (
    part: number | null,
    category: string | null,
    onlyReadyCooldown: boolean,
    limit?: number
  ) =>
    invoke<string>("start_wrong_book_session", {
      part,
      category,
      onlyReadyCooldown,
      limit: limit ?? 20,
    }),

  getSessionDetail: (sessionId: string) =>
    invoke<SessionDetailDto>("get_session_detail", { sessionId }),

  submitAnswer: (
    sessionId: string,
    questionId: string,
    chosen: string,
    isGuessed: boolean,
    elapsedMs: number
  ) =>
    invoke<SubmitAnswerResult>("submit_answer", {
      sessionId,
      questionId,
      chosen,
      isGuessed,
      elapsedMs,
    }),

  toggleGuessFlag: (sessionId: string, questionId: string, isGuessed: boolean) =>
    invoke<WrongMetaDto>("toggle_guess_flag", {
      sessionId,
      questionId,
      isGuessed,
    }),

  listWrongBook: (part: number | null, category: string | null, status: string) =>
    invoke<WrongBookItemDto[]>("list_wrong_book", {
      part,
      category,
      status,
    }),

  toggleWrongMastered: (questionId: string, mastered: boolean) =>
    invoke<void>("toggle_wrong_mastered", { questionId, mastered }),

  listGuides: () => invoke<GuideEntry[]>("list_guides"),
  readGuide: (file: string) => invoke<string>("read_guide", { file }),
  saveGuideProgress: (file: string, progress: number, completed: boolean) =>
    invoke<void>("save_guide_progress", { file, progress, completed }),
  setGuideReadStatus: (file: string, completed: boolean) =>
    invoke<void>("set_guide_read_status", { file, completed }),

  getSettings: () => invoke<Record<string, string>>("get_settings"),
  setSetting: (key: string, value: string) =>
    invoke<void>("set_setting", { key, value }),

  lookupWord: (word: string) => invoke<WordLookupDto>("lookup_word", { word }),
  addVocabWord: (
    word: string,
    meaning?: string,
    sourceQuestionId?: string | null,
    contextSentence?: string
  ) =>
    invoke<VocabBookItemDto>("add_vocab_word", {
      word,
      meaning: meaning ?? "",
      sourceQuestionId: sourceQuestionId ?? null,
      contextSentence: contextSentence ?? "",
    }),
  listVocabBook: (status: string, query?: string) =>
    invoke<VocabBookItemDto[]>("list_vocab_book", {
      status,
      query: query ?? "",
    }),
  updateVocabWord: (id: number, meaning: string, note: string) =>
    invoke<VocabBookItemDto>("update_vocab_word", { id, meaning, note }),
  reviewVocabWord: (id: number, known: boolean) =>
    invoke<ReviewVocabResult>("review_vocab_word", { id, known }),
  toggleVocabMastered: (id: number, mastered: boolean) =>
    invoke<void>("toggle_vocab_mastered", { id, mastered }),
  deleteVocabWord: (id: number) => invoke<void>("delete_vocab_word", { id }),

  // Mock Exam (F2)
  listMockSessions: () => invoke<MockSessionSummaryDto[]>("list_mock_sessions"),
  startMockSession: (spec: MockSpec, testNo?: number | null) =>
    invoke<string>("start_mock_session", { spec, testNo: testNo ?? null }),
  saveMockAnswer: (
    sessionId: string,
    questionId: string,
    chosen: string | null,
    isFlagged: boolean,
    elapsedMs: number,
    remainingMs: number,
    currentIndex: number,
    examStage?: "listening" | "reading" | null
  ) =>
    invoke<void>("save_mock_answer", {
      sessionId,
      questionId,
      chosen,
      isFlagged,
      elapsedMs,
      remainingMs,
      currentIndex,
      examStage: examStage ?? null,
    }),
  pauseMockSession: (
    sessionId: string,
    remainingMs: number,
    currentIndex: number,
    examStage?: "listening" | "reading" | null
  ) =>
    invoke<void>("pause_mock_session", {
      sessionId,
      remainingMs,
      currentIndex,
      examStage: examStage ?? null,
    }),
  abortMockSession: (sessionId: string, remainingMs: number) =>
    invoke<MockAbortResultDto>("abort_mock_session", { sessionId, remainingMs }),
  submitMockSession: (sessionId: string, remainingMs: number) =>
    invoke<MockReportDto>("submit_mock_session", { sessionId, remainingMs }),
  getMockReport: (sessionId: string) =>
    invoke<MockReportDto>("get_mock_report", { sessionId }),
  startSessionWrongReview: (sourceSessionId: string) =>
    invoke<string>("start_session_wrong_review", { sourceSessionId }),

  // Stats Dashboard (F6)
  getDashboardStats: () => invoke<DashboardStatsDto>("get_dashboard_stats"),

  // AI Explain (F5)
  listAiNotes: (questionId: string) => invoke<AiNoteDto[]>("list_ai_notes", { questionId }),
  clearAiNotes: (questionId: string) => invoke<void>("clear_ai_notes", { questionId }),
  testAiConnection: () => invoke<string>("test_ai_connection"),
  aiExplainStream: (
    questionId: string,
    userChosen: string | null,
    userMessage: string | null,
    requestId: string
  ) =>
    invoke<void>("ai_explain_stream", {
      questionId,
      userChosen,
      userMessage,
      requestId,
    }),
  aiTeachWordStream: (
    word: string,
    meaning: string | null,
    contextSentence: string | null,
    requestId: string
  ) =>
    invoke<void>("ai_teach_word_stream", {
      word,
      meaning,
      contextSentence,
      requestId,
    }),

  // Reminder Engine (F4)
  setActiveSessionBusy: (busy: boolean) =>
    invoke<void>("set_active_session_busy", { busy }),

  // Core Vocabulary (6,200+ words)
  getCoreVocabSummary: () =>
    invoke<CoreVocabListSummaryDto[]>("get_core_vocab_summary"),
  listCoreVocab: (
    listFilter: string | null,
    band: number | null,
    status: string,
    query: string,
    limit: number,
    offset: number
  ) =>
    invoke<CoreVocabPageDto>("list_core_vocab", {
      listFilter,
      band,
      status,
      query,
      limit,
      offset,
    }),
  setCoreVocabStatus: (wordLower: string, status: "known" | "learning" | "unseen") =>
    invoke<void>("set_core_vocab_status", { wordLower, status }),
  listReminders: () => invoke<ReminderRuleDto[]>("list_reminders"),
  createReminder: (
    ruleType: "interval" | "daily",
    intervalMinutes: number | null,
    timeHhmm: string | null,
    questionCount: number,
    targetParts: number[],
    preferWrong: boolean
  ) =>
    invoke<number>("create_reminder", {
      ruleType,
      intervalMinutes,
      timeHhmm,
      questionCount,
      targetPart: targetParts[0] ?? 5,
      targetParts,
      preferWrong,
    }),
  toggleReminder: (id: number, enabled: boolean) =>
    invoke<void>("toggle_reminder", { id, enabled }),
  deleteReminder: (id: number) => invoke<void>("delete_reminder", { id }),
  getActiveReminderPopup: () =>
    invoke<ActivePopupPayload | null>("get_active_reminder_popup"),
  testReminderPopup: () => invoke<void>("test_reminder_popup"),
  handleReminderAction: (action: "start" | "snooze" | "skip") =>
    invoke<void>("handle_reminder_action", { action }),

  getAutostartEnabled: () => invoke<boolean>("get_autostart_enabled"),
  setAutostartEnabled: (enabled: boolean) =>
    invoke<boolean>("set_autostart_enabled", { enabled }),
  quitApp: () => invoke<void>("quit_app"),

  // Git / GitHub Gist Auto-Backup
  getGistBackupStatus: () => invoke<GistStatusDto>("get_gist_backup_status"),
  testGistConnection: () => invoke<string>("test_gist_connection"),
  backupToGist: (force = true) =>
    invoke<GistBackupResultDto>("backup_to_gist", { force }),
  restoreFromGist: () => invoke<GistRestoreResultDto>("restore_from_gist"),

  // Network Proxy
  getSystemProxyInfo: () => invoke<SystemProxyInfoDto>("get_system_proxy_info"),
  testProxyConnection: (targetUrl?: string | null) =>
    invoke<ProxyTestResultDto>("test_proxy_connection", {
      targetUrl: targetUrl ?? null,
    }),

  // Resource Pack (resources.zip import & overwrite)
  getResourceStatus: () => invoke<ResourceStatusDto>("get_resource_status"),
  pickResourcesZip: () => invoke<string | null>("pick_resources_zip"),
  listInboxZips: () => invoke<InboxZipDto[]>("list_inbox_zips"),
  importResourcesZip: (zipPath: string) =>
    invoke<ResourceStatusDto>("import_resources_zip", { zipPath }),
  importResourcesFromUrl: (url: string) =>
    invoke<ResourceStatusDto>("import_resources_from_url", { url }),

  // Personal Study Notes
  listNotes: (category?: string | null, query?: string, questionId?: string | null) =>
    invoke<UserNoteDto[]>("list_notes", {
      category: category ?? null,
      query: query ?? "",
      questionId: questionId ?? null,
    }),
  createNote: (
    title: string,
    category: string,
    contentMd: string,
    questionId?: string | null
  ) =>
    invoke<UserNoteDto>("create_note", {
      title,
      category,
      contentMd,
      questionId: questionId ?? null,
    }),
  updateNote: (id: number, title: string, category: string, contentMd: string) =>
    invoke<UserNoteDto>("update_note", { id, title, category, contentMd }),
  toggleNotePin: (id: number, pinned: boolean) =>
    invoke<void>("toggle_note_pin", { id, pinned }),
  deleteNote: (id: number) => invoke<void>("delete_note", { id }),
};
