import type {
  ColorSchemePreference,
  DensityMode,
  FontPairing,
  PaperMaterial,
  ThemeTokens,
} from '../data/themes';
import type { WeatherSnapshot } from './weather';

export type { ColorSchemePreference, DensityMode, FontPairing, PaperMaterial, ThemeTokens };

export type OperatingMode = 'docker-sync' | 'offline-phone' | 'offline-computer';

export type ModuleId =
  | 'home'
  | 'quick_glance'
  | 'today'
  | 'calendar'
  | 'task_calendar'
  | 'digital_planner'
  | 'tasks'
  | 'chores'
  | 'notes'
  | 'thoughts'
  | 'diary'
  | 'events'
  | 'time'
  | 'kitchen'
  | 'goals'
  | 'habits'
  | 'household'
  | 'health'
  | 'finance'
  | 'learning'
  | 'media'
  | 'travel'
  | 'people'
  | 'home_assets'
  | 'lab'
  | 'reports'
  | 'calculator'
  | 'spreadsheets'
  | 'presentations'
  | 'projects'
  | 'game_dev'
  | 'book_writing'
  | 'kanban'
  | 'whiteboard'
  | 'code_studio'
  | 'photo_studio'
  | 'scanner'
  | 'pdf_studio'
  | 'files'
  | 'shared'
  | 'smart_home'
  | 'ai'
  | 'music';

export type NavView =
  | 'all_in_one'
  | 'quick_glance'
  | 'home'
  | 'today'
  | 'digital_planner'
  | 'planner'
  | 'calendar'
  | 'task_calendar'
  | 'tasks'
  | 'chores'
  | 'history'
  | 'reports'
  | 'events'
  | 'notes'
  | 'thoughts'
  | 'diary'
  | 'learning'
  | 'clock'
  | 'alarms'
  | 'timers'
  | 'stopwatch'
  | 'countdown'
  | 'recipes'
  | 'pantry'
  | 'meals'
  | 'shopping'
  | 'receipts'
  | 'goals'
  | 'habits'
  | 'household'
  | 'people'
  | 'health'
  | 'finance'
  | 'media'
  | 'travel'
  | 'home_assets'
  | 'lab'
  | 'calculator'
  | 'spreadsheets'
  | 'presentations'
  | 'projects'
  | 'game_dev'
  | 'book_writing'
  | 'kanban'
  | 'whiteboard'
  | 'code_studio'
  | 'photo_studio'
  | 'scanner'
  | 'pdf_studio'
  | 'files'
  | 'spaces'
  | 'custom_tab'
  | 'insights'
  | 'rituals'
  | 'automations'
  | 'shared'
  | 'smart_home'
  | 'ai_assistant'
  | 'music'
  | 'guide'
  | 'trash'
  | 'settings';

export type RecordType =
  | 'task'
  | 'chore'
  | 'habit'
  | 'goal'
  | 'routine'
  | 'event'
  | 'timeblock'
  | 'note'
  | 'notebook'
  | 'thought'
  | 'diary'
  | 'life_event'
  | 'countdown'
  | 'alarm'
  | 'timer'
  | 'interval_preset'
  | 'recipe'
  | 'pantry_lot'
  | 'pantry_zone'
  | 'room'
  | 'meal_plan'
  | 'food_log'
  | 'grocery_item'
  | 'person'
  | 'household_member'
  | 'medication'
  | 'workout'
  | 'wellness_log'
  | 'bill'
  | 'budget_envelope'
  | 'expense'
  | 'warranty'
  | 'wishlist_item'
  | 'review_card'
  | 'media_item'
  | 'hobby_project'
  | 'trip'
  | 'packing_template'
  | 'party'
  | 'gift'
  | 'home_asset'
  | 'vehicle'
  | 'pet_plant'
  | 'storage_item'
  | 'custom_space'
  | 'decor_item'
  | 'custom_sticker'
  | 'automation_rule'
  | 'spread_template'
  | 'saved_view'
  | 'period_reflection'
  | 'triage_item'
  | 'context_mode'
  | 'quick_capture'
  | 'planner_book'
  | 'planner_page'
  | 'lab_sample'
  | 'lab_subcontract'
  | 'lab_inventory'
  | 'lab_order'
  | 'lab_budget'
  | 'lab_price_entry'
  | 'lab_price_template'
  | 'lab_research'
  | 'lab_email_draft'
  | 'lab_task'
  | 'lab_meeting'
  | 'lab_calibration'
  | 'lab_wet_nir'
  | 'lab_work_hour'
  | 'lab_qms_item'
  | 'calc_saved'
  | 'spreadsheet'
  | 'presentation'
  | 'project'
  | 'custom_schema'
  | 'custom_entity'
  | 'game_project'
  | 'game_entity'
  | 'book_project'
  | 'book_chapter'
  | 'book_entity'
  | 'kanban_board'
  | 'kanban_card'
  | 'whiteboard'
  | 'code_project'
  | 'code_snippet'
  | 'photo_asset'
  | 'pdf_doc'
  | 'scanned_doc'
  | 'file_folder'
  | 'receipt'
  | 'product_catalog'
  | 'product_alias'
  | 'shopping_session'
  | 'music_artwork_override'
  // Prompt 1.8 (MUSIC-SYNC-001): logical library registry (planner pull) and account music data (music pull)
  | 'music_library'
  | 'music_artist_credit'
  | 'music_listen'
  | 'music_rating';

export interface EntityLink {
  targetId: string;
  targetType?: RecordType;
  relation:
    | 'mentions'
    | 'attached_note'
    | 'scheduled_from'
    | 'person'
    | 'recipe'
    | 'supply'
    | 'parent'
    | 'depends_on'
    | 'expense'
    | 'asset'
    | 'daily_source'
    | 'converted_to'
    | 'pdf_page'
    | 'scanned_from'
    | 'receipt'
    | 'product'
    | 'shopping_session'
    | 'return_of';
  label?: string;
}

// eslint-disable-next-line @typescript-eslint/no-explicit-any
export interface LifeRecord<P = any> {
  id: string;
  workspaceId: string;
  type: RecordType;
  title: string;
  status: 'active' | 'done' | 'paused' | 'archived' | 'canceled';
  createdAt: string; // ISO instant
  updatedAt: string; // ISO instant
  deletedAt: string | null; // non-null => in 30-day Trash
  isSample?: boolean;
  // Shared ActionItem core fields (Section 03.01)
  dueDate?: string | null; // Hard deadline YYYY-MM-DD
  doDate?: string | null; // Planned work day YYYY-MM-DD
  priority?: 'none' | 'low' | 'medium' | 'high' | 'urgent';
  estimateMin?: number | null;
  energy?: 'low' | 'medium' | 'high';
  category?: string;
  color?: string;
  assigneeId?: string | null;
  // Family Profile & Multi-User Ownership / Selective Sharing
  ownerProfileId?: string | null;
  ownerUserId?: string | null;
  sharedWithAll?: boolean;
  sharedWithProfileIds?: string[];
  sharedWithUserIds?: string[];
  sharePermission?: 'owner' | 'edit' | 'read';
  isImportant?: boolean;
  tags: string[];
  links: EntityLink[];
  recurrence?: RecurrenceRule | null;
  // Type-specific structured data
  payload: P;
  // Sync metadata
  rev: number;
  deviceId: string;
  fieldUpdatedAt?: Record<string, string>;
}

export interface RecurrenceRule {
  freq: 'daily' | 'weekly' | 'monthly' | 'yearly';
  interval: number;
  byWeekday?: number[]; // 0=Sun..6=Sat
  bySetPos?: number; // e.g., 1st, 2nd, -1 (last)
  firstBusinessDay?: boolean;
  skipWeekends?: boolean;
  skipHolidays?: boolean;
  until?: string | null; // YYYY-MM-DD
  count?: number | null;
  exceptions?: string[]; // YYYY-MM-DD skipped dates
  feb29Policy?: 'feb28' | 'mar1' | 'skip';
  mode?: 'calendar' | 'completion'; // for tasks/chores
}

export interface SubtaskItem {
  id: string;
  title: string;
  done: boolean;
  children?: SubtaskItem[];
}

export interface DurationCompletionLog {
  id: string;
  startedAt?: string | null;
  completedAt: string;
  actualMinutes: number;
  estimatedMinutes?: number;
  breakMinutes?: number;
  distracted: boolean;
  distractionMinutes?: number;
  distractionNote?: string;
  notes?: string;
  isEstimatedStart?: boolean;
}

export interface TaskPayload {
  notes?: string;
  subtasks: SubtaskItem[];
  pinnedTop3Date?: string | null; // YYYY-MM-DD if pinned to Today's Favorites
  favoriteCategory?: string;
  favoriteOrder?: number;
  sortOrder?: number;
  customPriorityRank?: number; // optional numeric priority (1..100)
  taskType?: string; // reusable task type for learned average duration
  originalDueDate?: string | null;
  rescheduleCount?: number;
  contextId?: string | null; // scheduling context (Work, Home, Lab, etc.)
  blockedByIds?: string[];
  waitingFor?: string;
  actualMinutes?: number;
  startedAt?: string | null;
  completedAt?: string | null;
  completionLogs?: DurationCompletionLog[];
  boardColumn?: 'backlog' | 'next' | 'in_progress' | 'done';
  sourceProvenance?: string;
  manualStartTime?: string | null; // HH:MM manual override on Task Calendar
}

