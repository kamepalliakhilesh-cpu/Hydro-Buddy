import * as fs from 'fs';
import * as path from 'path';
import {
  AppSettings,
  DailyHistoryEntry,
  DEFAULT_SETTINGS,
  IntakeLogEntry,
  MAX_DAILY_GOAL_ML,
  MAX_INTAKE_ML,
  MAX_INTERVAL_MINUTES,
  MAX_REMINDER_DURATION_SECONDS,
  MAX_SNOOZE_MINUTES,
  MIN_DAILY_GOAL_ML,
  MIN_INTERVAL_MINUTES,
  MIN_REMINDER_DURATION_SECONDS,
  MIN_SNOOZE_MINUTES,
  STORE_SCHEMA_VERSION,
  VALID_THEMES,
  VALID_UNITS,
} from './shared';
import { clampInt } from './schedule';
import { DATE_KEY_RE, HHMM_RE, isPlainObject, normalizeTone } from './validation';

export interface PersistedData {
  schemaVersion: number;
  settings: AppSettings;
  logs: IntakeLogEntry[];
  weeklyHistory: DailyHistoryEntry[];
  dailyTotals: Record<string, number>;
  lastDrinkDate: string;
  lastDrinkAt: number | null;
}

export interface BackupPayload {
  schemaVersion: number;
  exportedAt: string;
  settings: AppSettings;
  logs: IntakeLogEntry[];
  weeklyHistory: DailyHistoryEntry[];
  dailyTotals: Record<string, number>;
  lastDrinkDate: string;
  lastDrinkAt: number | null;
}

export interface LoadStoreResult {
  data: PersistedData;
  warning: string | null;
}

export interface SaveStoreResult {
  ok: boolean;
  warning: string | null;
}

const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const UNIT_SET = new Set<string>(VALID_UNITS);
const THEME_SET = new Set<string>(VALID_THEMES);
const MAX_DAILY_TOTALS_DAYS = 365;
const MAX_LOG_BYTES = 128 * 1024;

export function todayKey(date = new Date()): string {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}

function parseDateKeyLocalNoon(key: string): Date | null {
  if (!DATE_KEY_RE.test(key)) return null;
  const [y, m, d] = key.split('-').map(Number);
  const dt = new Date(y, m - 1, d, 12, 0, 0, 0);
  if (
    Number.isNaN(dt.getTime()) ||
    dt.getFullYear() !== y ||
    dt.getMonth() !== m - 1 ||
    dt.getDate() !== d
  ) {
    return null;
  }
  return dt;
}

export function buildDefaultWeeklyHistory(now = new Date()): DailyHistoryEntry[] {
  const out: DailyHistoryEntry[] = [];
  for (let offset = 6; offset >= 1; offset--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    out.push({ day: SHORT_DAYS[dt.getDay()], ml: 0 });
  }
  return out;
}

function pruneDailyTotals(totals: Record<string, number>): Record<string, number> {
  const keys = Object.keys(totals).sort();
  if (keys.length <= MAX_DAILY_TOTALS_DAYS) return { ...totals };
  const keep = keys.slice(-MAX_DAILY_TOTALS_DAYS);
  const next: Record<string, number> = {};
  for (const k of keep) {
    next[k] = totals[k];
  }
  return next;
}

export function sanitizeDailyTotals(raw: unknown): Record<string, number> {
  if (!isPlainObject(raw)) return {};
  const out: Record<string, number> = {};
  for (const [k, v] of Object.entries(raw)) {
    if (!parseDateKeyLocalNoon(k)) continue;
    const ml = Number(v);
    if (!Number.isFinite(ml) || ml < 0) continue;
    out[k] = Math.round(ml);
  }
  return pruneDailyTotals(out);
}

/**
 * Reconstructs the 6-day prior window ([today - 6 .. today - 1]) from dailyTotals when available,
 * falling back to previously persisted weeklyHistory entries for seamless legacy compatibility.
 */
