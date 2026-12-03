import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import { DEFAULT_SETTINGS } from '../electron/shared';
import {
  clampIntakeMl,
  clampInt,
  computeActiveSlots,
  computeScheduleSlots,
  evaluateIdleSchedule,
  findMissedSlotSince,
  formatVolume,
  fromMinutes,
  getMonSunDayIndex,
  getSleepDurationMinutes,
  isMinuteInSleep,
  toMinutes,
} from '../electron/schedule';

describe('schedule helpers', () => {
  it('converts HH:mm minutes accurately and wraps 24h bounds', () => {
    assert.equal(toMinutes('00:00'), 0);
    assert.equal(toMinutes('23:59'), 1439);
    assert.equal(fromMinutes(0), '00:00');
    assert.equal(fromMinutes(1440), '00:00');
    assert.equal(fromMinutes(-15), '23:45');
  });

  it('handles cross-midnight, daytime, and same-start/end sleep windows', () => {
    const crossMidnight = { sleepEnabled: true, sleepStart: '23:00', sleepEnd: '07:00' };
    assert.equal(getSleepDurationMinutes(crossMidnight), 480);
    assert.equal(isMinuteInSleep(toMinutes('23:00'), crossMidnight), true);
    assert.equal(isMinuteInSleep(toMinutes('02:30'), crossMidnight), true);
    assert.equal(isMinuteInSleep(toMinutes('06:59'), crossMidnight), true);
    assert.equal(isMinuteInSleep(toMinutes('07:00'), crossMidnight), false);
    assert.equal(isMinuteInSleep(toMinutes('22:59'), crossMidnight), false);

    const daytime = { sleepEnabled: true, sleepStart: '13:00', sleepEnd: '15:00' };
    assert.equal(getSleepDurationMinutes(daytime), 120);
    assert.equal(isMinuteInSleep(toMinutes('14:00'), daytime), true);
    assert.equal(isMinuteInSleep(toMinutes('15:00'), daytime), false);

    const zeroSpan = { sleepEnabled: true, sleepStart: '22:00', sleepEnd: '22:00' };
    assert.equal(getSleepDurationMinutes(zeroSpan), 0);
    assert.equal(isMinuteInSleep(toMinutes('22:00'), zeroSpan), false);
  });

  it('computes active slots excluding sleep, respecting mutedSlots and customTimes', () => {
    const slots = computeScheduleSlots({
      intervalMinutes: 60,
      sleepEnabled: true,
      sleepStart: '23:00',
      sleepEnd: '07:00',
      customTimes: ['07:30', '01:00'], // 01:00 is inside sleep and must be excluded
      mutedSlots: ['08:00'],
    });

    assert.equal(slots.some((s) => s.time === '01:00'), false);
    assert.equal(slots.some((s) => s.time === '07:30' && s.isCustom), true);
    assert.equal(slots.find((s) => s.time === '08:00')?.muted, true);

    const active = computeActiveSlots({
      intervalMinutes: 60,
      sleepEnabled: true,
      sleepStart: '23:00',
      sleepEnd: '07:00',
      customTimes: ['07:30', '01:00'],
      mutedSlots: ['08:00'],
    });
    assert.equal(active.some((s) => s.time === '08:00'), false);
    assert.equal(active[0]?.time, '07:00');
    assert.equal(active[active.length - 1]?.time, '22:00');
  });

  it('maps JavaScript getDay() to Monday-Sunday 0..6 indexing', () => {
    // 2026-11-30 is Monday, 2026-12-06 is Sunday
    assert.equal(getMonSunDayIndex(new Date(2026, 10, 30, 12, 0, 0)), 0);
    assert.equal(getMonSunDayIndex(new Date(2026, 11, 6, 12, 0, 0)), 6);
  });

  it('triggers due slot inside 15s grace window once per slot key', () => {
    const settings = { ...DEFAULT_SETTINGS, intervalMinutes: 60, sleepEnabled: false };
    const dueTime = new Date(2026, 11, 2, 10, 0, 5); // 10:00:05
    const first = evaluateIdleSchedule(settings, dueTime, '');
    assert.equal(first.mode, 'active');
    assert.equal(first.dueNowSlotKey, '2026-12-02 10:00');
    assert.equal(first.nextSlotTime, '11:00');
    assert.equal(first.secondsRemaining, 3595);

    const duplicate = evaluateIdleSchedule(settings, new Date(2026, 11, 2, 10, 0, 10), '2026-12-02 10:00');
    assert.equal(duplicate.dueNowSlotKey, null);

    const pastGrace = evaluateIdleSchedule(settings, new Date(2026, 11, 2, 10, 0, 16), '');
    assert.equal(pastGrace.dueNowSlotKey, null);
  });

  it('wraps next slot countdown across midnight and detects snooze expiration', () => {
    const settings = {
      ...DEFAULT_SETTINGS,
      intervalMinutes: 60,
      sleepEnabled: false,
      focusMode: true,
      focusUntil: new Date(2026, 11, 2, 23, 30, 0).getTime(),
    };

    const stillSnoozed = evaluateIdleSchedule(settings, new Date(2026, 11, 2, 23, 25, 0), '');
    assert.equal(stillSnoozed.mode, 'snooze');
    assert.equal(stillSnoozed.secondsRemaining, 300);
    assert.equal(stillSnoozed.snoozeExpired, false);

    const expired = evaluateIdleSchedule(settings, new Date(2026, 11, 2, 23, 30, 5), '');
    assert.equal(expired.snoozeExpired, true);
    assert.equal(expired.mode, 'active');
    assert.equal(expired.nextSlotTime, '00:00');
    assert.equal(expired.secondsRemaining, 29 * 60 + 55);
  });

  it('clamps intake and formats ml/oz consistently', () => {
    assert.equal(clampInt('42.6', 1, 100, 10), 43);
    assert.equal(clampInt('bad', 1, 100, 10), 10);
    assert.equal(clampIntakeMl(250), 250);
    assert.equal(clampIntakeMl(9000), 5000);
    assert.equal(clampIntakeMl(-10), 0);
    assert.equal(formatVolume(2500, 'ml'), '2,500 ml');
    assert.equal(formatVolume(250, 'oz'), '8.5 oz');
  });

  it('catches missed scheduled slots after sleep/resume beyond the 15s grace window', () => {
    const settings = { ...DEFAULT_SETTINGS, intervalMinutes: 30, sleepEnabled: false };
    const lastTick = new Date(2026, 11, 2, 10, 29, 45).getTime();
    const wakeTime = new Date(2026, 11, 2, 10, 34, 10);

    // Missed 10:30 slot while asleep, no recent drink after 10:30
    assert.equal(
      findMissedSlotSince(settings, lastTick, wakeTime, '2026-12-02 10:00', null),
      '2026-12-02 10:30',
    );

    // Already triggered 10:30 (e.g. manually or before sleep) -> must NOT re-trigger
    assert.equal(
      findMissedSlotSince(settings, lastTick, wakeTime, '2026-12-02 10:30', null),
      null,
    );

    // User already logged water after 10:30 -> must NOT re-trigger
    const drinkAfterSlot = new Date(2026, 11, 2, 10, 31, 0).getTime();
    assert.equal(
      findMissedSlotSince(settings, lastTick, wakeTime, '2026-12-02 10:00', drinkAfterSlot),
      null,
    );
  });
});
