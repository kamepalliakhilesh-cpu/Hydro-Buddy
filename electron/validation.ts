import {
  AppSettings,
  DEFAULT_SETTINGS,
  MAX_DAILY_GOAL_ML,
  MAX_INTAKE_ML,
  MAX_INTERVAL_MINUTES,
  MAX_REMINDER_DURATION_SECONDS,
  MAX_SNOOZE_MINUTES,
  MessageTone,
  MIN_DAILY_GOAL_ML,
  MIN_INTERVAL_MINUTES,
  MIN_REMINDER_DURATION_SECONDS,
  MIN_SNOOZE_MINUTES,
  OverlayAction,
  ThemeMode,
  VALID_OVERLAY_ACTIONS,
  VALID_THEMES,
  VALID_TONES,
  VALID_UNITS,
  VolumeUnit,
} from './shared';
import { clampInt } from './schedule';

export const HHMM_RE = /^([01]\d|2[0-3]):[0-5]\d$/;
export const DATE_KEY_RE = /^\d{4}-\d{2}-\d{2}$/;

const UNIT_SET = new Set<string>(VALID_UNITS);
const THEME_SET = new Set<string>(VALID_THEMES);
const TONE_SET = new Set<string>(VALID_TONES);
const ACTION_SET = new Set<string>(VALID_OVERLAY_ACTIONS);

const ALLOWED_SETTINGS_KEYS = new Set<string>([
  'onboardingCompleted',
  'userName',
  'intervalMinutes',
  'dailyGoalMl',
  'unit',
  'theme',
  'reminderDurationSeconds',
  'snoozeMinutes',
  'soundEnabled',
  'remindersEnabled',
  'sleepEnabled',
  'sleepStart',
  'sleepEnd',
  'activeDays',
  'mutedSlots',
  'customTimes',
  'tone',
  'pauseOnFullscreen',
  'openAtLogin',
  'focusMode',
  'focusUntil',
]);

export function isPlainObject(val: unknown): val is Record<string, unknown> {
  return Boolean(val) && typeof val === 'object' && !Array.isArray(val);
}

/**
 * Normalizes a persisted tone string, migrating legacy aliases ('friendly', 'minimal', 'coach')
 * into canonical MessageTone values.
 */
export function normalizeTone(raw: unknown): MessageTone {
  if (typeof raw === 'string' && TONE_SET.has(raw)) {
    return raw as MessageTone;
  }
  if (raw === 'minimal' || raw === 'coach') return 'crisp';
  if (raw === 'friendly') return 'gentle';
  return DEFAULT_SETTINGS.tone;
}