function buildWeeklyHistory(
  dailyTotals: Record<string, number>,
  todayDate: Date,
  fallbackHistory?: DailyHistoryEntry[],
): DailyHistoryEntry[] {
  const out: DailyHistoryEntry[] = [];
  for (let offset = 6; offset >= 1; offset--) {
    const dt = new Date(todayDate);
    dt.setDate(todayDate.getDate() - offset);
    const key = todayKey(dt);
    const dayLabel = SHORT_DAYS[dt.getDay()];
    if (Object.prototype.hasOwnProperty.call(dailyTotals, key)) {
      out.push({ day: dayLabel, ml: dailyTotals[key] });
    } else if (fallbackHistory && fallbackHistory.length === 6) {
      const idx = 6 - offset;
      const entry = fallbackHistory[idx];
      out.push({
        day: entry && entry.day ? entry.day : dayLabel,
        ml: entry ? Math.max(0, Math.round(Number(entry.ml) || 0)) : 0,
      });
    } else {
      out.push({ day: dayLabel, ml: 0 });
    }
  }
  return out;
}

function seedDailyTotalsFromLegacyHistory(
  history: DailyHistoryEntry[],
  anchorDate: Date,
): Record<string, number> {
  const seeded: Record<string, number> = {};
  if (history.length !== 6) return seeded;
  for (let offset = 6; offset >= 1; offset--) {
    const dt = new Date(anchorDate);
    dt.setDate(anchorDate.getDate() - offset);
    const idx = 6 - offset;
    const entry = history[idx];
    const ml = Math.max(0, Math.round(Number(entry?.ml) || 0));
    seeded[todayKey(dt)] = ml;
  }
  return seeded;
}

export function rolloverHistory(
  prevHistory: DailyHistoryEntry[],
  lastDrinkDate: string,
  prevLogs: IntakeLogEntry[],
  today: string,
  prevDailyTotals: Record<string, number> = {},
): { weeklyHistory: DailyHistoryEntry[]; dailyTotals: Record<string, number>; resetFutureClock: boolean } {
  const prevDate = parseDateKeyLocalNoon(lastDrinkDate);
  const todayDate = parseDateKeyLocalNoon(today);
  if (!prevDate || !todayDate) {
    return {
      weeklyHistory: buildDefaultWeeklyHistory(todayDate ?? new Date()),
      dailyTotals: pruneDailyTotals(prevDailyTotals),
      resetFutureClock: false,
    };
  }

  const deltaDays = Math.round((todayDate.getTime() - prevDate.getTime()) / 86400000);
  if (deltaDays === 0) {
    return {
      weeklyHistory: prevHistory,
      dailyTotals: pruneDailyTotals(prevDailyTotals),
      resetFutureClock: false,
    };
  }
  if (deltaDays < 0) {
    // System clock moved backward; keep existing logs and history untouched
    return {
      weeklyHistory: prevHistory,
      dailyTotals: pruneDailyTotals(prevDailyTotals),
      resetFutureClock: true,
    };
  }

  const totals: Record<string, number> =
    Object.keys(prevDailyTotals).length > 0
      ? { ...prevDailyTotals }
      : seedDailyTotalsFromLegacyHistory(prevHistory, prevDate);

  const prevTotal = Math.round(prevLogs.reduce((sum, item) => sum + (Number(item.ml) || 0), 0));
  totals[lastDrinkDate] = prevTotal;

  // Record explicit 0s for skipped days inside a reasonable gap (up to 365 days)
  const gapCap = Math.min(deltaDays, MAX_DAILY_TOTALS_DAYS);
  for (let d = 1; d < gapCap; d++) {
    const skipped = new Date(prevDate);
    skipped.setDate(prevDate.getDate() + d);
    const k = todayKey(skipped);
    if (!Object.prototype.hasOwnProperty.call(totals, k)) {
      totals[k] = 0;
    }
  }

  const pruned = pruneDailyTotals(totals);
  const weeklyHistory = buildWeeklyHistory(pruned, todayDate);
  return { weeklyHistory, dailyTotals: pruned, resetFutureClock: false };
}

