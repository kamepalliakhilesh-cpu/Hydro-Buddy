import {
  AppSettings,
  MAX_INTAKE_ML,
  MAX_INTERVAL_MINUTES,
  MIN_INTERVAL_MINUTES,
  ML_PER_OZ,
  VolumeUnit,
} from './shared';

export interface ScheduleSlot {
  time: string;
  min: number;
  isCustom: boolean;
  muted: boolean;
}

export interface IdleScheduleResult {
  secondsRemaining: number;
  nextSlotTime: string | null;
  dueNowSlotKey: string | null;
  snoozeExpired: boolean;
  mode: 'paused' | 'snooze' | 'sleep' | 'active';
}

export function clampInt(val: unknown, min: number, max: number, fallback: number): number {
  const n = Number(val);
  if (!Number.isFinite(n)) return fallback;
  return Math.max(min, Math.min(max, Math.round(n)));
}

export function clampIntakeMl(ml: number): number {
  const safe = Number(ml);
  if (!Number.isFinite(safe) || safe <= 0) return 0;
  return Math.max(1, Math.min(MAX_INTAKE_ML, Math.round(safe)));
}

export function mlToOz(ml: number): number {
  return Math.round((ml / ML_PER_OZ) * 10) / 10;
}

export function ozToMl(oz: number): number {
  return oz * ML_PER_OZ;
}

export function formatVolume(ml: number, unit: VolumeUnit, includeUnit = true): string {
  if (unit === 'oz') {
    const oz = mlToOz(ml);
    return includeUnit ? `${oz} oz` : `${oz}`;
  }
  const formatted = Math.round(ml).toLocaleString();
  return includeUnit ? `${formatted} ml` : formatted;
}

export function toMinutes(hhmm: string): number {
  const [h, m] = hhmm.split(':').map(Number);
  return ((h || 0) * 60 + (m || 0)) % 1440;
}

export function fromMinutes(totalMin: number): string {
  const clamped = ((totalMin % 1440) + 1440) % 1440;
  const h = Math.floor(clamped / 60);
  const m = clamped % 60;
  return `${String(h).padStart(2, '0')}:${String(m).padStart(2, '0')}`;
}

export function getMonSunDayIndex(date: Date): number {
  return (date.getDay() + 6) % 7;
}

export function isMinuteInSleep(min: number, s: Pick<AppSettings, 'sleepEnabled' | 'sleepStart' | 'sleepEnd'>): boolean {
  if (!s.sleepEnabled) return false;
  const start = toMinutes(s.sleepStart);
  const end = toMinutes(s.sleepEnd);
  if (start === end) return false;
  if (start < end) return min >= start && min < end;
  return min >= start || min < end;
}

export function getSleepDurationMinutes(s: Pick<AppSettings, 'sleepEnabled' | 'sleepStart' | 'sleepEnd'>): number {
  if (!s.sleepEnabled) return 0;
  const start = toMinutes(s.sleepStart);
  const end = toMinutes(s.sleepEnd);
  if (start === end) return 0;
  return start < end ? end - start : 1440 - start + end;
}

export function computeScheduleSlots(
  s: Pick<AppSettings, 'intervalMinutes' | 'sleepEnabled' | 'sleepStart' | 'sleepEnd' | 'customTimes' | 'mutedSlots'>,
): ScheduleSlot[] {
  const interval = clampInt(s.intervalMinutes, MIN_INTERVAL_MINUTES, MAX_INTERVAL_MINUTES, 15);
  const slotMap = new Map<string, { time: string; min: number; isCustom: boolean }>();

  const sleepDur = getSleepDurationMinutes(s);
  if (s.sleepEnabled && sleepDur > 0) {
    const sleepEndMin = toMinutes(s.sleepEnd);
    const activeDuration = 1440 - sleepDur;
    for (let offset = 0; offset < activeDuration; offset += interval) {
      const min = (sleepEndMin + offset) % 1440;
      if (!isMinuteInSleep(min, s)) {
        const hhmm = fromMinutes(min);
        slotMap.set(hhmm, { time: hhmm, min, isCustom: false });
      }
    }
  } else {
    for (let min = 0; min < 1440; min += interval) {
      const hhmm = fromMinutes(min);
      slotMap.set(hhmm, { time: hhmm, min, isCustom: false });
    }
  }

  for (const ct of s.customTimes) {
    const min = toMinutes(ct);
    if (!isMinuteInSleep(min, s)) {
      const existing = slotMap.get(ct);
      if (!existing) {
        slotMap.set(ct, { time: ct, min, isCustom: true });
      } else {
        existing.isCustom = true;
      }
    }
  }

  return Array.from(slotMap.values())
    .sort((a, b) => a.min - b.min)
    .map((slot) => ({
      ...slot,
      muted: s.mutedSlots.includes(slot.time),
    }));
}

