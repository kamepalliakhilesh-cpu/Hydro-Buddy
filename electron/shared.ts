export type ReminderState = 'idle' | 'remind';
export type VolumeUnit = 'ml' | 'oz';
export type MessageTone = 'gentle' | 'crisp' | 'playful';
export type ThemeMode = 'system' | 'light' | 'dark';
export type OverlayAction = 'yes' | 'remind_later' | 'no' | 'snooze';

export const ML_PER_OZ = 29.5735;
export const MAX_INTAKE_ML = 5000;
export const MIN_DAILY_GOAL_ML = 500;
export const MAX_DAILY_GOAL_ML = 6000;
export const MIN_INTERVAL_MINUTES = 1;
export const MAX_INTERVAL_MINUTES = 240;
export const MIN_SNOOZE_MINUTES = 1;
export const MAX_SNOOZE_MINUTES = 240;
export const MIN_REMINDER_DURATION_SECONDS = 10;
export const MAX_REMINDER_DURATION_SECONDS = 300;
export const STORE_SCHEMA_VERSION = 1;

export const VALID_UNITS: readonly VolumeUnit[] = ['ml', 'oz'];
export const VALID_THEMES: readonly ThemeMode[] = ['system', 'light', 'dark'];
export const VALID_TONES: readonly MessageTone[] = ['gentle', 'crisp', 'playful'];
export const VALID_OVERLAY_ACTIONS: readonly OverlayAction[] = ['yes', 'remind_later', 'no', 'snooze'];

export interface IntakeLogEntry {
  id: string;
  ml: number;
  label: string;
  time: string; // HH:mm
}

export interface DailyHistoryEntry {
  day: string;
  ml: number;
}

export interface AppSettings {
  /** Whether the first-launch welcome onboarding has been completed */
  onboardingCompleted: boolean;
  /** Optional display name entered during onboarding or in profile */
  userName: string;
  /** Reminder interval in minutes (1–240, default 15) */
  intervalMinutes: number;
  /** Daily hydration goal in ml (default 2500) */
  dailyGoalMl: number;
  /** Preferred display unit */
  unit: VolumeUnit;
  /** UI color theme preference */
  theme: ThemeMode;
  /** How long the water glass stays on screen in seconds (default 60 = 1 min) */
  reminderDurationSeconds: number;
  /** Default snooze duration in minutes (1–240, default 10) */
  snoozeMinutes: number;
  /** Optional soft chime when reminder appears (default false = silent) */
  soundEnabled: boolean;
  /** Master smart reminders toggle */
  remindersEnabled: boolean;
  /** Sleep Hours silence window toggle */
  sleepEnabled: boolean;
  /** Sleep start HH:mm */
  sleepStart: string;
  /** Sleep end HH:mm */
  sleepEnd: string;
  /** Active days Mon..Sun (index 0 = Mon, 6 = Sun) */
  activeDays: boolean[];
  /** Muted HH:mm schedule slots */
  mutedSlots: string[];
  /** Extra custom HH:mm reminder slots */
  customTimes: string[];
  /** Message tone for visual reminder notifications */
  tone: MessageTone;
  /** Auto-pause reminders when a fullscreen app is detected */
  pauseOnFullscreen: boolean;
  /** Launch automatically when signing into Windows */
  openAtLogin: boolean;
  /** Snooze / Focus Mode active */
  focusMode: boolean;
  /** Timestamp (ms) when snooze ends, or null */
  focusUntil: number | null;
}

export interface AnchorRect {
  x: number;
  y: number;
  width: number;
  height: number;
  isMaximized: boolean;
}

export interface OverlayStatePayload {
  state: ReminderState;
  todayMl: number;
  dailyGoalMl: number;
  unit: VolumeUnit;
  theme: ThemeMode;
  shouldUseDarkColors: boolean;
  tone: MessageTone;
  intervalMinutes: number;
  snoozeMinutes: number;
  soundEnabled: boolean;
  workArea: { x: number; y: number; width: number; height: number };
  screenBounds: { x: number; y: number; width: number; height: number };
  windowBounds?: { x: number; y: number; width: number; height: number };
  secondsRemaining: number;
  isExiting: boolean;
}

export interface UpdateAvailableInfo {
  version: string;
  releaseUrl: string;
}

export interface DashboardStatePayload {
  state: ReminderState;
  settings: AppSettings;
  logs: IntakeLogEntry[];
  weeklyHistory: DailyHistoryEntry[];
  todayMl: number;
  lastDrinkAt: number | null;
  secondsRemaining: number;
  nextSlotTime: string | null;
  shouldUseDarkColors: boolean;
  dataRevision: number;
  storageWarning: string | null;
  availableUpdate?: UpdateAvailableInfo | null;
}

export interface BackupActionResult {
  ok: boolean;
  cancelled?: boolean;
  message: string;
  filePath?: string;
}

export const DEFAULT_SETTINGS: AppSettings = {
  onboardingCompleted: false,
  userName: '',
  intervalMinutes: 15,
  dailyGoalMl: 2500,
  unit: 'ml',
  theme: 'light',
  reminderDurationSeconds: 60,
  snoozeMinutes: 10,
  soundEnabled: false,
  remindersEnabled: true,
  sleepEnabled: true,
  sleepStart: '23:00',
  sleepEnd: '07:00',
  activeDays: [true, true, true, true, true, true, true],
  mutedSlots: [],
  customTimes: [],
  tone: 'gentle',
  pauseOnFullscreen: true,
  openAtLogin: false,
  focusMode: false,
  focusUntil: null,
};