export function sanitizeSettings(raw?: Partial<AppSettings> | Record<string, unknown>): AppSettings {
  const s = (isPlainObject(raw) ? raw : {}) as Partial<AppSettings>;
  return {
    onboardingCompleted:
      typeof s.onboardingCompleted === 'boolean'
        ? s.onboardingCompleted
        : DEFAULT_SETTINGS.onboardingCompleted,
    userName: typeof s.userName === 'string' ? s.userName.trim().slice(0, 24) : DEFAULT_SETTINGS.userName,
    intervalMinutes: clampInt(
      s.intervalMinutes,
      MIN_INTERVAL_MINUTES,
      MAX_INTERVAL_MINUTES,
      DEFAULT_SETTINGS.intervalMinutes,
    ),
    dailyGoalMl: clampInt(
      s.dailyGoalMl,
      MIN_DAILY_GOAL_ML,
      MAX_DAILY_GOAL_ML,
      DEFAULT_SETTINGS.dailyGoalMl,
    ),
    unit: UNIT_SET.has(s.unit as string) ? (s.unit as AppSettings['unit']) : DEFAULT_SETTINGS.unit,
    theme: THEME_SET.has(s.theme as string) ? (s.theme as AppSettings['theme']) : DEFAULT_SETTINGS.theme,
    reminderDurationSeconds: clampInt(
      s.reminderDurationSeconds,
      MIN_REMINDER_DURATION_SECONDS,
      MAX_REMINDER_DURATION_SECONDS,
      DEFAULT_SETTINGS.reminderDurationSeconds,
    ),
    snoozeMinutes: clampInt(
      s.snoozeMinutes,
      MIN_SNOOZE_MINUTES,
      MAX_SNOOZE_MINUTES,
      DEFAULT_SETTINGS.snoozeMinutes,
    ),
    soundEnabled:
      typeof s.soundEnabled === 'boolean' ? s.soundEnabled : DEFAULT_SETTINGS.soundEnabled,
    remindersEnabled:
      typeof s.remindersEnabled === 'boolean' ? s.remindersEnabled : DEFAULT_SETTINGS.remindersEnabled,
    sleepEnabled: typeof s.sleepEnabled === 'boolean' ? s.sleepEnabled : DEFAULT_SETTINGS.sleepEnabled,
    sleepStart:
      typeof s.sleepStart === 'string' && HHMM_RE.test(s.sleepStart)
        ? s.sleepStart
        : DEFAULT_SETTINGS.sleepStart,
    sleepEnd:
      typeof s.sleepEnd === 'string' && HHMM_RE.test(s.sleepEnd) ? s.sleepEnd : DEFAULT_SETTINGS.sleepEnd,
    activeDays:
      Array.isArray(s.activeDays) && s.activeDays.length === 7
        ? s.activeDays.map(Boolean)
        : [...DEFAULT_SETTINGS.activeDays],
    mutedSlots: Array.isArray(s.mutedSlots)
      ? Array.from(new Set(s.mutedSlots.filter((x): x is string => typeof x === 'string' && HHMM_RE.test(x))))
      : [],
    customTimes: Array.isArray(s.customTimes)
      ? Array.from(new Set(s.customTimes.filter((x): x is string => typeof x === 'string' && HHMM_RE.test(x))))
      : [],
    tone: normalizeTone(s.tone),
    pauseOnFullscreen:
      typeof s.pauseOnFullscreen === 'boolean' ? s.pauseOnFullscreen : DEFAULT_SETTINGS.pauseOnFullscreen,
    openAtLogin: typeof s.openAtLogin === 'boolean' ? s.openAtLogin : DEFAULT_SETTINGS.openAtLogin,
    focusMode: typeof s.focusMode === 'boolean' ? s.focusMode : false,
    focusUntil: typeof s.focusUntil === 'number' && Number.isFinite(s.focusUntil) ? s.focusUntil : null,
  };
}