export function computeActiveSlots(
  s: Pick<AppSettings, 'intervalMinutes' | 'sleepEnabled' | 'sleepStart' | 'sleepEnd' | 'customTimes' | 'mutedSlots'>,
): { time: string; min: number }[] {
  return computeScheduleSlots(s)
    .filter((slot) => !slot.muted)
    .map(({ time, min }) => ({ time, min }));
}

export function evaluateIdleSchedule(
  s: AppSettings,
  now: Date,
  lastTriggeredSlotKey: string,
): IdleScheduleResult {
  const nowMs = now.getTime();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const monSunIdx = getMonSunDayIndex(now);
  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  const currentHHMM = fromMinutes(nowMin);

  if (!s.remindersEnabled) {
    return {
      secondsRemaining: 0,
      nextSlotTime: null,
      dueNowSlotKey: null,
      snoozeExpired: false,
      mode: 'paused',
    };
  }

  let snoozeExpired = false;
  if (s.focusMode && s.focusUntil) {
    if (nowMs >= s.focusUntil) {
      snoozeExpired = true;
    } else {
      return {
        secondsRemaining: Math.max(1, Math.ceil((s.focusUntil - nowMs) / 1000)),
        nextSlotTime: null,
        dueNowSlotKey: null,
        snoozeExpired: false,
        mode: 'snooze',
      };
    }
  }

  if (!s.activeDays[monSunIdx]) {
    return {
      secondsRemaining: 0,
      nextSlotTime: null,
      dueNowSlotKey: null,
      snoozeExpired,
      mode: 'paused',
    };
  }

  if (isMinuteInSleep(nowMin, s)) {
    const wakeMin = toMinutes(s.sleepEnd);
    const wakeSec = wakeMin * 60;
    const secondsRemaining = wakeSec > nowSec ? wakeSec - nowSec : 86400 - nowSec + wakeSec;
    return {
      secondsRemaining,
      nextSlotTime: s.sleepEnd,
      dueNowSlotKey: null,
      snoozeExpired,
      mode: 'sleep',
    };
  }

  const activeSlots = computeActiveSlots(s);
  if (activeSlots.length === 0) {
    return {
      secondsRemaining: 0,
      nextSlotTime: null,
      dueNowSlotKey: null,
      snoozeExpired,
      mode: 'paused',
    };
  }

  const slotKey = `${todayStr} ${currentHHMM}`;
  const matchingNow = activeSlots.find((sl) => sl.min === nowMin);
  const dueNowSlotKey =
    matchingNow && now.getSeconds() <= 15 && lastTriggeredSlotKey !== slotKey ? slotKey : null;

  let next = activeSlots.find((sl) => sl.min * 60 > nowSec);
  let diffSec = 0;
  if (next) {
    diffSec = next.min * 60 - nowSec;
  } else {
    next = activeSlots[0];
    diffSec = 86400 - nowSec + next.min * 60;
  }

  return {
    secondsRemaining: diffSec,
    nextSlotTime: next.time,
    dueNowSlotKey,
    snoozeExpired,
    mode: 'active',
  };
}

/**
 * Finds the most recent scheduled slot between `lastTickMs` and `now` when resuming from
 * system sleep or timer suspension beyond the normal 15-second grace window.
 */
export function findMissedSlotSince(
  s: AppSettings,
  lastTickMs: number,
  now: Date,
  lastTriggeredSlotKey: string,
  lastDrinkAt: number | null,
): string | null {
  const nowMs = now.getTime();
  if (!Number.isFinite(lastTickMs) || nowMs - lastTickMs <= 16_000) return null;
  if (!s.remindersEnabled) return null;
  if (s.focusMode && s.focusUntil && nowMs < s.focusUntil) return null;

  const monSunIdx = getMonSunDayIndex(now);
  if (!s.activeDays[monSunIdx]) return null;

  const nowMin = now.getHours() * 60 + now.getMinutes();
  if (isMinuteInSleep(nowMin, s)) return null;

  const activeSlots = computeActiveSlots(s);
  if (activeSlots.length === 0) return null;

  const todayStr = `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-${String(now.getDate()).padStart(2, '0')}`;
  // Look back up to the current interval (capped to today since midnight)
  const lookbackStartMs = Math.max(
    lastTickMs,
    new Date(now.getFullYear(), now.getMonth(), now.getDate(), 0, 0, 0, 0).getTime(),
    nowMs - Math.max(s.intervalMinutes, 15) * 60 * 1000,
  );

  for (let i = activeSlots.length - 1; i >= 0; i--) {
    const slot = activeSlots[i];
    const slotDate = new Date(
      now.getFullYear(),
      now.getMonth(),
      now.getDate(),
      Math.floor(slot.min / 60),
      slot.min % 60,
      0,
      0,
    );
    const slotMs = slotDate.getTime();
    if (slotMs > nowMs || slotMs < lookbackStartMs) continue;

    const slotKey = `${todayStr} ${slot.time}`;
    if (lastTriggeredSlotKey === slotKey) return null;
    if (lastDrinkAt !== null && lastDrinkAt >= slotMs) return null;
    return slotKey;
  }

  return null;
}