export interface ChoreCompletionEntry {
  id: string;
  completionId?: string;
  completedAt: string; // ISO: the best known actual completion instant
  completedDate: string; // YYYY-MM-DD local calendar date the work was actually done
  /** HH:MM local time the work was done, when the person gave one (Prompt 1.3A). */
  completedTime?: string | null;
  /** ISO instant the completion was entered into Planaday (Prompt 1.3A). Older entries lack it. */
  recordedAt?: string;
  scheduledDueDate?: string; // YYYY-MM-DD occurrence this completion satisfied
  /** Stable scheduled occurrence identifier (uses rescheduledFrom when moved) for offline conflict detection (Prompt 1.5). */
  occurrenceKey?: string;
  /** True when the completion was older than the newest one when entered, so it fills history only. */
  historical?: boolean;
  wasOnTime?: boolean;
  daysDelta?: number; // <= 0 on time/early, > 0 days late
  assigneeId?: string | null;
  minutesSpent?: number;
  breakMinutes?: number;
  distracted?: boolean;
  distractionMinutes?: number;
  distractionNote?: string;
  notes?: string;
  /** Pantry units this completion deducted, so undo can return exactly those (Prompt 1.3A). */
  supplyUsage?: Array<{ lotId: string; title: string; quantity: number }>;
}

export interface ChoreRescheduleEntry {
  id: string;
  at: string; // ISO when the change was made
  from: string; // YYYY-MM-DD due date before
  to: string; // YYYY-MM-DD due date after
  scope: 'occurrence' | 'series';
}

export interface ChoreSkipEntry {
  id: string;
  skippedAt: string; // ISO
  scheduledDueDate: string; // YYYY-MM-DD occurrence that was skipped
  nextDueDate: string; // YYYY-MM-DD due date after the skip
}

export interface ChoreDeletedCompletionEntry {
  id: string;
  completionId?: string;
  completedDate?: string;
  deletedAt: string; // ISO instant when removed/undone
}

export type ChoreIntervalUnit = 'days' | 'weeks' | 'months' | 'years';

export interface ChorePayload {
  room: string;
  /** Prompt 2.1: the canonical room record (src/core/choreRooms.ts). Absent on chores saved before 5.1.2. */
  roomId?: string | null;
  choreMode: 'after_completion' | 'fixed' | 'weekdays' | 'monthly_nth' | 'usage_counter' | 'elapsed_hours' | 'seasonal';
  intervalDays: number;
  /** Prompt 2.4-F1: explicit positive recurrence count paired with `intervalUnit`. Absent on pre-5.1.6 chores (which default to `intervalDays` + `'days'`). */
  intervalValue?: number;
  /** Prompt 2.4-F1: explicit recurrence unit (`days`, `weeks`, `months`, `years`). Never silently converts `30 days` to `1 month`. */
  intervalUnit?: ChoreIntervalUnit;
  /** Prompt 2.4-F1: original calendar day-of-month (1..31) for fixed monthly/yearly schedules so Jan 31 -> Feb 28 -> Mar 31 preserves the anchor. */
  recurrenceAnchorDay?: number;
  /** Prompt 2.4-F1: whether quick snooze follows the global default (`'global'`, default) or uses this chore's custom interval (`'custom'`). */
  snoozeMode?: 'global' | 'custom';
  /** Prompt 2.4-F1: custom per-chore snooze count when `snoozeMode === 'custom'`. */
  snoozeValue?: number | null;
  /** Prompt 2.4-F1: custom per-chore snooze unit when `snoozeMode === 'custom'`. */
  snoozeUnit?: ChoreIntervalUnit | null;
  /** Prompt 2.4-F1: idempotency marker preventing duplicate snooze delivery from applying cumulative delays. */
  lastSnoozeRequestId?: string;
  usageTarget?: number;
  usageCount?: number;
  elapsedHoursTarget?: number;
  activeSeasons?: Array<'spring' | 'summer' | 'fall' | 'winter'>;
  difficulty: 1 | 2 | 3 | 4 | 5;
  sortOrder?: number;
  contextId?: string | null;
  checklist: Array<{ id: string; text: string; done: boolean }>;
  linkedSupplies: string[];
  lastCompletedDate?: string | null;
  nextDueDate: string; // YYYY-MM-DD
  snoozedUntil?: string | null;
  snoozeReason?: string;
  paused?: boolean;
  rotationQueueIds?: string[];
  requireApproval?: boolean;
  notifyEnabled?: boolean; // defaults to global settings.notificationPrefs.notifyChores
  customReminderTime?: string | null; // optional per-chore HH:MM override
  customSound?: string; // 'default' | chimeStyle | AlarmRingtoneId | blob:<hash>
  completions: ChoreCompletionEntry[];
  /** Regular date of the current occurrence when only that occurrence was moved (fixed cadence keeps it). */
  rescheduledFrom?: string | null;
  /** Bounded log of due-date changes (newest last). */
  rescheduleLog?: ChoreRescheduleEntry[];
  /** Occurrences skipped on purpose. Never counted as completions. */
  skippedOccurrences?: ChoreSkipEntry[];
  /** Bounded deletion tombstones for removed/undone completions so offline merges do not resurrect them (Prompt 1.5). */
  deletedCompletions?: ChoreDeletedCompletionEntry[];
}

export interface EventBufferWings {
  prepMin?: number;
  travelMin?: number;
  decompressMin?: number;
}

export interface EventRetrospective {
  outcome: 'Great' | 'Good' | 'Okay' | 'Tough';
  rating: 1 | 2 | 3 | 4 | 5;
  note?: string;
  loggedAt: string;
}

export interface CalendarEventPayload {
  startDate: string; // YYYY-MM-DD
  endDate: string; // YYYY-MM-DD
  startTime?: string; // HH:MM (omitted when allDay)
  endTime?: string; // HH:MM
  allDay: boolean;
  floating: boolean; // floating local date vs fixed IANA zone
  timeZone: string; // IANA name e.g. America/Los_Angeles
  style: 'soft' | 'filled' | 'outline';
  emoji?: string;
  eventStatus: 'confirmed' | 'tentative' | 'canceled';
  importance?: 'normal' | 'must_do' | 'optional';
  location?: string;
  attendees?: string[];
  url?: string;
  notes?: string;
  attachmentBlobIds?: string[];
  remindersMin?: number[];
  notifyEnabled?: boolean; // defaults to global settings.notificationPrefs.notifyEvents
  customSound?: string; // 'default' | chimeStyle | AlarmRingtoneId | blob:<hash>
  customVolume?: number | null; // 0..100 override (null = use global volume)
  buffers?: EventBufferWings;
  linkedActionId?: string | null; // linked task/chore/milestone/bill/meal
  seriesMasterId?: string | null;
  recurrenceExceptionDate?: string | null;
  icsUid?: string;
  actualStartTime?: string;
  actualEndTime?: string;
  actualNote?: string;
  isActualLog?: boolean;
  retrospective?: EventRetrospective | null;
  calendarId?: string; // multi-calendar layer id (e.g. cal_personal, cal_work, cal_lab)
}

export interface GoalMilestone {
  id: string;
  title: string;
  done: boolean;
  dueDate?: string | null;
}

export type MusicDiscoveryGoalKind =
  | 'new_songs'
  | 'new_artists'
  | 'complete_albums'
  | 'rate_songs'
  | 'explore_genre'
  | 'complete_playlist'
  | 'complete_artist_discography';

export interface MusicDiscoveryGoalConfig {
  kind: MusicDiscoveryGoalKind;
  period: 'week' | 'month' | 'year' | 'lifetime';
  targetCount: number;
  targetGenre?: string;
  targetPlaylistId?: string;
  targetPlaylistName?: string;
  targetArtistName?: string;
  serverId?: string;
  autoTrack?: boolean;
}

export interface GoalPayload {
  description?: string;
  targetDate?: string | null;
  milestones: GoalMilestone[];
  area?: string;
  musicGoal?: MusicDiscoveryGoalConfig | null;
}

export interface HabitPayload {
  scheduleType: 'daily' | 'selected_days' | 'weekly_target';
  selectedDays?: number[]; // 0..6
  weeklyTarget?: number; // 1..7
  unit?: string;
  targetQuantity?: number;
  logs: Record<string, { value: number; excused?: boolean; note?: string }>; // YYYY-MM-DD -> entry
  pausedRanges?: Array<{ start: string; end: string; reason?: string }>;
}

export type DailyNotesMode = 'journal' | 'independent' | 'both';

export interface NotePayload {
  notebookId: string;
  parentId?: string | null; // §29 Unlimited hierarchical nested notes (any depth!)
  sortOrder?: number;
  isSection?: boolean;
  description?: string;
  archived?: boolean;
  favorite?: boolean;
  folderPath?: string;
  writtenForDate: string; // YYYY-MM-DD
  pinned?: boolean;
  content: string; // Unlimited Markdown / block content
  citations?: string[];
  attachmentBlobIds?: string[];
  sketchBlobId?: string | null;
  voiceMemoBlobIds?: string[];
  touchedDates?: string[];
  // Phase 5 Rich Formatting & Presentation Options
  presentationMode?: 'scroll' | 'pages' | 'spread' | 'notebook' | 'planner';
  paperStyle?: 'blank' | 'lined' | 'grid' | 'dot';
  fontFamily?: 'inherit' | 'serif' | 'sans' | 'mono' | 'handwriting';
  fontSizePx?: number;
  lineSpacing?: number;
  paragraphSpacing?: number;
  textAlign?: 'left' | 'center' | 'right';
  textColor?: string;
  bgColor?: string;
  // v4.2.0 Daily Notes Archive & Physical Scan OCR metadata (zero duplication!)
  isDailyNote?: boolean;
  dailyRole?: 'journal' | 'independent';
  dailyCategory?: 'daily_specific' | 'general_knowledge' | 'ideas' | 'reminders' | 'research' | 'uncategorized';
  sourcePlannerDate?: string | null;
  dailySortOrderByDate?: Record<string, number>;
  periodKey?: string; // optional canonical period scope e.g. week:YYYY-MM-DD, month:YYYY-MM, year:YYYY
  promotedToKnowledgeAt?: string | null;
  ocrSourceBlobIds?: string[];
  ocrConfidence?: number | null;
}

export interface PdfAnnotationItem {
  id: string;
  pageIndex: number; // 0-based
  kind: 'highlight' | 'underline' | 'strikethrough' | 'text' | 'comment' | 'ink' | 'rect' | 'ellipse' | 'arrow' | 'stamp' | 'signature';
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width?: number; // normalized 0..1
  height?: number; // normalized 0..1
  x2?: number;
  y2?: number;
  color: string;
  opacity?: number;
  text?: string;
  strokeWidth?: number;
  points?: Array<[number, number]>; // normalized 0..1 pairs
  createdAt: string;
}