export function sanitizeLogs(raw: unknown): IntakeLogEntry[] {
  if (!Array.isArray(raw)) return [];
  return raw
    .filter(
      (item): item is IntakeLogEntry =>
        Boolean(item) &&
        typeof item === 'object' &&
        typeof (item as IntakeLogEntry).id === 'string' &&
        (item as IntakeLogEntry).id.trim().length > 0 &&
        Number.isFinite((item as IntakeLogEntry).ml) &&
        (item as IntakeLogEntry).ml > 0,
    )
    .map((item) => ({
      id: item.id.slice(0, 64),
      ml: Math.max(1, Math.min(MAX_INTAKE_ML, Math.round(item.ml))),
      label: typeof item.label === 'string' && item.label.trim() ? item.label.trim().slice(0, 32) : 'Water',
      time: typeof item.time === 'string' && HHMM_RE.test(item.time) ? item.time : '00:00',
    }));
}

function sanitizeWeeklyHistory(raw: unknown, now: Date): DailyHistoryEntry[] {
  if (Array.isArray(raw) && raw.length === 6) {
    return raw.map((h, i) => {
      const dt = new Date(now);
      dt.setDate(now.getDate() - (6 - i));
      const defaultDay = SHORT_DAYS[dt.getDay()];
      return {
        day: typeof h?.day === 'string' && h.day.trim() ? h.day.trim().slice(0, 6) : defaultDay,
        ml: Math.max(0, Math.round(Number(h?.ml) || 0)),
      };
    });
  }
  return buildDefaultWeeklyHistory(now);
}

export function createFallbackStore(now = new Date()): PersistedData {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    settings: { ...DEFAULT_SETTINGS, activeDays: [...DEFAULT_SETTINGS.activeDays] },
    logs: [],
    weeklyHistory: buildDefaultWeeklyHistory(now),
    dailyTotals: {},
    lastDrinkDate: todayKey(now),
    lastDrinkAt: null,
  };
}

export function parsePersistedJson(rawText: string, now = new Date()): PersistedData {
  const parsed = JSON.parse(rawText) as Record<string, unknown>;
  if (!isPlainObject(parsed)) {
    throw new Error('Root store payload must be a JSON object.');
  }

  const today = todayKey(now);
  const todayDate = parseDateKeyLocalNoon(today) ?? now;
  const rawSettings = isPlainObject(parsed.settings) ? parsed.settings : undefined;
  const mergedSettings = sanitizeSettings(rawSettings);
  const prevLogs = sanitizeLogs(parsed.logs);
  const validHistory = sanitizeWeeklyHistory(parsed.weeklyHistory, todayDate);
  const storedTotals = sanitizeDailyTotals(parsed.dailyTotals);

  // If upgrading from a prior store that had hydration activity before onboardingCompleted existed, skip forced onboarding
  if (
    rawSettings &&
    rawSettings.onboardingCompleted === undefined &&
    (prevLogs.length > 0 || Object.keys(storedTotals).length > 0 || validHistory.some((d) => d.ml > 0))
  ) {
    mergedSettings.onboardingCompleted = true;
  }

  const rawDate = typeof parsed.lastDrinkDate === 'string' ? parsed.lastDrinkDate.trim() : '';
  const validPrevDate = parseDateKeyLocalNoon(rawDate);
  const lastDrinkAt =
    typeof parsed.lastDrinkAt === 'number' && Number.isFinite(parsed.lastDrinkAt)
      ? parsed.lastDrinkAt
      : null;
  const derivedAtDateKey =
    lastDrinkAt !== null ? todayKey(new Date(lastDrinkAt)) : null;
  const effectivePrevDate =
    validPrevDate ? rawDate : derivedAtDateKey && parseDateKeyLocalNoon(derivedAtDateKey) ? derivedAtDateKey : '';

  const isSameDay = effectivePrevDate === today;

  let dailyTotals = storedTotals;
  let weeklyHistory = validHistory;
  let finalLogs = prevLogs;
  let finalDate = today;

  if (isSameDay) {
    if (Object.keys(dailyTotals).length === 0) {
      dailyTotals = seedDailyTotalsFromLegacyHistory(validHistory, todayDate);
    }
    weeklyHistory = buildWeeklyHistory(dailyTotals, todayDate, validHistory);
  } else if (effectivePrevDate) {
    const rolled = rolloverHistory(validHistory, effectivePrevDate, prevLogs, today, storedTotals);
    dailyTotals = rolled.dailyTotals;
    weeklyHistory = rolled.weeklyHistory;
    if (rolled.resetFutureClock) {
      finalDate = effectivePrevDate;
      finalLogs = prevLogs;
    } else {
      finalLogs = [];
    }
  } else if (!rawDate && prevLogs.length > 0) {
    // Missing lastDrinkDate with valid logs and no conflicting timestamp: preserve today's logs
    finalLogs = prevLogs;
    weeklyHistory =
      Object.keys(storedTotals).length > 0
        ? buildWeeklyHistory(storedTotals, todayDate, validHistory)
        : validHistory;
  } else {
    // Explicitly invalid/corrupted date string without a valid lastDrinkAt timestamp
    finalLogs = [];
    weeklyHistory =
      Object.keys(storedTotals).length > 0
        ? buildWeeklyHistory(storedTotals, todayDate, validHistory)
        : buildDefaultWeeklyHistory(todayDate);
  }

  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    settings: mergedSettings,
    logs: finalLogs,
    weeklyHistory,
    dailyTotals,
    lastDrinkDate: finalDate,
    lastDrinkAt,
  };
}

