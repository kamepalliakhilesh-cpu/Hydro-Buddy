import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { DEFAULT_SETTINGS } from '../electron/shared';
import {
  createBackupPayload,
  createFallbackStore,
  loadStoreFromPath,
  parseAndValidateBackup,
  parsePersistedJson,
  rolloverHistory,
  rolloverStoreIfNewDayAtPath,
  sanitizeSettings,
  saveStoreToPath,
} from '../electron/persistence';

describe('persistence and rollover', () => {
  it('migrates legacy tone values during settings sanitization', () => {
    assert.equal(sanitizeSettings({ tone: 'friendly' as never }).tone, 'gentle');
    assert.equal(sanitizeSettings({ tone: 'minimal' as never }).tone, 'crisp');
    assert.equal(sanitizeSettings({ tone: 'coach' as never }).tone, 'crisp');
    assert.equal(sanitizeSettings({ tone: 'unknown' as never }).tone, 'gentle');
    assert.equal(sanitizeSettings({ snoozeMinutes: 999 }).snoozeMinutes, 240);
  });

  it('rolls over history across 1 day, multiple days, and > 7 days without losing prior totals', () => {
    const initialHistory = [
      { day: 'Thu', ml: 1500 },
      { day: 'Fri', ml: 2000 },
      { day: 'Sat', ml: 1800 },
      { day: 'Sun', ml: 2200 },
      { day: 'Mon', ml: 2400 },
      { day: 'Tue', ml: 2500 },
    ];
    const logs = [{ id: '1', ml: 1200, label: 'Bottle', time: '14:00' }];

    // 1 day forward: Wed -> Thu
    const oneDay = rolloverHistory(initialHistory, '2026-12-02', logs, '2026-12-03');
    assert.equal(oneDay.weeklyHistory.length, 6);
    assert.deepEqual(oneDay.weeklyHistory[5], { day: 'Wed', ml: 1200 });
    assert.equal(oneDay.dailyTotals['2026-12-02'], 1200);

    // 3 days forward: Wed -> Sat (Thu, Fri become 0)
    const threeDays = rolloverHistory(initialHistory, '2026-12-02', logs, '2026-12-05');
    assert.deepEqual(threeDays.weeklyHistory[3], { day: 'Wed', ml: 1200 });
    assert.deepEqual(threeDays.weeklyHistory[4], { day: 'Thu', ml: 0 });
    assert.deepEqual(threeDays.weeklyHistory[5], { day: 'Fri', ml: 0 });

    // 12 days forward: retains historical dailyTotals for 2026-12-02 instead of discarding
    const twelveDays = rolloverHistory(initialHistory, '2026-12-02', logs, '2026-12-14');
    assert.equal(twelveDays.dailyTotals['2026-12-02'], 1200);
    assert.equal(twelveDays.weeklyHistory.length, 6);
    assert.equal(twelveDays.weeklyHistory.every((d) => d.ml === 0), true);
  });

  it('handles missing or malformed persisted dates without needlessly discarding valid logs', () => {
    const malformed = rolloverHistory([], 'not-a-date', [], '2026-12-02');
    assert.equal(malformed.weeklyHistory.length, 6);
    assert.equal(malformed.resetFutureClock, false);

    // Explicit invalid lastDrinkDate with lastDrinkAt from an earlier day rolls logs into that day's totals
    const pastDrinkAt = new Date(2026, 11, 1, 15, 0, 0).getTime();
    const parsedWithPastAt = parsePersistedJson(
      JSON.stringify({
        settings: { intervalMinutes: 25 },
        logs: [{ id: 'x', ml: 300, label: 'Sip', time: '15:00' }],
        weeklyHistory: [],
        lastDrinkDate: '2026-99-99',
        lastDrinkAt: pastDrinkAt,
      }),
      new Date(2026, 11, 2, 12, 0, 0),
    );
    assert.equal(parsedWithPastAt.settings.intervalMinutes, 25);
    assert.equal(parsedWithPastAt.logs.length, 0);
    assert.equal(parsedWithPastAt.dailyTotals['2026-12-01'], 300);
    assert.equal(parsedWithPastAt.lastDrinkDate, '2026-12-02');

    // Missing lastDrinkDate with same-day lastDrinkAt or missing timestamp preserves valid logs
    const todayAt = new Date(2026, 11, 2, 9, 0, 0).getTime();
    const parsedMissingDateSameDay = parsePersistedJson(
      JSON.stringify({
        settings: { intervalMinutes: 20 },
        logs: [{ id: 'y', ml: 250, label: 'Glass', time: '09:00' }],
        weeklyHistory: [],
        lastDrinkAt: todayAt,
      }),
      new Date(2026, 11, 2, 12, 0, 0),
    );
    assert.equal(parsedMissingDateSameDay.logs.length, 1);
    assert.equal(parsedMissingDateSameDay.logs[0]?.ml, 250);

    const parsedMissingDateNoTimestamp = parsePersistedJson(
      JSON.stringify({
        settings: { intervalMinutes: 20 },
        logs: [{ id: 'z', ml: 400, label: 'Bottle', time: '10:00' }],
        weeklyHistory: [],
      }),
      new Date(2026, 11, 2, 12, 0, 0),
    );
    assert.equal(parsedMissingDateNoTimestamp.logs.length, 1);

    // Backward clock delta should not discard logs
    const backward = rolloverHistory(
      [],
      '2026-12-05',
      [{ id: '1', ml: 500, label: 'Bottle', time: '10:00' }],
      '2026-12-02',
    );
    assert.equal(backward.resetFutureClock, true);
  });

  it('writes atomically, maintains .bak, preserves corrupt files, and recovers from backup', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydro-buddy-store-'));
    try {
      const storePath = path.join(tempDir, 'hydro-buddy.json');
      const now = new Date(2026, 11, 2, 12, 0, 0);
      const data = createFallbackStore(now);
      data.settings.dailyGoalMl = 3100;
      data.logs = [{ id: 'a', ml: 250, label: 'Glass', time: '09:30' }];

      const save1 = saveStoreToPath(storePath, data);
      assert.equal(save1.ok, true);
      assert.equal(fs.existsSync(storePath), true);

      // Second save creates .bak of previous valid store
      data.logs.push({ id: 'b', ml: 500, label: 'Bottle', time: '11:00' });
      const save2 = saveStoreToPath(storePath, data);
      assert.equal(save2.ok, true);
      assert.equal(fs.existsSync(`${storePath}.bak`), true);

      // Corrupt primary file
      fs.writeFileSync(storePath, '{corrupted json', 'utf-8');
      const recovered = loadStoreFromPath(storePath, now);
      assert.ok(recovered.warning && recovered.warning.includes('backup'));
      assert.equal(recovered.data.settings.dailyGoalMl, 3100);
      assert.equal(recovered.data.logs.length, 1);

      const corruptFiles = fs.readdirSync(tempDir).filter((f) => f.includes('.corrupt-'));
      assert.equal(corruptFiles.length, 1);
      assert.equal(fs.existsSync(path.join(tempDir, 'hydro-buddy.log')), true);
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('supports reset-today semantics and backup export/import validation', () => {
    const tempDir = fs.mkdtempSync(path.join(os.tmpdir(), 'hydro-buddy-reset-'));
    try {
      const storePath = path.join(tempDir, 'hydro-buddy.json');
      const day1 = new Date(2026, 11, 1, 12, 0, 0);
      const day2 = new Date(2026, 11, 2, 12, 0, 0);
      const data = createFallbackStore(day1);
      data.settings = { ...DEFAULT_SETTINGS, snoozeMinutes: 20, soundEnabled: true };
      data.logs = [{ id: 'l1', ml: 400, label: 'Glass', time: '10:00' }];
      data.lastDrinkAt = day1.getTime();

      const rolloverRes = rolloverStoreIfNewDayAtPath(data, storePath, day2);
      assert.equal(rolloverRes.rolledOver, true);
      assert.equal(data.logs.length, 0);
      assert.equal(data.lastDrinkAt, null);
      assert.equal(data.dailyTotals['2026-12-01'], 400);

      // Add today's log and test backup roundtrip
      data.logs = [{ id: 'l2', ml: 300, label: 'Sip', time: '08:00' }];
      const backupJson = JSON.stringify(createBackupPayload(data, day2));
      const restored = parseAndValidateBackup(backupJson, day2);
      assert.equal(restored.settings.snoozeMinutes, 20);
      assert.equal(restored.settings.soundEnabled, true);
      assert.equal(restored.logs.length, 1);
      assert.equal(restored.dailyTotals['2026-12-01'], 400);

      assert.throws(() => parseAndValidateBackup('{"invalid":true}', day2));
    } finally {
      fs.rmSync(tempDir, { recursive: true, force: true });
    }
  });

  it('handles onboardingCompleted default for new users, persistence, and legacy store migration', () => {
    const now = new Date(2026, 11, 2, 12, 0, 0);

    // Freshly installed user starts with onboardingCompleted = false and empty userName
    const fresh = createFallbackStore(now);
    assert.equal(fresh.settings.onboardingCompleted, false);
    assert.equal(fresh.settings.userName, '');

    // Persisted store without activity keeps onboardingCompleted = false
    const emptyPersisted = parsePersistedJson(
      JSON.stringify({
        settings: { intervalMinutes: 30, userName: '  Sam  ' },
        logs: [],
        weeklyHistory: [],
        dailyTotals: {},
        lastDrinkDate: '2026-12-02',
      }),
      now,
    );
    assert.equal(emptyPersisted.settings.onboardingCompleted, false);
    assert.equal(emptyPersisted.settings.userName, 'Sam');

    // Legacy user upgrading with prior logs skips forced onboarding
    const legacyWithActivity = parsePersistedJson(
      JSON.stringify({
        settings: { intervalMinutes: 45 },
        logs: [{ id: 'old1', ml: 250, label: 'Glass', time: '09:00' }],
        weeklyHistory: [],
        lastDrinkDate: '2026-12-02',
      }),
      now,
    );
    assert.equal(legacyWithActivity.settings.onboardingCompleted, true);

    // Completed onboarding persists as true and explicit false is respected even with activity
    const completedEmpty = parsePersistedJson(
      JSON.stringify({
        settings: { onboardingCompleted: true },
        logs: [],
        weeklyHistory: [],
        lastDrinkDate: '2026-12-02',
      }),
      now,
    );
    assert.equal(completedEmpty.settings.onboardingCompleted, true);

    const explicitFalse = parsePersistedJson(
      JSON.stringify({
        settings: { onboardingCompleted: false },
        logs: [{ id: 'a', ml: 250, label: 'Glass', time: '09:00' }],
        weeklyHistory: [],
        lastDrinkDate: '2026-12-02',
      }),
      now,
    );
    assert.equal(explicitFalse.settings.onboardingCompleted, false);
  });
});