export function validateSettingsPatch(raw: unknown): Partial<AppSettings> {
  if (!isPlainObject(raw)) {
    throw new Error('Settings patch must be a plain object.');
  }

  for (const key of Object.keys(raw)) {
    if (!ALLOWED_SETTINGS_KEYS.has(key)) {
      throw new Error(`Unknown settings property: ${key}`);
    }
  }

  const out: Partial<AppSettings> = {};

  if (raw.intervalMinutes !== undefined) {
    if (typeof raw.intervalMinutes !== 'number' || !Number.isFinite(raw.intervalMinutes)) {
      throw new Error('intervalMinutes must be a finite number.');
    }
    out.intervalMinutes = clampInt(
      raw.intervalMinutes,
      MIN_INTERVAL_MINUTES,
      MAX_INTERVAL_MINUTES,
      DEFAULT_SETTINGS.intervalMinutes,
    );
  }

  if (raw.dailyGoalMl !== undefined) {
    if (typeof raw.dailyGoalMl !== 'number' || !Number.isFinite(raw.dailyGoalMl)) {
      throw new Error('dailyGoalMl must be a finite number.');
    }
    out.dailyGoalMl = clampInt(
      raw.dailyGoalMl,
      MIN_DAILY_GOAL_ML,
      MAX_DAILY_GOAL_ML,
      DEFAULT_SETTINGS.dailyGoalMl,
    );
  }

  if (raw.reminderDurationSeconds !== undefined) {
    if (typeof raw.reminderDurationSeconds !== 'number' || !Number.isFinite(raw.reminderDurationSeconds)) {
      throw new Error('reminderDurationSeconds must be a finite number.');
    }
    out.reminderDurationSeconds = clampInt(
      raw.reminderDurationSeconds,
      MIN_REMINDER_DURATION_SECONDS,
      MAX_REMINDER_DURATION_SECONDS,
      DEFAULT_SETTINGS.reminderDurationSeconds,
    );
  }

  if (raw.snoozeMinutes !== undefined) {
    if (typeof raw.snoozeMinutes !== 'number' || !Number.isFinite(raw.snoozeMinutes)) {
      throw new Error('snoozeMinutes must be a finite number.');
    }
    out.snoozeMinutes = clampInt(
      raw.snoozeMinutes,
      MIN_SNOOZE_MINUTES,
      MAX_SNOOZE_MINUTES,
      DEFAULT_SETTINGS.snoozeMinutes,
    );
  }

  if (raw.unit !== undefined) {
    if (typeof raw.unit !== 'string' || !UNIT_SET.has(raw.unit)) {
      throw new Error('Invalid volume unit.');
    }
    out.unit = raw.unit as VolumeUnit;
  }

  if (raw.theme !== undefined) {
    if (typeof raw.theme !== 'string' || !THEME_SET.has(raw.theme)) {
      throw new Error('Invalid theme mode.');
    }
    out.theme = raw.theme as ThemeMode;
  }

  if (raw.tone !== undefined) {
    if (typeof raw.tone !== 'string' || !TONE_SET.has(raw.tone)) {
      throw new Error('Invalid message tone.');
    }
    out.tone = raw.tone as MessageTone;
  }

  const boolKeys = [
    'onboardingCompleted',
    'soundEnabled',
    'remindersEnabled',
    'sleepEnabled',
    'pauseOnFullscreen',
    'openAtLogin',
    'focusMode',
  ] as const;
  for (const key of boolKeys) {
    if (raw[key] !== undefined) {
      if (typeof raw[key] !== 'boolean') {
        throw new Error(`${key} must be a boolean.`);
      }
      out[key] = raw[key];
    }
  }

  if (raw.userName !== undefined) {
    if (typeof raw.userName !== 'string') {
      throw new Error('userName must be a string.');
    }
    out.userName = raw.userName.trim().slice(0, 24);
  }

  if (raw.sleepStart !== undefined) {
    if (typeof raw.sleepStart !== 'string' || !HHMM_RE.test(raw.sleepStart)) {
      throw new Error('sleepStart must be HH:mm.');
    }
    out.sleepStart = raw.sleepStart;
  }

  if (raw.sleepEnd !== undefined) {
    if (typeof raw.sleepEnd !== 'string' || !HHMM_RE.test(raw.sleepEnd)) {
      throw new Error('sleepEnd must be HH:mm.');
    }
    out.sleepEnd = raw.sleepEnd;
  }

  if (raw.activeDays !== undefined) {
    if (
      !Array.isArray(raw.activeDays) ||
      raw.activeDays.length !== 7 ||
      !raw.activeDays.every((v) => typeof v === 'boolean')
    ) {
      throw new Error('activeDays must be an array of 7 booleans.');
    }
    out.activeDays = [...raw.activeDays];
  }

  if (raw.mutedSlots !== undefined) {
    if (!Array.isArray(raw.mutedSlots) || !raw.mutedSlots.every((x) => typeof x === 'string' && HHMM_RE.test(x))) {
      throw new Error('mutedSlots must be an array of HH:mm strings.');
    }
    out.mutedSlots = Array.from(new Set(raw.mutedSlots));
  }

  if (raw.customTimes !== undefined) {
    if (!Array.isArray(raw.customTimes) || !raw.customTimes.every((x) => typeof x === 'string' && HHMM_RE.test(x))) {
      throw new Error('customTimes must be an array of HH:mm strings.');
    }
    out.customTimes = Array.from(new Set(raw.customTimes));
  }

  if (raw.focusUntil !== undefined) {
    if (raw.focusUntil !== null && (typeof raw.focusUntil !== 'number' || !Number.isFinite(raw.focusUntil))) {
      throw new Error('focusUntil must be a finite number or null.');
    }
    out.focusUntil = raw.focusUntil;
  }

  return out;
}

export function validateLogIntakeArgs(ml: unknown, label: unknown): { ml: number; label: string } {
  if (typeof ml !== 'number' || !Number.isFinite(ml) || ml <= 0) {
    throw new Error('Intake ml must be a positive finite number.');
  }
  if (label !== undefined && typeof label !== 'string') {
    throw new Error('Intake label must be a string.');
  }
  const clampedMl = Math.max(1, Math.min(MAX_INTAKE_ML, Math.round(ml)));
  const cleanLabel = typeof label === 'string' && label.trim() ? label.trim().slice(0, 32) : 'Water';
  return { ml: clampedMl, label: cleanLabel };
}

export function validateDeleteIntakeId(id: unknown): string {
  if (typeof id !== 'string' || !id.trim() || id.length > 64) {
    throw new Error('Invalid intake log ID.');
  }
  return id;
}

export function validateSnoozeMinutes(minutes: unknown, fallback: number): number {
  if (typeof minutes !== 'number' || !Number.isFinite(minutes) || minutes <= 0) {
    throw new Error('Snooze minutes must be a positive finite number.');
  }
  return clampInt(minutes, MIN_SNOOZE_MINUTES, MAX_SNOOZE_MINUTES, fallback);
}

export function validateOverlayAction(action: unknown): OverlayAction | null {
  if (typeof action !== 'string' || !ACTION_SET.has(action)) {
    return null;
  }
  return action as OverlayAction;
}

export function validateBooleanFlag(val: unknown): boolean | null {
  return typeof val === 'boolean' ? val : null;
}