export function getLogPathForStore(storePath: string): string {
  return path.join(path.dirname(storePath), 'hydro-buddy.log');
}

export function appendAppLog(logPath: string, level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  try {
    const dir = path.dirname(logPath);
    fs.mkdirSync(dir, { recursive: true });
    if (fs.existsSync(logPath)) {
      const stat = fs.statSync(logPath);
      if (stat.size > MAX_LOG_BYTES) {
        const content = fs.readFileSync(logPath, 'utf-8');
        const keep = content.slice(Math.floor(content.length / 2));
        const firstNewline = keep.indexOf('\n');
        fs.writeFileSync(logPath, firstNewline >= 0 ? keep.slice(firstNewline + 1) : keep, 'utf-8');
      }
    }
    const line = `[${new Date().toISOString()}] [${level}] ${message}\n`;
    fs.appendFileSync(logPath, line, 'utf-8');
  } catch {
    // Logging must never crash the application
  }
}

export function saveStoreToPath(storePath: string, data: PersistedData): SaveStoreResult {
  const logPath = getLogPathForStore(storePath);
  const tmpPath = `${storePath}.tmp`;
  const bakPath = `${storePath}.bak`;

  try {
    const dir = path.dirname(storePath);
    fs.mkdirSync(dir, { recursive: true });
    const serialized = JSON.stringify(
      {
        ...data,
        schemaVersion: STORE_SCHEMA_VERSION,
      },
      null,
      2,
    );

    const fd = fs.openSync(tmpPath, 'w', 0o600);
    try {
      fs.writeSync(fd, serialized, 0, 'utf-8');
      try {
        fs.fsyncSync(fd);
      } catch {
        // Ignore fsync unsupported errors on virtual/network filesystems
      }
    } finally {
      fs.closeSync(fd);
    }

    if (fs.existsSync(storePath)) {
      try {
        fs.copyFileSync(storePath, bakPath);
      } catch (bakErr) {
        appendAppLog(logPath, 'WARN', `Failed updating backup file: ${String(bakErr)}`);
      }
    }

    fs.renameSync(tmpPath, storePath);
    return { ok: true, warning: null };
  } catch (err) {
    try {
      if (fs.existsSync(tmpPath)) fs.unlinkSync(tmpPath);
    } catch {
      // ignore cleanup error
    }
    const errMsg = err instanceof Error ? err.message : String(err);
    appendAppLog(logPath, 'ERROR', `Failed saving store (${storePath}): ${errMsg}`);
    return {
      ok: false,
      warning: 'Could not save your latest hydration changes to disk. Check folder permissions or disk space.',
    };
  }
}