export interface PdfRedactionRect {
  id: string;
  pageIndex: number; // 0-based
  x: number; // normalized 0..1
  y: number; // normalized 0..1
  width: number; // normalized 0..1
  height: number; // normalized 0..1
  reason?: string;
  appliedPermanently?: boolean;
}

export interface PdfBookmarkItem {
  id: string;
  title: string;
  pageIndex: number;
  createdAt: string;
}

export interface PdfDocPayload {
  fileName: string;
  originalBlobHash: string;
  activeBlobHash: string; // latest saved PDF binary (preserved original in originalBlobHash)
  pageCount: number;
  currentPage: number; // 1-based reading position
  zoom: number;
  viewMode: 'continuous' | 'single' | 'spread';
  readingProgressPct: number;
  bookmarks: PdfBookmarkItem[];
  annotations: PdfAnnotationItem[];
  pendingRedactions: PdfRedactionRect[];
  appliedRedactionCount?: number;
  formValues?: Record<string, string | boolean>;
  extractedTextByPage: Record<number, string>; // 1-based page -> extracted/OCR text
  ocrCompletedPages?: number[];
  revisions?: Array<{ id: string; blobHash: string; label: string; timestamp: string; structuralEdit: boolean }>;
  folderId?: string | null;
  projectId?: string | null;
  notebookId?: string | null;
  labSampleId?: string | null;
  favorite?: boolean;
  archived?: boolean;
}

export interface ScannedOcrWord {
  text: string;
  confidence: number; // 0..100
  uncertain: boolean;
}

export interface ScannedPageItem {
  id: string;
  pageNumber: number;
  originalBlobHash: string;
  enhancedBlobHash?: string | null;
  corners: Array<[number, number]>; // 4 normalized [x,y] points TL, TR, BR, BL
  rotationDeg: 0 | 90 | 180 | 270;
  contrastBoost: number; // 0..100
  shadowReduction: boolean;
  bwMode: boolean;
  extractedText: string;
  confidence: number; // 0..100
  uncertainWords: ScannedOcrWord[];
  engineUsed: 'tesseract-local' | 'gpu-paddleocr' | 'gpu-vlm' | 'manual';
}

export interface ScannedDocPayload {
  pages: ScannedPageItem[];
  combinedText: string;
  avgConfidence: number;
  engineUsed: 'tesseract-local' | 'gpu-paddleocr' | 'gpu-vlm' | 'manual';
  language: string;
  requiresManualReview: boolean;
  manualReviewConfirmed: boolean;
  detectedTableCsv?: string | null;
  savedTargets?: Array<{ recordId: string; type: RecordType; label: string; createdAt: string }>;
  folderId?: string | null;
  projectId?: string | null;
}

export interface ThoughtPayload {
  content: string;
  source?: 'keyboard' | 'quick_capture' | 'share_sheet' | 'voice';
  filedRanges?: Array<{ targetId: string; targetType: RecordType; excerpt: string; filedAt: string }>;
}

export interface DiaryPhotoEntry {
  id: string;
  blobHash: string;
  caption?: string;
  timestamp: string;
  album?: string;
  tags?: string[];
  linkedActivity?: string;
}

export interface BathroomLogEntry {
  id: string;
  time: string; // HH:MM
  kind: 'urination' | 'bowel';
  note?: string;
}

export interface DiaryPayload {
  date: string; // YYYY-MM-DD
  mood?: 'Great' | 'Good' | 'Okay' | 'Low' | 'Rough' | string;
  emotions?: string[];
  energy?: number; // legacy 1..5 or 1..10
  stress?: number; // legacy 1..5 or 1..10
  sleepHours?: number;
  sleepQuality?: number;
  waterCups?: number;
  exerciseMin?: number;
  mealsNote?: string;
  weatherNote?: string;
  summary?: string;
  wins?: string;
  challenges?: string;
  learned?: string;
  gratitude?: string;
  tonight?: string;
  dailyNotes?: string;
  narrative?: string;
  promptUsed?: string;
  blankMode?: boolean;
  mediaBlobIds?: string[];
  extraEntries?: Array<{ id: string; time: string; text: string; mood?: string }>;
  // Phase 4 Comprehensive 1-10 Ratings, Custom Categories, Bathroom Tracking, Daily Sections & Rich Photos
  ratings?: Record<string, number>;
  ratingScaleMin?: number;
  ratingScaleMax?: number;
  customTrackers?: Record<string, string | number | boolean>;
  bathroom?: {
    urinations: number;
    bowelMovements: number;
    notes?: string;
    logs?: BathroomLogEntry[];
  };
  dailyNoteSections?: Record<string, string>;
  photos?: DiaryPhotoEntry[];
}

export interface FoodLogPayload {
  date: string; // YYYY-MM-DD
  time?: string; // HH:MM
  mealCategory: 'breakfast' | 'lunch' | 'dinner' | 'snack' | 'drink' | string;
  foodName: string;
  portionQty?: number;
  portionUnit?: string;
  ingredients?: string[];
  recipeId?: string | null;
  rating?: number; // 0..5
  photoBlobHash?: string | null;
  notes?: string;
}

export interface RecipeIngredient {
  id: string;
  quantity: number;
  unit: string;
  name: string;
  canonicalName: string;
  prepText?: string;
  group?: string;
  optional?: boolean;
  nonLinear?: boolean;
  substitutions?: string;
  aisle?: string;
}

export interface RecipeStep {
  id: string;
  order: number;
  text: string;
  durationMin?: number;
  ingredientIds?: string[];
}

export interface RecipePayload {
  heroBlobId?: string | null;
  galleryBlobIds?: string[];
  cuisine?: string;
  mealTypes: string[];
  dietaryBadges: string[];
  allergens: string[];
  servings: number;
  prepMin: number;
  cookMin: number;
  restMin: number;
  difficulty: 'easy' | 'medium' | 'hard';
  rating: number; // 0..5
  madeCount: number;
  sourceUrl?: string;
  sourceBook?: string;
  equipment: string[];
  ingredients: RecipeIngredient[];
  steps: RecipeStep[];
  nutrition?: { calories?: number; proteinG?: number; carbsG?: number; fatG?: number };
  variations?: string;
}

export type ExpirationDateKind =
  | 'manufacturer_exp'
  | 'best_by'
  | 'use_by'
  | 'user_entered'
  | 'estimated'
  | 'unknown';

export interface PantryLotConsumptionEntry {
  date: string;
  qty: number;
  source: 'cooking' | 'manual' | 'return' | 'adjustment';
  note?: string;
}

export interface PantryLotPayload {
  ingredientName: string;
  canonicalName: string;
  quantity: number;
  unit: string;
  zone: string; // Fridge | Freezer | Dry Pantry | Spice Rack | Countertop | Garage | Household Storage | Unassigned | custom
  shelfBin?: string;
  parLevel?: number;
  reservedQty?: number;
  purchaseDate?: string;
  openedDate?: string;
  freezeDate?: string;
  thawDate?: string;
  bestByDate?: string;
  eatByDate?: string;
  expirationDateKind?: ExpirationDateKind;
  packagingDateBlobHash?: string;
  barcode?: string;
  isLeftover?: boolean;
  sourceRecipeId?: string;
  // Receipt & Product Catalog traceability (strictly additive)
  productId?: string;
  receiptId?: string;
  shoppingSessionId?: string;
  purchasedQuantity?: number;
  packageSize?: number;
  packageUnit?: string;
  purchasePriceCents?: number;
  unitPriceCents?: number;
  currency?: string;
  retailer?: string;
  consumedHistory?: PantryLotConsumptionEntry[];
  wasteLog?: Array<{ date: string; qty: number; reason: string }>;
}

export interface MealPlanPayload {
  date: string; // YYYY-MM-DD
  slot: 'breakfast' | 'lunch' | 'dinner' | 'snack';
  entryType: 'recipe' | 'leftover' | 'eating_out' | 'text';
  recipeId?: string | null;
  deletedRecipeName?: string; // preserved if recipe deleted (15.05)
  leftoverLotId?: string | null;
  servings?: number;
  notes?: string;
  prepReminderEventId?: string | null;
}

export interface GroceryItemPayload {
  canonicalName: string;
  quantity: number;
  unit: string;
  aisle: string;
  store: string;
  checked: boolean;
  boughtQty?: number;
  plannedQuantity?: number;
  fulfilledQty?: number;
  price?: number;
  actualPriceCents?: number;
  currency?: string;
  expiryDate?: string;
  targetZone?: string;
  sourceLabel?: string;
  substitutedWith?: string;
  receiptId?: string;
  productId?: string;
  shoppingSessionId?: string;
}

export interface ExpenseSplitCategory {
  category: string;
  amountCents: number;
  itemCount: number;
}

export interface ExpensePayload {
  amount: number;
  amountCents?: number;
  subtotalCents?: number;
  taxCents?: number;
  discountCents?: number;
  depositCents?: number;
  currency: string;
  date: string;
  category?: string;
  merchant?: string;
  paymentMethod?: string;
  paymentMaskedId?: string;
  receiptId?: string;
  receiptBlobHashes?: string[];
  shoppingSessionId?: string;
  splitCategories?: ExpenseSplitCategory[];
  linkedProductIds?: string[];
  isRefund?: boolean;
  notes?: string;
}

export interface ProductPurchaseEntry {
  receiptId?: string;
  date: string;
  retailer: string;
  quantity: number;
  unit: string;
  packageSize?: number;
  packageUnit?: string;
  unitPriceCents: number;
  extendedPriceCents: number;
  currency: string;
  rawDescription?: string;
  priceSource: 'receipt_history' | 'manual_entry';
}

