export interface ResourceStatusDto {
  ready: boolean;
  edition: "full" | "reading" | "none";
  has_listening: boolean;
  resources_dir: string;
  bank_exists: boolean;
  question_count: number;
  listening_count: number;
  reading_count: number;
  guide_count: number;
  image_count: number;
  audio_count: number;
}

export interface AppOverview {
  portable_root: string;
  data_dir: string;
  today_done: number;
  daily_goal: number;
  total_questions: number;
  answered_unique: number;
  wrong_unmastered: number;
  wrong_ready_review: number;
  wrong_mastered: number;
  vocab_unmastered: number;
  vocab_ready_review: number;
  active_session_id: string | null;
  active_session_title: string | null;
}

export interface TestProgress {
  test_no: number;
  total: number;
  done: number;
  correct: number;
  listening_total: number;
  listening_done: number;
  reading_total: number;
  reading_done: number;
  part1_done: number;
  part2_done: number;
  part3_done: number;
  part4_done: number;
  part5_done: number;
  part6_done: number;
  part7_done: number;
}

export interface CategoryStat {
  part: number;
  category: string;
  total: number;
  done: number;
  correct: number;
}

export interface VocabItem {
  word: string;
  meaning: string;
}

export interface PassageDto {
  id: string;
  test_no: number;
  part: number;
  passage_type: string;
  q_from: number;
  q_to: number;
  passage_md: string;
  translation_zh: string;
  vocab: VocabItem[];
  source_pages: number[];
  image_files: string[];
  image_only: boolean;
}

export interface AnswerRecordDto {
  chosen: string | null;
  is_correct: boolean;
  is_guessed: boolean;
  is_flagged: boolean;
  elapsed_ms: number;
}

export interface WrongMetaDto {
  in_wrong_book: boolean;
  wrong_count: number;
  guess_count: number;
  correct_streak: number;
  mastered: boolean;
  cooldown_ready: boolean;
}

export interface QuestionItemDto {
  id: string;
  test_no: number;
  part: number;
  q_no: number;
  passage: PassageDto | null;
  stem_md: string;
  options: Record<string, string>;
  answer: string;
  translation_zh: string;
  explanation_md: string;
  vocab: VocabItem[];
  category: string;
  source_pages: number[];
  image_files: string[];
  audio_id: string | null;
  audio_url: string | null;
  audio_duration_ms: number | null;
  user_answer: AnswerRecordDto | null;
  wrong_meta: WrongMetaDto;
}

export interface SessionDetailDto {
  id: string;
  mode: string;
  title: string;
  status: string;
  current_index: number;
  remaining_ms: number | null;
  exam_stage?: "listening" | "reading" | null;
  total_count: number;
  questions: QuestionItemDto[];
}

export interface SubmitAnswerResult {
  is_correct: boolean;
  correct_answer: string;
  cooldown_blocked: boolean;
  just_mastered: boolean;
  wrong_meta: WrongMetaDto;
  today_done: number;
  daily_goal: number;
}

export interface WrongBookItemDto {
  question_id: string;
  test_no: number;
  part: number;
  q_no: number;
  category: string;
  stem_preview: string;
  wrong_count: number;
  guess_count: number;
  correct_streak: number;
  last_wrong_at: string;
  last_correct_at: string | null;
  mastered: boolean;
  cooldown_ready: boolean;
}

export interface GuideEntry {
  file: string;
  title: string;
  group?: string;
  progress: number;
  completed: boolean;
}

export interface CoreVocabListSummaryDto {
  list_name: string;
  label: string;
  total: number;
  known: number;
}

export interface CoreVocabItemDto {
  word_lower: string;
  word: string;
  phonetic: string;
  meaning: string;
  definition_en: string;
  lists: string[];
  band: number;
  status: "unseen" | "learning" | "known";
  in_vocab_book: boolean;
}

export interface CoreVocabPageDto {
  total: number;
  known_in_filter: number;
  items: CoreVocabItemDto[];
}

export interface WordLookupDto {
  word: string;
  phonetic: string;
  meaning: string;
  in_vocab_book: boolean;
  mastered: boolean;
}

export interface VocabBookItemDto {
  id: number;
  word: string;
  phonetic: string;
  meaning: string;
  note: string;
  source_question_id: string | null;
  context_sentence: string;
  lookup_count: number;
  review_streak: number;
  last_reviewed_at: string | null;
  mastered: boolean;
  cooldown_ready: boolean;
  created_at: string;
}

export interface ReviewVocabResult {
  cooldown_blocked: boolean;
  just_mastered: boolean;
  item: VocabBookItemDto;
}

