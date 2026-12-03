import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import {
  validateBooleanFlag,
  validateDeleteIntakeId,
  validateLogIntakeArgs,
  validateOverlayAction,
  validateSettingsPatch,
  validateSnoozeMinutes,
} from '../electron/validation';

describe('IPC runtime validation', () => {
  it('accepts valid settings patches and clamps numeric bounds', () => {
    const patch = validateSettingsPatch({
      onboardingCompleted: true,
      userName: '  Alex Johnson-With-A-Very-Long-Name  ',
      intervalMinutes: 999,
      dailyGoalMl: 100,
      snoozeMinutes: 15,
      soundEnabled: true,
      tone: 'crisp',
      unit: 'oz',
      theme: 'dark',
      sleepStart: '22:30',
      activeDays: [true, true, true, true, true, false, false],
      mutedSlots: ['09:00', '09:00'],
      customTimes: ['14:15'],
      focusMode: false,
      focusUntil: null,
    });

    assert.equal(patch.onboardingCompleted, true);
    assert.equal(patch.userName, 'Alex Johnson-With-A-Very');
    assert.equal(patch.intervalMinutes, 240);
    assert.equal(patch.dailyGoalMl, 500);
    assert.equal(patch.snoozeMinutes, 15);
    assert.equal(patch.soundEnabled, true);
    assert.equal(patch.tone, 'crisp');
    assert.deepEqual(patch.mutedSlots, ['09:00']);
  });

  it('rejects malformed or unknown IPC settings payloads', () => {
    assert.throws(() => validateSettingsPatch(null));
    assert.throws(() => validateSettingsPatch([]));
    assert.throws(() => validateSettingsPatch({ unknownKey: 1 }));
    assert.throws(() => validateSettingsPatch({ onboardingCompleted: 'yes' }));
    assert.throws(() => validateSettingsPatch({ userName: 123 }));
    assert.throws(() => validateSettingsPatch({ tone: 'invalid-tone' }));
    assert.throws(() => validateSettingsPatch({ unit: 'liters' }));
    assert.throws(() => validateSettingsPatch({ sleepStart: '25:99' }));
    assert.throws(() => validateSettingsPatch({ activeDays: [true, false] }));
    assert.throws(() => validateSettingsPatch({ soundEnabled: 'yes' }));
  });

  it('validates intake, delete IDs, snooze, overlay actions, and booleans', () => {
    assert.deepEqual(validateLogIntakeArgs(7500, '  Big Bottle  '), {
      ml: 5000,
      label: 'Big Bottle',
    });
    assert.throws(() => validateLogIntakeArgs(0, 'Water'));
    assert.throws(() => validateLogIntakeArgs(-50, 'Water'));
    assert.throws(() => validateLogIntakeArgs(250, 123));

    assert.equal(validateDeleteIntakeId('l_123'), 'l_123');
    assert.throws(() => validateDeleteIntakeId('   '));
    assert.throws(() => validateDeleteIntakeId(42));

    assert.equal(validateSnoozeMinutes(300, 10), 240);
    assert.throws(() => validateSnoozeMinutes(0, 10));

    assert.equal(validateOverlayAction('yes'), 'yes');
    assert.equal(validateOverlayAction('snooze'), 'snooze');
    assert.equal(validateOverlayAction('hack'), null);

    assert.equal(validateBooleanFlag(true), true);
    assert.equal(validateBooleanFlag(false), false);
    assert.equal(validateBooleanFlag('true'), null);
  });
});