export interface ProductCatalogPayload {
  canonicalName: string;
  canonicalIngredient: string;
  brand?: string;
  retailer?: string;
  retailerDescription?: string;
  sku?: string;
  upc?: string;
  category: string;
  subcategory?: string;
  packageSize?: number;
  packageUnit?: string;
  typicalZone?: string;
  typicalShelfLifeDays?: number;
  nutrition?: {
    servingSize?: string;
    calories?: number;
    proteinG?: number;
    carbsG?: number;
    fatG?: number;
    sodiumMg?: number;
  };
  ingredientsText?: string;
  allergens?: string[];
  dietaryClassifications?: string[];
  imageBlobHash?: string;
  preferredRetailer?: string;
  minInventoryLevel?: number;
  preferredPurchaseQty?: number;
  linkedRecipeIds?: string[];
  customAttributes?: Record<string, string | number | boolean>;
  purchaseHistory: ProductPurchaseEntry[];
}

export interface ProductAliasPayload {
  rawKey: string; // normalized uppercase receipt line key
  rawExample: string; // verbatim receipt text sample
  merchantScope?: string | null; // null/empty => applies across all merchants
  normalizedName: string;
  canonicalIngredient: string;
  productId?: string | null;
  category?: string;
  expenseCategory?: string;
  defaultZone?: string;
  defaultUnit?: string;
  packageSize?: number;
  packageUnit?: string;
  source: 'user' | 'builtin';
  useCount: number;
  lastUsedAt: string;
}

export type ReceiptLineAction =
  | 'create_lot'
  | 'add_existing_lot'
  | 'create_product_and_lot'
  | 'household_supply'
  | 'record_only'
  | 'exclude';

export type ReceiptLineKind =
  | 'item'
  | 'weighted'
  | 'multipack'
  | 'discount'
  | 'coupon'
  | 'deposit'
  | 'return';

export interface ReceiptLineItem {
  id: string;
  rawDescriptions: string[];
  rawLineNumbers: number[];
  normalizedName: string;
  canonicalIngredient: string;
  kind: ReceiptLineKind;
  sku?: string;
  upc?: string;
  quantity: number;
  unit: string;
  packageSize?: number;
  packageUnit?: string;
  unitPriceCents: number;
  extendedPriceCents: number;
  discountCents: number;
  taxable?: boolean | null;
  category: string; // e.g. Produce, Dairy & Eggs, Pantry, Household, Pet Supplies, Personal Care
  expenseCategory: string; // Groceries, Household, Pet Supplies, Personal Care, Dining, Hardware, Other
  confidence: number; // 0..100
  uncertain: boolean;
  uncertainReasons?: string[];
  // Reconciliation planning
  action: ReceiptLineAction;
  matchedProductId?: string | null;
  matchedPantryLotId?: string | null;
  matchedGroceryId?: string | null;
  matchedGroceryTitle?: string | null;
  matchedGroceryPlannedQty?: number | null;
  isSubstitution?: boolean;
  targetZone: string;
  shelfBin?: string;
  expirationDate?: string;
  expirationDateKind: ExpirationDateKind;
  packagingDateBlobHash?: string;
  rememberMapping: boolean;
  returnedQty?: number;
}

export interface ReceiptImagePage {
  id: string;
  pageNumber: number;
  originalBlobHash: string;
  enhancedBlobHash?: string | null;
  sourceKind: 'camera' | 'photo' | 'pdf' | 'clipboard' | 'existing_file';
  corners: Array<[number, number]>;
  rotationDeg: 0 | 90 | 180 | 270;
  contrastBoost: number;
  noiseReduction: boolean;
  shadowReduction: boolean;
  bwMode: boolean;
  extractedText: string;
  confidence: number;
  engineUsed: 'tesseract-local' | 'gpu-paddleocr' | 'gpu-vlm' | 'pdf-text' | 'manual';
  processingMs?: number;
}

export interface ReceiptAuditEntry {
  at: string;
  action: 'imported' | 'edited' | 'returned' | 'reversed' | 'reprocessed' | 'linked_session' | 'linked_expense';
  summary: string;
  warnings?: string[];
}

export interface ReceiptPayload {
  status: 'draft' | 'imported' | 'partially_returned' | 'returned' | 'reversed';
  isReturnReceipt?: boolean;
  originalReceiptId?: string | null;
  merchant: string;
  storeLocation?: string;
  storeNumber?: string;
  transactionDate: string; // YYYY-MM-DD
  transactionTime?: string; // HH:MM
  transactionId?: string;
  currency: string;
  subtotalCents: number;
  taxCents: number;
  discountCents: number;
  depositCents: number;
  totalCents: number;
  computedSubtotalCents: number;
  computedTotalCents: number;
  discrepancyCents: number;
  reconciliationStatus: 'balanced' | 'discrepancy' | 'incomplete';
  paymentMethod?: string;
  paymentMaskedId?: string; // Strictly masked last-4 only (never full PAN/CVV!)
  itemCount: number;
  fieldConfidence: {
    merchant: number;
    date: number;
    total: number;
    overall: number;
  };
  pages: ReceiptImagePage[];
  originalBlobHashes: string[];
  enhancedBlobHashes: string[];
  sourcePdfDocId?: string | null;
  sourceScannedDocId?: string | null;
  rawOcrText: string;
  lines: ReceiptLineItem[];
  // Durable deduplication & reconciliation links
  importFingerprint: string;
  lineFingerprint: string;
  importKey?: string;
  idempotencyKey: string;
  createdLotIds: string[];
  updatedLotAdjustments: Array<{ lotId: string; addedQty: number }>;
  createdStorageItemIds: string[];
  linkedGroceryIds: string[];
  linkedProductIds: string[];
  lineEffects?: Record<string, { lotId?: string; storageItemId?: string; groceryId?: string }>;
  expenseId?: string | null;
  expenseWasPreExisting?: boolean;
  reconciledShoppingSessionId?: string | null;
  warrantyUntil?: string;
  returnDeadline?: string;
  notes?: string;
  folderId?: string | null;
  favorite?: boolean;
  archived?: boolean;
  auditHistory: ReceiptAuditEntry[];
}

export interface ShoppingSessionPayload {
  date: string;
  store: string;
  currency: string;
  totalSpentCents: number;
  itemIds: string[];
  createdLotIds: string[];
  expenseId?: string | null;
  reconciledReceiptId?: string | null;
  itemSummaries: Array<{
    groceryId: string;
    title: string;
    canonicalName: string;
    quantity: number;
    unit: string;
    priceCents: number;
    lotId: string;
  }>;
}

export interface DecorItemPayload {
  spreadKey: string; // e.g., today:2026-11-23, week:2026-W48, month:2026-11
  kind: 'sticker' | 'washi' | 'sticky_note' | 'stamp' | 'ink' | 'shape';
  anchorId: string;
  anchorMode?: 'page' | 'section' | 'object' | 'text' | 'canvas';
  layerPosition?: 'above' | 'below';
  relX: number; // 0..1 normalized
  relY: number; // 0..1 normalized
  fixedPxX?: number; // pixel anchor for 'canvas' / resize-immune mode
  fixedPxY?: number;
  scale: number;
  rotation: number;
  opacity: number;
  zIndex: number;
  locked: boolean;
  lockEditing?: boolean;
  stickerId?: string;
  customBlobId?: string;
  emoji?: string;
  label?: string;
  text?: string;
  color?: string;
  widthPct?: number;
  heightPct?: number;
  stampText?: 'DONE' | 'PRIORITY' | 'MOVED' | 'CANCELED' | string;
  shapeKind?: 'line' | 'arrow' | 'rect' | 'ellipse';
  shapeCoords?: { x1: number; y1: number; x2: number; y2: number };
  inkPaths?: Array<{
    id?: string;
    color: string;
    width: number;
    opacity?: number;
    tool?: 'pen' | 'pencil' | 'fine' | 'marker' | 'highlighter' | 'dashed';
    highlighter?: boolean;
    points: Array<[number, number]>;
  }>;
}

export interface BlobRecord {
  hash: string; // SHA-256 hex
  mimeType: string;
  size: number;
  name: string;
  data: ArrayBuffer;
  blob?: Blob;
  thumbBlob?: Blob | null;
  createdAt: string;
  synced?: boolean;
}

export interface OutboxOp {
  opId: string;
  recordId: string;
  operation: 'upsert' | 'delete';
  record?: LifeRecord;
  baseRev: number;
  createdAt: string;
  attempts: number;
  lastError?: string;
  /** Prompt 1.12: portable outbox provenance & dependency metadata (optional on older queues). */
  originServerId?: string | null;
  originUserId?: string | null;
  originWorkspaceId?: string | null;
  originDeviceId?: string | null;
  referencedBlobHashes?: string[];
  restoredFromBackupAt?: string | null;
  /** True when restored onto a different server than originServerId and awaiting explicit confirmation. */
  requiresServerConfirmation?: boolean;
  /** Restored alarm intent is inert until explicitly reviewed and accepted. */
  alarmRecovery?: {
    localSnapshot: LifeRecord;
    importedLocally: boolean;
    choice?: 'original' | 'disabled';
    targetServerId?: string;
    submission?: {
      opId: string;
      baseRev: number;
      record?: LifeRecord;
    };
    problem?: string;
  };
}

export interface UndoEntry {
  id: string;
  label: string;
  timestamp: string;
  /**
   * Prompt 2.4.1A1 (OWNER-FIX-03): the user action this entry belongs to. Follow-up writes of one action (for example
   * an automation that a task completion triggers) share it, so the action's notification undoes exactly its own
   * entries. Absent on entries written before 5.1.8 and on writes that name no operation.
   */
  operationId?: string;
  /** An atomic Trash operation must leave every item alone if any of its snapshots is stale. */
  guardSnapshots?: true;
  changes: Array<{
    recordId: string;
    before: LifeRecord | null;
    after: LifeRecord | null;
  }>;
}

export interface RevisionRecord {
  id: string;
  recordId: string;
  timestamp: string;
  title: string;
  content: string;
  label?: string; // Optional user-named checkpoint label
}