export function loadStoreFromPath(storePath: string, now = new Date()): LoadStoreResult {
  const logPath = getLogPathForStore(storePath);
  const bakPath = `${storePath}.bak`;

  if (!fs.existsSync(storePath)) {
    if (fs.existsSync(bakPath)) {
      try {
        const bakRaw = fs.readFileSync(bakPath, 'utf-8');
        const data = parsePersistedJson(bakRaw, now);
        appendAppLog(logPath, 'WARN', 'Primary store missing; restored from backup file.');
        return {
          data,
          warning: 'Restored hydration data from backup because the primary file was missing.',
        };
      } catch (bakErr) {
        appendAppLog(logPath, 'ERROR', `Backup recovery failed: ${String(bakErr)}`);
      }
    }
    return { data: createFallbackStore(now), warning: null };
  }

  try {
    const raw = fs.readFileSync(storePath, 'utf-8');
    const data = parsePersistedJson(raw, now);
    return { data, warning: null };
  } catch (err) {
    const errMsg = err instanceof Error ? err.message : String(err);
    appendAppLog(logPath, 'ERROR', `Failed loading primary store (${storePath}): ${errMsg}`);

    // Preserve corrupt primary file rather than overwriting user data silently
    try {
      const corruptPath = `${storePath}.corrupt-${Date.now()}`;
      fs.copyFileSync(storePath, corruptPath);
    } catch (copyErr) {
      appendAppLog(logPath, 'WARN', `Failed preserving corrupt store: ${String(copyErr)}`);
    }

    if (fs.existsSync(bakPath)) {
      try {
        const bakRaw = fs.readFileSync(bakPath, 'utf-8');
        const data = parsePersistedJson(bakRaw, now);
        appendAppLog(logPath, 'WARN', 'Recovered hydration store from backup after primary parse error.');
        return {
          data,
          warning: 'Saved file was unreadable; restored your hydration data from the latest backup.',
        };
      } catch (bakErr) {
        appendAppLog(logPath, 'ERROR', `Backup store also unreadable: ${String(bakErr)}`);
      }
    }

    return {
      data: createFallbackStore(now),
      warning: 'Saved hydration file could not be read; started fresh (corrupted file was preserved).',
    };
  }
}

export function rolloverStoreIfNewDayAtPath(
  data: PersistedData,
  storePath?: string,
  now = new Date(),
): { rolledOver: boolean; saveResult?: SaveStoreResult } {
  const today = todayKey(now);
  if (data.lastDrinkDate === today) {
    return { rolledOver: false };
  }
  const rolled = rolloverHistory(
    data.weeklyHistory,
    data.lastDrinkDate,
    data.logs,
    today,
    data.dailyTotals,
  );
  if (rolled.resetFutureClock) {
    return { rolledOver: false };
  }
  data.weeklyHistory = rolled.weeklyHistory;
  data.dailyTotals = rolled.dailyTotals;
  data.logs = [];
  data.lastDrinkDate = today;
  data.lastDrinkAt = null;
  if (storePath) {
    return { rolledOver: true, saveResult: saveStoreToPath(storePath, data) };
  }
  return { rolledOver: true };
}

export function createBackupPayload(data: PersistedData, now = new Date()): BackupPayload {
  return {
    schemaVersion: STORE_SCHEMA_VERSION,
    exportedAt: now.toISOString(),
    settings: sanitizeSettings(data.settings),
    logs: sanitizeLogs(data.logs),
    weeklyHistory: data.weeklyHistory.map((d) => ({ day: d.day, ml: d.ml })),
    dailyTotals: sanitizeDailyTotals(data.dailyTotals),
    lastDrinkDate: data.lastDrinkDate,
    lastDrinkAt: data.lastDrinkAt,
  };
}

export function parseAndValidateBackup(rawText: string, now = new Date()): PersistedData {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawText);
  } catch {
    throw new Error('Selected file is not valid JSON.');
  }
  if (!isPlainObject(parsed) || !isPlainObject(parsed.settings)) {
    throw new Error('Backup file is missing required Hydro-Buddy settings.');
  }
  return parsePersistedJson(rawText, now);
}