export interface MockSessionSummaryDto {
  id: string;
  mode: string;
  title: string;
  status: string;
  total_count: number;
  answered_count: number;
  remaining_ms: number | null;
  score_est: number | null;
  started_at: string;
  finished_at: string | null;
}

export interface PartTimingStatDto {
  part: number;
  total: number;
  answered: number;
  correct: number;
  avg_sec: number;
  redline_sec: number;
  over_redline: boolean;
}

export interface MockReportDto {
  session_id: string;
  title: string;
  mode: string;
  total_questions: number;
  answered_count: number;
  correct_count: number;
  wrong_count: number;
  accuracy_pct: number;
  score_est: number;
  listening_score_est: number | null;
  reading_score_est: number | null;
  score_range: string;
  elapsed_total_sec: number;
  part_breakdown: PartTimingStatDto[];
  started_at: string;
  finished_at: string | null;
}

export interface MockAbortedItemDto {
  index: number;
  question_id: string;
  part: number;
  q_no: number;
  category: string;
  chosen: string;
  correct_answer: string;
  is_correct: boolean;
  elapsed_sec: number;
}

export interface MockAbortResultDto {
  title: string;
  mode: string;
  total_questions: number;
  answered_count: number;
  correct_count: number;
  wrong_count: number;
  accuracy_pct: number;
  elapsed_total_sec: number;
  part_breakdown: PartTimingStatDto[];
  answered_items: MockAbortedItemDto[];
}

export type MockSpec = "full" | "mini" | "listening_full" | "mini_listening" | "full_exam";
export type StudyScope = "all" | "reading_only";

export interface DailyPointDto {
  date: string;
  done: number;
  goal: number;
}

export interface WeakCategoryDto {
  part: number;
  category: string;
  attempts: number;
  correct: number;
  accuracy_pct: number;
  is_weak: boolean;
}

export interface DashboardStatsDto {
  total_attempts: number;
  unique_answered: number;
  overall_accuracy_pct: number;
  today_done: number;
  daily_goal: number;
  daily_14d: DailyPointDto[];
  part_stats: PartTimingStatDto[];
  weak_categories: WeakCategoryDto[];
  wrong_unmastered: number;
  wrong_mastered: number;
  vocab_unmastered: number;
  vocab_mastered: number;
  recent_mocks: MockSessionSummaryDto[];
}

export interface AiNoteDto {
  id: number;
  question_id: string;
  role: "user" | "assistant";
  content: string;
  model: string;
  created_at: string;
}

export interface ReminderRuleDto {
  id: number;
  type: "interval" | "daily";
  interval_minutes: number | null;
  time_hhmm: string | null;
  question_count: number;
  target_part: number | null;
  target_parts: number[];
  prefer_wrong: boolean;
  enabled: boolean;
  last_fired_at: string | null;
  snooze_until: string | null;
}

export interface ActivePopupPayload {
  reminder_id: number;
  question_count: number;
  target_part: number | null;
  target_parts: number[];
  prefer_wrong: boolean;
  today_done: number;
  daily_goal: number;
  wrong_ready_count: number;
}

export interface GistStatusDto {
  has_token: boolean;
  gist_id: string;
  html_url: string;
  auto_backup: boolean;
  auto_interval_min: number;
  last_backup_at: string;
  last_status: string;
}

export interface GistBackupResultDto {
  gist_id: string;
  html_url: string;
  backed_up_at: string;
  skipped_unchanged: boolean;
  summary: string;
}

export interface GistRestoreResultDto {
  gist_id: string;
  exported_at: string;
  safety_backup_path: string;
  summary: string;
}

export type ProxyMode = "system" | "custom" | "off";

export interface SystemProxyInfoDto {
  detected: boolean;
  http: string | null;
  https: string | null;
  socks: string | null;
  no_proxy: string | null;
  pac_url: string | null;
  source: string;
  summary: string;
}

export interface ProxyTestResultDto {
  ok: boolean;
  status_code: number;
  latency_ms: number;
  via: string;
  message: string;
}

export interface InboxZipDto {
  name: string;
  path: string;
  size_bytes: number;
}

export interface UserNoteDto {
  id: number;
  title: string;
  category: string;
  content_md: string;
  question_id: string | null;
  pinned: boolean;
  created_at: string;
  updated_at: string;
}

export type PageImgFilter = "dark_invert" | "soft_dim" | "original";
export type ThemeMode = "dark" | "light";
export type NavTab =
  | "home"
  | "wrong_book"
  | "vocab_book"
  | "notes"
  | "mock"
  | "stats"
  | "guides"
  | "settings";