export interface TimeLedgerEntry {
  id: string;
  workspaceId: string;
  sourceType: 'timer' | 'pomodoro' | 'interval' | 'stopwatch' | 'manual';
  label: string;
  linkedRecordId?: string | null;
  startedAt: string;
  endedAt: string;
  activeSeconds: number;
  date: string; // YYYY-MM-DD
  notes?: string;
  laps?: number[]; // ms
}

export interface SyncConflict {
  id: string;
  recordId: string;
  localRecord: LifeRecord;
  remoteRecord: LifeRecord;
  createdAt: string;
  resolved: boolean;
  /** A resolved recovery receipt prevents the same archived operation from reopening. */
  alarmRecoveryReceipt?: 'applied' | 'discarded' | 'discarded-existing';
}

export interface WorkspaceProfile {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export interface FamilyProfile {
  id: string;
  name: string;
  emoji: string;
  color: string;
  role: 'parent' | 'member' | 'kid';
}

export interface EventCategoryDef {
  id: string;
  name: string;
  emoji: string;
  color: string;
}

export type ChimeStyle = 'soft' | 'bell' | 'marimba' | 'classic_alarm' | 'woodblock' | 'bright';

/** Prompt 2.1 (MUSIC-21-14): the built-in mini-player layouts, from smallest to largest. */
export type MiniPlayerLayoutId = 'collapsed' | 'compact' | 'standard' | 'expanded';

export type MobileLayoutMode = 'adaptive' | 'portrait' | 'portrait_landscape' | 'desktop_zoom';

export type ChronometerNotificationAction =
  | 'pause_resume'
  | 'stop'
  | 'reset'
  | 'lap'
  | 'add_quick'
  | 'sub_quick'
  | 'add_1m'
  | 'sub_1m'
  | 'restart'
  | 'open';

export type AndroidAudioStreamCategory = 'alarm' | 'notification' | 'media';

export type AlarmMusicInteractionPolicy = 'pause' | 'duck' | 'continue' | 'fade_out';

export interface AudioRoutingPreferences {
  alarmsStream: AndroidAudioStreamCategory; // default 'alarm'
  timerCompletionStream: AndroidAudioStreamCategory; // default 'alarm'
  pomodoroCompletionStream: 'alarm' | 'notification'; // default 'alarm'
  stopwatchLapStream: 'notification' | 'media'; // default 'notification'
  remindersStream: AndroidAudioStreamCategory; // default 'notification'
  musicStream: 'media'; // always 'media'
  soundscapesStream: 'media'; // always 'media'
  alarmMusicPolicy: AlarmMusicInteractionPolicy; // default 'duck'
  duckLevelPct: number; // 5..80, default 25
  autoResumeMusicAfterAlert: boolean; // default true (only if music was actually playing before alert!)
}

export type NotificationCategoryId =
  | 'music'
  | 'alarms'
  | 'timers'
  | 'stopwatch'
  | 'focus'
  | 'reminders'
  | 'updates';

export type NotificationDetailLevel = 'full' | 'compact' | 'private';

export interface NotificationCategoryPrefs {
  /** Information detail shown: full context, compact 1-line summary, or private generic copy. */
  detailLevel?: NotificationDetailLevel;
  /** Hide personal/sensitive details on lock screen where supported by the OS channel or notification payload. */
  hideSensitiveOnLockScreen?: boolean;
  /** Enabled quick actions constrained to the actions supported by this category today. */
  enabledActions?: string[];
}

export interface NotificationPreferences {
  enabled: boolean;
  soundEnabled: boolean;
  osPushEnabled: boolean;
  ntfyRelayEnabled: boolean;
  vibrateEnabled?: boolean;
  quietHoursEnabled?: boolean;
  quietHoursStart?: string; // HH:MM e.g. '22:00'
  quietHoursEnd?: string; // HH:MM e.g. '07:00'
  volume: number; // 0..100
  chimeStyle: ChimeStyle;
  notifyTimers: boolean;
  notifyAlarms: boolean;
  notifyEvents: boolean;
  eventLeadMinutes: number; // minutes before event start (0..180)
  notifyChores: boolean;
  choreReminderTime: string; // HH:MM daily chore digest/alert
  notifyStopwatch: boolean;
  stopwatchIntervalMin: number; // notify every N minutes during stopwatch (0 = off)
  // Ongoing / silent lock-screen status & Android chronometer notifications
  persistentClockNotification?: boolean;
  persistentTimerNotification?: boolean;
  persistentStopwatchNotification?: boolean;
  persistentUpcomingAlarmNotification?: boolean;
  /** Zero keeps ringing until an explicit action. */
  alarmMaxRingMinutes?: import('../../server/alarmOccurrenceState.js').AlarmRingMinutes;
  alarmAutoSnoozeOnExpiry?: boolean;
  /** Prompt 2.4-F1: rolling window duration in hours for the upcoming-alarm overview (default 12, range 1..48). */
  upcomingAlarmWindowHours?: number;
  /** Prompt 2.4-F1: show individual native `Skip this one` actions on Android upcoming alarm notifications (default true). */
  upcomingAlarmShowActions?: boolean;
  /** Prompt 2.4-F1: Android upcoming alarm notification presentation (`'grouped'` summary + child cards, or `'summary_only'`). */
  upcomingAlarmGroupMode?: 'grouped' | 'summary_only';
  /** Prompt 2.4-F1: optional independent individual pre-alarm reminder before an alarm rings (distinct from the rolling overview). */
  alarmAdvanceReminderEnabled?: boolean;
  /** Prompt 2.4-F1: minutes before an alarm triggers to post the optional advance reminder (default 15, range 1..120). */
  alarmAdvanceReminderMin?: number;
  timerNotificationActions?: ChronometerNotificationAction[];
  stopwatchNotificationActions?: ChronometerNotificationAction[];
  // Enhanced large live timer & stopwatch notification controls
  liveChronometerEnabled?: boolean;
  timerQuickAddSec?: number; // 15 | 30 | 60 | 300 | 600 | custom
  timerNotificationLayout?: 'compact' | 'expanded';
  timerCustomLayoutEnabled?: boolean;
  timerShowProgressBar?: boolean;
  timerGroupMode?: 'individual' | 'grouped';
  timerCompletedBehavior?: 'alert_until_dismissed' | 'auto_clear' | 'keep_summary';
  timerLockScreenVisible?: boolean;
  audioRouting?: AudioRoutingPreferences;
  /** Prompt 2.1 (Checkpoint F): shared per-category detail, lock-screen privacy & quick-action preferences. */
  categoryPrefs?: Partial<Record<NotificationCategoryId, NotificationCategoryPrefs>>;
}

export type CustomWidgetType =
  | 'events'
  | 'tasks'
  | 'chores'
  | 'note'
  | 'counters'
  | 'timers'
  | 'links'
  | 'weather'
  | 'alarms'
  | 'habits'
  | 'smart_home'
  | 'music';

export interface CustomTabWidget {
  id: string;
  type: CustomWidgetType;
  title: string;
  spanFull?: boolean;
  accentColor?: string;
  limit?: number;
  filterCategory?: string;
  filterRoom?: string;
  filterTag?: string;
  filterPriority?: string;
  onlySharedImportant?: boolean;
  noteContent?: string;
  counters?: Array<{ id: string; label: string; value: number; target?: number; unit?: string; step?: number }>;
  timerPresets?: Array<{ id?: string; label: string; seconds: number; customSound?: string }>;
  links?: Array<{ id: string; label: string; emoji?: string; targetView?: NavView; targetCustomTabId?: string; url?: string }>;
  smartHomeEntityIds?: string[];
  musicSavedViewId?: string;
}

export interface CustomTabDef {
  id: string;
  name: string;
  emoji: string;
  color: string;
  layout: 'grid' | 'single';
  widgets: CustomTabWidget[];
}

export interface CalendarLayerDef {
  id: string;
  name: string;
  emoji: string;
  color: string;
  visible: boolean;
}

export interface CalendarViewPrefs {
  intervalMin: number; // 1, 2, 5, 10, 15, 20, 30, 45, 60, 120, 180, 240, or custom
  majorGridIntervalMin: number; // e.g., 60
  showMajorGrid: boolean;
  showMinorGrid: boolean;
  gridThicknessPx: number;
  majorLineColor: string;
  minorLineColor: string;
  gridOpacity: number; // 0.1..1
  gridLineStyle: 'solid' | 'dashed';
  timeLabelEveryMin: number; // 15, 30, 60, 120, 240
  adaptiveText: boolean;
  minFontPx: number;
  maxFontPx: number;
  visibleStartHour: number; // 0..23
  visibleEndHour: number; // 1..24
  overlapPolicy: 'allow' | 'side_by_side' | 'auto_resize' | 'prevent' | 'warn' | 'stack' | 'condensed';
  dayMinWidthPx: number;
  verticalScrollMode?: 'full_page' | 'inner_scroll';
  horizontalScrollMode?: 'scroll' | 'fit';
  compactHeader?: boolean;
  defaultEventDurationMin?: number;
  showWeekNumbers?: boolean;
  showTaskPills?: boolean;
  showChorePills?: boolean;
}

export type ItemTitleClickAction = 'edit_title' | 'open_details' | 'toggle_done';

export interface ModuleCustomizationPrefs {
  taskTitleClickAction: ItemTitleClickAction;
  choreTitleClickAction: ItemTitleClickAction;
  defaultTaskPriority: 'none' | 'low' | 'medium' | 'high' | 'urgent';
  defaultTaskEstimateMin: number;
  showTaskEstimates: boolean;
  showSubtaskProgress: boolean;
  compactTaskCards: boolean;
  defaultChoreIntervalDays: number;
  /** Prompt 2.4-F1: default recurrence value for new chores paired with `defaultChoreIntervalUnit`. */
  defaultChoreIntervalValue?: number;
  /** Prompt 2.4-F1: default recurrence unit for new chores (defaults to `'days'`). */
  defaultChoreIntervalUnit?: ChoreIntervalUnit;
  /** Prompt 2.4-F1: global default snooze value for chores following the global default (preserves 2 days). */
  defaultChoreSnoozeValue?: number;
  /** Prompt 2.4-F1: global default snooze unit for chores following the global default (defaults to `'days'`). */
  defaultChoreSnoozeUnit?: ChoreIntervalUnit;
  defaultChoreRoom: string;
  showChoreFreshnessBar: boolean;
  showChoreExplanation: boolean;
  autoDeductSuppliesDefault: boolean;
  noteFontFamily: 'sans' | 'serif' | 'mono';
  noteFontSizePx: number;
  noteEditorWidth: 'narrow' | 'standard' | 'wide';
  showNoteWordStats: boolean;
  defaultNoteViewMode: 'edit' | 'split' | 'preview';
  autoTimestampNewNotes: boolean;
  todayShowKpis: boolean;
  todayShowQuickAdd: boolean;
  todayShowFreeTime: boolean;
  todayShowTop3: boolean;
  todayShowChecklist: boolean;
  todayShowNotes: boolean;
  todayShowTonight: boolean;
  todayShowGratitude: boolean;
  todayShowFacts: boolean;
  defaultTimerAutoRepeat: boolean;
  stopwatchPrecision: 'milliseconds' | 'centiseconds' | 'seconds';
  stopwatchHighlightExtremes: boolean;
  defaultAlarmSnoozeMin: number;
  defaultAlarmProfile: 'gentle' | 'persistent' | 'urgent';
  defaultAlarmRampSec: number;
  showNextAlarmCountdown: boolean;
}

export type InterfaceMode = 'simple' | 'advanced';

export type AdvancedFeatureKey =
  | 'independent_daily_notes'
  | 'task_carry_forward'
  | 'advanced_calendar_tools'
  | 'advanced_task_filters'
  | 'chore_analytics'
  | 'diary_trackers'
  | 'extra_modules'
  | 'studios_and_lab'
  | 'automations'
  | 'smart_home'
  | 'ai_assistant'
  | 'music';

export type ViewDataScope = 'personal' | 'shared' | 'combined';

export type PlanTier = 'free' | 'pro' | 'owner';

export interface EntitlementState {
  tier: PlanTier;
  source: 'default_free' | 'play_billing' | 'signed_owner_license' | 'self_hosted_owner';
  distributionChannel?: 'self_hosted' | 'play_store';
  sku?: string;
  purchaseToken?: string;
  verifiedAt?: string | null;
  expiresAt?: string | null;
  productId?: string | null;
  licenseId?: string | null;
  ownerLabel?: string | null;
  ownerSubject?: string | null;
  offlineGraceUntil?: string | null;
}

export interface MobileNavLayoutConfig {
  rows: 1 | 2;
  iconsPerRow: 3 | 4 | 5 | 6;
  iconSize: 'compact' | 'normal' | 'large';
  labelMode: 'icon_and_label' | 'icon_only';
  showMoreButton: boolean;
  secondaryRowCollapsed: boolean;
}

export type ConnectionServiceKind =
  | 'planaday_sync'
  | 'planaday_storage'
  | 'navidrome'
  | 'home_assistant'
  | 'ollama'
  | 'local_ai'
  | 'gpu_ocr'
  | 'image_processing'
  | 'notifications_ntfy'
  | 'metadata_fingerprinting'
  | 'custom';

export type EndpointNetworkType =
  | 'lan_ip'
  | 'lan_host'
  | 'tailscale_ip'
  | 'tailscale_magicdns'
  | 'remote_https'
  | 'reverse_proxy'
  | 'custom';

export type EndpointTrustStatus = 'verified' | 'user_approved' | 'unverified' | 'quarantined';

export type ConnectionStatusIndicator =
  | 'connected_local'
  | 'connected_tailscale'
  | 'connected_remote'
  | 'connecting'
  | 'offline'
  | 'auth_required'
  | 'server_unavailable'
  | 'identity_mismatch'
  | 'connection_error'
  | 'unconfigured'
  // Independent Prompt 1.10 review: configured, but not contacted since start-up or since the last network change.
  | 'not_checked';

/**
 * How a logical service card relates to real network traffic (independent Prompt 1.10 review).
 * - `direct`: requests use this card's own endpoints.
 * - `mirrors_sync`: requests use the Planaday Sync Server endpoints; this card only reports health.
 * - `not_used`: no Planaday feature sends traffic to this service yet.
 */
export type ConnectionServiceRouting = 'direct' | 'mirrors_sync' | 'not_used';

export interface ConnectionEndpoint {
  id: string;
  name: string;
  url: string;
  type: EndpointNetworkType;
  enabled: boolean;
  priority: number;
  trustStatus?: EndpointTrustStatus;
  quarantineReason?: string;
  expectedIdentity?: string;
  lastVerifiedIdentity?: string;
  lastVerifiedAt?: string;
  addedAt?: string;
  updatedAt?: string;
}

export interface ConnectionServiceProfile {
  serviceId: string;
  serviceKind: ConnectionServiceKind;
  logicalServerId: string;
  name: string;
  endpoints: ConnectionEndpoint[];
  priorityOrder: EndpointNetworkType[];
  preferredEndpointId?: string | null;
  timeoutMs?: number;
  probeTimeoutMs?: number;
  retryBackoffBaseMs?: number;
  cooldownMs?: number;
  failbackCooldownMs?: number;
  allowAutoFailback?: boolean;
  useServerProxy?: boolean;
  profileScope?: string;
  boundAccountKey?: string;
  boundWorkspaceId?: string;
  expectedIdentity?: string;
  routing?: ConnectionServiceRouting;
}

export interface ConnectionManagerConfig {
  schemaVersion: 1;
  defaultPriorityOrder: EndpointNetworkType[];
  defaultProbeTimeoutMs: number;
  defaultRequestTimeoutMs: number;
  defaultCooldownMs: number;
  defaultFailbackCooldownMs: number;
  allowAutoFailback: boolean;
  services: Record<string, Partial<ConnectionServiceProfile>>;
}

export interface HomeAssistantConfig {
  enabled: boolean;
  localUrl: string;
  remoteUrl: string;
  endpoints?: ConnectionEndpoint[];
  timeoutMs?: number;
  expectedLocationName?: string;
  useServerProxy: boolean;
  dashboardPath: string;
  pinnedEntityIds: string[];
  allowEmbeddedDashboard: boolean;
  showOnToday?: boolean;
  showOnHome?: boolean;
  showOnQuickGlance?: boolean;
}

export interface AiConfig {
  enabled?: boolean;
  provider: 'ollama' | 'openai_compatible' | 'anthropic' | 'gemini';
  endpoint: string;
  endpoints?: ConnectionEndpoint[];
  timeoutMs?: number;
  defaultModel: string;
  fastModel?: string;
  planningModel?: string;
  visionModel?: string;
  allowExternalData: boolean;
  useServerProxy: boolean;
}

export type MusicStreamQuality = 'original' | 'high_320' | 'balanced_192' | 'saver_128' | 'opus_96';

export interface NavidromeServerConfig {
  id: string;
  name: string;
  localUrl: string; // e.g., http://planner.example:3000
  remoteUrl: string; // e.g., https://remote.example or https://music.example.com
  endpoints?: ConnectionEndpoint[];
  username: string;
  authMode: 'token' | 'legacy';
  useServerProxy: boolean;
  logicalLibraryId?: string;
  /** Prompt 1.8: earlier logical library IDs of this library on this device, kept as aliases after linking. */
  legacyLogicalLibraryIds?: string[];
  profileId?: string; // isolates wife's & user's own Navidrome accounts cleanly!
  timeoutMs?: number;
  lastServerVersion?: string;
  expectedServerType?: string;
  openSubsonicExtensions?: string[];
  // Password is NEVER stored here — encrypted in secureVault under `navidrome_pwd_<id>`
}

export interface MusicArtworkOverridePayload {
  logicalLibraryId: string;
  serverId?: string;
  profileScope: string;
  targetScope: 'album' | 'track';
  targetId: string;
  albumId?: string;
  albumName?: string;
  artistName?: string;
  trackTitle?: string;
  state: 'active' | 'removed';
  blobHash: string | null;
  mimeType?: 'image/jpeg' | 'image/png' | 'image/webp' | null;
  width?: number | null;
  height?: number | null;
  sizeBytes?: number | null;
  revision: string;
  overrideChangedAtMs: number;
  removedAtMs?: number | null;
  preserveTrackOverrides?: boolean;
}

export type MusicShuffleMode =
  | 'uniform_random'
  | 'no_repeat'
  | 'artist_separation'
  | 'album_separation'
  | 'favor_high_rated'
  | 'favor_less_played'
  | 'rediscover_forgotten'
  | 'favor_recent_additions'
  | 'avoid_recently_played'
  | 'avoid_frequently_skipped'
  | 'balanced_discovery'
  | 'album_shuffle';

export interface MusicShuffleWeights {
  ratingWeight: number;       // 0..1
  lessPlayedWeight: number;   // 0..1
  forgottenWeight: number;    // 0..1
  recentAddWeight: number;    // 0..1
  skipPenaltyWeight: number;  // 0..1
  artistSeparationGap: number; // 1..8 tracks
  albumSeparationGap: number;  // 1..8 tracks
}

export interface MusicRadioPreferences {
  size: number;                  // 15..200
  artistDiversity: number;       // 0..1
  genreDiversity: number;        // 0..1
  minRatingHalfStars: number;    // 0..20 (0 = any)
  excludeRecentlyPlayedDays: number; // 0..180
  includeUnrated: boolean;
  discoveryWeight: number;       // 0..1
  continuousExtension: boolean;
}

export interface MusicStatsThresholds {
  qualifiedPlayMinSec: number;   // default 30s
  qualifiedPlayMinPct: number;   // default 50%
  completedMinPct: number;       // default 80%
  earlySkipMaxPct: number;       // default 20%
  earlySkipMaxSec: number;       // default 30s
}

export interface MusicSavedLibraryView {
  id: string;
  name: string;
  emoji?: string;
  sortField: string;
  sortDir: 'asc' | 'desc';
  secondarySortField?: string;
  visibleColumns?: string[];
  viewStyle?: 'grid' | 'list' | 'compact' | 'detailed' | 'table';
  pinnedToNav?: boolean;
  pinnedToDashboard?: boolean;
  filters: Record<string, unknown>;
}

export interface MusicForgottenFavoritesCriteria {
  minRatingHalfStars: number; // default 16 (8.0★)
  minHistoricalPlays: number; // default 2
  minDaysSinceLastPlayed: number; // default 30
}

export interface MusicCustomMilestoneDef {
  id: string;
  title: string;
  metric:
    | 'hours'
    | 'unique_songs'
    | 'qualified_plays'
    | 'artists'
    | 'rated_songs'
    | 'completed_albums'
    | 'streak_days'
    | 'genres';
  target: number;
  notify?: boolean;
}

export interface MusicRecommendationWeights {
  ratingWeight: number;       // 0..1
  recencyWeight: number;      // 0..1
  discoveryWeight: number;    // 0..1
  completionWeight: number;   // 0..1
  skipPenaltyWeight: number;  // 0..1
  genreAffinityWeight: number; // 0..1
}

export interface MusicRatingQueuePrefs {
  autoAdvanceOnRate: boolean;
  previewSeconds: number; // 0 = full song, else 15/30/45/60
  fullSongMode: boolean;
}

export interface MusicEqCustomPreset {
  id: string;
  name: string;
  bandsDb: number[];
  preampDb: number;
  updatedAt: string;
}

export interface MusicConfig {
  performance?: import('./musicPerformance').MusicPerformancePreferences;
  playerLayouts?: import('./musicPlayerLayouts').PlayerLayoutPreferences;
  playerDisplay?: {
    layout?: 'compact' | 'balanced' | 'artwork' | 'advanced';
    showVolume?: boolean;
    showRating?: boolean;
    showAlbum?: boolean;
    showQuality?: boolean;
    showActions?: boolean;
    artworkSize?: 'small' | 'medium' | 'large';
    controlSize?: 'standard' | 'large';
    showElapsed?: boolean;
    showRemaining?: boolean;
  };
  enabled: boolean;
  servers: NavidromeServerConfig[];
  activeServerId: string | null;
  streamQuality: MusicStreamQuality;
  downloadQuality: MusicStreamQuality;
  wifiOnlyDownloads: boolean;
  autoDownloadPlaylistIds: string[];
  autoDownloadSmartPlaylistIds?: string[];
  maxOfflineStorageMb: number; // default 2048 MB
  gaplessEnabled: boolean;
  crossfadeSec: number; // 0..12
  replayGainMode: 'off' | 'track' | 'album';
  normalizeVolume: boolean;
  eqEnabled: boolean;
  eqPreset: string;
  eqBandsDb: [number, number, number, number, number]; // 60Hz, 230Hz, 910Hz, 3.6kHz, 14kHz
  /** Prompt 1.10B: Pure Audio bypasses optional processing; Custom applies the settings below. Absent means Custom. */
  audioMode?: 'custom' | 'pure';
  /** Prompt 1.10B: ten bands (31 Hz to 16 kHz). eqBandsDb stays as a five-band mirror for 5.0.20 and earlier. */
  eqBands10Db?: number[];
  /** The five-band values written with eqBands10Db, used to detect an edit made by an older version. */
  eqLegacyMirror?: number[];
  eqPreampDb?: number;
  eqCustomPresets?: MusicEqCustomPreset[];
  /** Loudness normalization target in LUFS (default -18, the ReplayGain reference). */
  normalizationTargetLufs?: number;
  compressorEnabled?: boolean;
  compressorStrength?: 'light' | 'medium' | 'strong';
  limiterEnabled?: boolean;
  /** Automatic headroom for equalizer and preamp boosts. Absent means on. */
  clippingProtection?: boolean;
  /** Route-specific stream quality. An absent route uses streamQuality. */
  streamQualityByRoute?: { wifi?: MusicStreamQuality; mobile?: MusicStreamQuality; tailscale?: MusicStreamQuality };
  /** When an original file cannot be decoded on this device: play a 320 kbps transcode (labelled) or stop with an explanation. */
  originalFallback?: 'transcode' | 'stop';
  aiffPcmFallback?: boolean;
  visualizerEnabled: boolean;
  visualizerStyle: 'bars' | 'wave' | 'ambient';
  miniPlayerPosition: 'bottom' | 'sidebar' | 'topbar' | 'hidden';
  /** Prompt 2.1: Standard joins the built-in layouts. A device may choose its own per presentation mode (DeviceLocalPrefs). */
  miniPlayerLayout?: MiniPlayerLayoutId;
  /** Prompt 2.1 (MUSIC-21-18): the song information each surface shows, in order. */
  infoFields?: Partial<Record<import('./musicInfoFields').MusicInfoSurface, import('./musicInfoFields').MusicInfoFieldId[]>>;
  miniPlayerControls?: Array<'artwork' | 'progress' | 'rating' | 'favorite' | 'shuffle' | 'repeat' | 'queue'>;
  swipeArtworkToSkip?: boolean;
  mediaNotificationDestination?: 'player' | 'track' | 'details' | 'rating' | 'music' | 'previous';
  playbackSource?: 'prefer_download' | 'prefer_stream';
  layoutMode: 'simple' | 'advanced';
  libraryViewStyle: 'grid' | 'list' | 'compact' | 'detailed' | 'table';
  albumArtAccent: boolean;
  showOnToday: boolean;
  showOnHome: boolean;
  showStatsInSpreads: boolean;
  scrobbleNavidrome: boolean;
  scrobbleLastFm: boolean;
  scrobbleListenBrainz: boolean;
  pomodoroPlaylistId?: string | null;
  workoutPlaylistId?: string | null;
  relaxPlaylistId?: string | null;
  chorePlaylistId?: string | null;
  haDefaultMediaPlayerEntityId?: string | null;
  // Enhanced Music Organization, Ratings, Shuffle, Radio, Analytics & Media Notification Controls
  syncRatingsToNavidrome?: boolean;
  allowHalfStarMinimum?: boolean; // allow 0.5-star ratings in addition to 1.0..10.0
  shuffleMode?: MusicShuffleMode;
  shuffleWeights?: MusicShuffleWeights;
  /**
   * Prompt 2.1: when a shuffle queue ends, start a new complete cycle of the same selection, offline included.
   * Off keeps a finite shuffle finite (Repeat All on a shuffle queue also continues with a new cycle).
   */
  continuousShuffle?: boolean;
  radioPrefs?: MusicRadioPreferences;
  statsThresholds?: MusicStatsThresholds;
  librarySortField?: string;
  librarySortDir?: 'asc' | 'desc';
  librarySecondarySortField?: string;
  libraryVisibleColumns?: string[];
  libraryColumnWidths?: Record<string, number>;
  librarySavedViews?: MusicSavedLibraryView[];
  mediaNotificationActions?: Array<'favorite' | 'rate_up' | 'rate_down' | 'quick_rate' | 'shuffle' | 'repeat'>;
  // Expanded Analytics, Discovery, Duplicates, Goals, Milestones, Calendar & Personalization
  forgottenFavoritesCriteria?: MusicForgottenFavoritesCriteria;
  smartPlaylistRefreshMode?: 'reactive' | 'on_open' | 'manual';
  excludeDuplicatesFromShuffle?: boolean;
  excludeDuplicatesFromSmartPlaylists?: boolean;
  customMilestones?: MusicCustomMilestoneDef[];
  milestoneNotificationsEnabled?: boolean;
  showListeningInCalendar?: boolean; // OFF by default: keeps listening separate from scheduled events unless opted-in
  ratingQueuePrefs?: MusicRatingQueuePrefs;
  recommendationWeights?: MusicRecommendationWeights;
  /** Prompt 1.8: shared account ratings (default) or separate ratings on this device. */
  ratingScope?: 'shared' | 'device';
  /** Prompt 1.8: device selection for statistics, history and rating views (empty = All My Devices). */
  statsDeviceFilter?: string[];
}

export interface SchedulingContextDef {
  id: string;
  name: string;
  emoji: string;
  color: string;
  days: number[]; // 0=Sun..6=Sat
  startTime: string; // HH:MM
  endTime: string; // HH:MM
}

export interface DailyNoteSectionDef {
  id: string;
  title: string;
  emoji: string;
  visible: boolean;
  schedule: 'daily' | 'weekdays' | 'weekends';
}

export interface CustomDiaryCategoryDef {
  id: string;
  name: string;
  kind: 'rating' | 'counter' | 'duration' | 'measurement' | 'checkbox' | 'text';
  unit?: string;
  min?: number;
  max?: number;
}

export type ClockDesignId =
  | 'analog_traditional'
  | 'analog_minimal'
  | 'digital'
  | 'retro_digital'
  | 'modern_minimal'
  | 'decorative';

export interface ClockVisualConfig {
  design: ClockDesignId;
  showSeconds: boolean;
  sizePx: number;
  accentColor: string;
  bgColor: string;
  borderStyle: 'solid' | 'double' | 'none';
  numberStyle: 'arabic' | 'roman' | 'dots' | 'none';
}

export interface WorkspaceScheduleRule {
  id: string;
  name: string;
  emoji: string;
  color: string;
  workspaceId: string;
  days: number[]; // 0..6
  startTime: string; // HH:MM
  endTime: string; // HH:MM
  defaultView?: NavView;
  hiddenViews?: NavView[];
  taskContextId?: string | null;
  clockDesign?: ClockDesignId;
}

export interface ReusableTaskTypeDef {
  id: string;
  name: string;
  defaultEstimateMin: number;
  category?: string;
}

export type SyncMode = 'smart' | 'manual' | 'scheduled' | 'continuous' | 'offline';

export interface SyncPolicyConfig {
  mode: SyncMode;
  inactivityDelaySec: number; // default 10s
  maxDelaySec: number; // default 120s max postponement cap
  scheduledIntervalMin: number; // default 15m
  wifiOnly: boolean;
  chargingOnly: boolean;
  selectiveWorkspaceIds: string[]; // empty = all workspaces
}

export interface GpuConfig {
  enabled: boolean;
  privacyOptIn: boolean;
  preferredModel: 'paddleocr' | 'vlm_handwriting' | 'auto';
  memoryLimitMb: number; // e.g. 6144 MB safe default for 8GB RTX 5050
  preferLocalFallback: boolean;
  endpoints?: ConnectionEndpoint[];
  imageEndpoints?: ConnectionEndpoint[];
  timeoutMs?: number;
  useSyncServerProxy?: boolean;
}

export interface SyncFallbackEndpoint {
  url: string;
  enabled: boolean;
  id?: string;
  name?: string;
  type?: EndpointNetworkType;
  trustStatus?: EndpointTrustStatus;
}

export interface AppSettings {
  id: 'app-settings';
  deviceId: string;
  activeWorkspaceId: string;
  workspaces: WorkspaceProfile[];
  // Family Member Profiles & Sharing
  familyProfiles: FamilyProfile[];
  activeProfileId: string; // 'all' for Combined Household or a specific FamilyProfile.id
  // Selectable Event Categories
  eventCategories: EventCategoryDef[];
  // User-Created Sidebar Custom Tabs
  customTabs: CustomTabDef[];
  // Custom Branding & Deep Personalization
  plannerTitle: string;
  cardRadius: 'sharp' | 'soft' | 'cozy';
  mobileLayoutMode: MobileLayoutMode;
  uiScalePct: number; // 80..130
  hiddenSidebarViews: NavView[];
  collapsedSidebarGroups?: string[];
  creationMode?: 'simple' | 'standard' | 'advanced';
  operatingMode: OperatingMode;
  syncServerUrl: string; // Primary URL: empty in same-origin Docker browser, or e.g. http://planner.example:3000
  syncFallbackUrl: string; // Optional Tailscale / Remote fallback URL: e.g. http://100.x.y.z:3000 or https://remote.example
  syncFallbackEndpoints?: SyncFallbackEndpoint[]; // Extra addresses for this logical Planaday server, ordered by preference.
  /** Random markers for credentials held in the secure vault (Prompt 1.6). Not secret. */
  credentialRefs?: Partial<Record<'syncAuthToken' | 'ntfyPushUrl', string>>;
  legacySignInMayBeExposed?: boolean;
  legacyNotificationMayBeExposed?: boolean;
  credentialRotatedAt?: string;
  syncAuthToken?: string; // Paired device Bearer token stored in IndexedDB (never localStorage) (PD-004 / PF-04)
  lastSyncSeq: number;
  /** Workspace selection fingerprint associated with the pull cursor; absent on older installs. */
  lastSyncScopeKey?: string;
  lastSyncAt: string | null;
  lastSyncServerId?: string; // Bound sync server identity (PD-003)
  lastSyncEpoch?: number; // Bound sync epoch (PD-003)
  restoredFromBackupAt?: string | null; // Marks freshly restored client requiring replacement-server reconciliation (PD-003)
  // v4.2.0 Intelligent Activity-Aware Sync & Optional Self-Hosted RTX 5050 GPU Config
  syncPolicy?: SyncPolicyConfig;
  gpuConfig?: GpuConfig;
  // Weather (live Open-Meteo when online + cached offline fallback)
  weatherEnabled: boolean;
  weatherLocationName: string;
  weatherLat: number | null;
  weatherLon: number | null;
  weatherUnit: 'F' | 'C';
  cachedWeather: WeatherSnapshot | null;
  // Deeper Per-Module Personalization
  factTopicFilter: string;
  customTimerPresets: Array<{ id: string; label: string; seconds: number }>;
  customMoods: string[];
  customDiaryPrompts: string[];
  customThoughtPrompts: string[];
  customRingtones: Array<{ hash: string; name: string }>;
  customNotebooks: Array<{ id: string; name: string; color: string }>;
  customMealFavorites: string[];
  defaultCurrency: string;
  // Phase 3 Calendar, Tasks & Intelligent Scheduling
  calendars?: CalendarLayerDef[];
  calendarPrefs?: CalendarViewPrefs;
  maxFavorites?: number | null; // null = unlimited; default 3
  autoCarryOverTasks?: boolean;
  preferredDailyEndTime?: string; // e.g. '21:00'
  allowSchedulePastEndTime?: boolean;
  schedulingContexts?: SchedulingContextDef[];
  reusableTaskTypes?: ReusableTaskTypeDef[];
  // Phase 4 Today, Quick Glance & Diary Customization
  customDailyNoteSections?: DailyNoteSectionDef[];
  dailyNotesMode?: DailyNotesMode;
  todayUpcomingDays?: number;
  todayCompactMode?: boolean;
  diaryRatingScale?: { min: number; max: number; step: number };
  customDiaryCategories?: CustomDiaryCategoryDef[];
  quickGlanceWidgets?: string[];
  quickGlanceActions?: string[];
  // Phase 5 Clock Designs
  clockConfig?: ClockVisualConfig;
  // Phase 6 Schedule-Based Workspace Layouts
  workspaceSchedules?: WorkspaceScheduleRule[];
  autoWorkspaceScheduleEnabled?: boolean;
  manualWorkspaceOverrideId?: string | null;
  // Personalization
  themePresetId: string;
  customTokens: ThemeTokens;
  colorScheme: ColorSchemePreference;
  contrastLevel: 'AA' | 'AAA';
  paperMaterial: PaperMaterial;
  spreadPaperOverrides: Record<string, PaperMaterial>;
  paperGrain: boolean;
  bookSpineShadow: boolean;
  binderTabs: boolean;
  fontPairing: FontPairing;
  fontSizePx: number; // 12..24
  lineHeight: number; // 1.3..1.9
  density: DensityMode;
  iconPack: 'line' | 'filled' | 'emoji';
  reducedMotion: boolean;
  hapticsEnabled: boolean;
  rtl: boolean;
  locale: string; // e.g. 'en-US' or 'en-GB'
  // Logical day & calendar
  dayBoundaryHour: number; // 0..6 (e.g. 0 = midnight, 4 = 4:00 AM)
  weekStartsOn: 0 | 1; // 0=Sun, 1=Mon
  showWeekends: boolean;
  defaultTimeZone: string;
  secondaryTimeZone: string;
  timeFormat: '12h' | '24h';
  dailyCapacityHours: number;
  openBookLayout: boolean;
  showFactsWidget: boolean;
  customFactsDeck: Array<{ id: number; topic: string; text: string }>;
  // Modules & navigation
  enabledModules: Record<ModuleId, boolean>;
  startupView?: NavView;
  calendarDateClickAction?: 'open_day' | 'preview';
  spreadPreferences?: {
    dailyLayout?: 'open_book' | 'focused' | 'compact';
    weeklyLayout?: 'grid' | 'cards' | 'agenda';
    monthlyLayout?: 'grid' | 'split' | 'agenda';
    yearlyLayout?: 'months' | 'pixels' | 'milestones';
    visibleSections?: Record<string, boolean>;
  };
  mobilePrimaryTabs: string[]; // 2..5 primary bottom tabs (NavView | custom:<id>) + permanent More
  mobileNavCustomLabels?: Record<string, string>;
  mobileNavFavorites?: string[];
  mobileNavRecentViews?: string[];
  mobileNavScope?: 'synced' | 'device';
  activeContextModeId: string | null;
  lowEnergyMode: boolean;
  onboardingCompleted: boolean;
  // Home layout widget order
  homeWidgets: string[];
  todayLeftWidgets: string[];
  todayRightWidgets: string[];
  // Optional BYOK AI
  aiEnabled: boolean;
  aiEndpoint: string;
  aiApiKey: string;
  aiModel: string;
  // Background alarm, event, chore, stopwatch & timer notification controls
  notificationsEnabled: boolean;
  notificationPrefs: NotificationPreferences;
  ntfyPushUrl: string; // e.g., https://ntfy.sh/my-private-dayplana-alerts
  // Keyboard shortcut overrides
  shortcuts: Record<string, string>;
  // Favorites & recents for stickers
  favoriteStickerIds: string[];
  recentStickerIds: string[];
  // Per-module deep customization preferences
  modulePrefs?: ModuleCustomizationPrefs;
  // Simple vs Advanced interface mode (decoupled from commercial entitlements!)
  interfaceMode?: InterfaceMode;
  /**
   * Prompt 2.4 (UX-24-K1): saved layout profiles of this installation. Presentation preferences only; which profile a
   * device uses is chosen on that device (DeviceLocalPrefs.layout), never applied automatically.
   */
  layoutProfiles?: import('./layout/layoutPrefs').LayoutProfile[];
  simpleModeOverrides?: Partial<Record<AdvancedFeatureKey, boolean>>;
  carryForwardTasksInSimpleMode?: boolean;
  // Family sharing view scope & signed-in server user identity
  activeViewScope?: ViewDataScope;
  signedInUserId?: string | null;
  signedInUsername?: string | null;
  signedInDisplayName?: string | null;
  signedInRole?: 'owner' | 'member' | null;
  signedInServerId?: string | null;
  // Commercial entitlement & licensing state
  entitlement?: EntitlementState;
  // Expanded customizable mobile bottom navigation
  mobileNavConfig?: MobileNavLayoutConfig;
  // Home Assistant smart home configuration (token stored encrypted via secureVault)
  homeAssistantConfig?: HomeAssistantConfig;
  // Expanded Local & BYOK AI configuration (API key stored encrypted via secureVault)
  aiConfig?: AiConfig;
  // Integrated Navidrome Music & Audio configuration (passwords encrypted via secureVault)
  musicConfig?: MusicConfig;
  // Prompt 1.10: Unified Connection Manager endpoint profiles and failover policies
  connectionManagerConfig?: ConnectionManagerConfig;
  // Independent Prompt 1.10 review: Planaday server IDs that have proved possession of this device's sign-in
  // verifier. Once a server has proved it, every address for it must prove it again before the token is sent.
  // Device-local: never restored from backups.
  syncEndpointProofServerIds?: string[];
}
