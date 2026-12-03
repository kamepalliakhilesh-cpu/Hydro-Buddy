import { app } from 'electron';
import * as path from 'path';
import {
  appendAppLog,
  createBackupPayload,
  getLogPathForStore,
  loadStoreFromPath,
  parseAndValidateBackup,
  PersistedData,
  rolloverStoreIfNewDayAtPath,
  saveStoreToPath,
} from './persistence';

export type { BackupPayload, LoadStoreResult, PersistedData, SaveStoreResult } from './persistence';
export {
  buildDefaultWeeklyHistory,
  createBackupPayload,
  createFallbackStore,
  parseAndValidateBackup,
  parsePersistedJson,
  rolloverHistory,
  sanitizeDailyTotals,
  sanitizeLogs,
  sanitizeSettings,
  todayKey,
} from './persistence';

let lastStorageWarning: string | null = null;

export function getStorePath(): string {
  return path.join(app.getPath('userData'), 'hydro-buddy.json');
}

export function getStorageWarning(): string | null {
  return lastStorageWarning;
}

export function clearStorageWarning(): void {
  lastStorageWarning = null;
}

export function logAppEvent(level: 'INFO' | 'WARN' | 'ERROR', message: string): void {
  appendAppLog(getLogPathForStore(getStorePath()), level, message);
}

export function loadStore(now = new Date()): PersistedData {
  const res = loadStoreFromPath(getStorePath(), now);
  lastStorageWarning = res.warning;
  return res.data;
}

export function saveStore(data: PersistedData): boolean {
  const res = saveStoreToPath(getStorePath(), data);
  if (!res.ok) {
    lastStorageWarning = res.warning;
    return false;
  }
  // Clear transient write errors once a write succeeds
  if (lastStorageWarning && lastStorageWarning.startsWith('Could not save')) {
    lastStorageWarning = null;
  }
  return true;
}

export function rolloverStoreIfNewDay(data: PersistedData, now = new Date()): boolean {
  const { rolledOver, saveResult } = rolloverStoreIfNewDayAtPath(data, getStorePath(), now);
  if (saveResult && !saveResult.ok) {
    lastStorageWarning = saveResult.warning;
  }
  return rolledOver;
}

export function buildBackupJson(data: PersistedData): string {
  return JSON.stringify(createBackupPayload(data), null, 2);
}

export function restoreFromBackupJson(rawText: string): PersistedData {
  return parseAndValidateBackup(rawText);
}
