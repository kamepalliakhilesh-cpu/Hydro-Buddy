import type {
  AppSettings,
  BackupActionResult,
  DashboardStatePayload,
  OverlayAction,
  OverlayStatePayload,
} from '../electron/shared';

export interface HydroApi {
  getDashboardState: () => Promise<DashboardStatePayload>;
  updateSettings: (partial: Partial<AppSettings>) => Promise<AppSettings>;
  logIntake: (ml: number, label: string) => Promise<void>;
  deleteIntake: (id: string) => Promise<void>;
  resetToday: () => Promise<void>;
  triggerNow: () => Promise<void>;
  dismissGlass: () => Promise<void>;
  snoozeMinutes: (minutes: number) => Promise<void>;
  exportBackup: () => Promise<BackupActionResult>;
  importBackup: () => Promise<BackupActionResult>;
  dismissStorageWarning: () => Promise<void>;
  openUpdateRelease: () => Promise<void>;
  onDashboardUpdate: (cb: (payload: DashboardStatePayload) => void) => () => void;

  getOverlayState: () => Promise<OverlayStatePayload>;
  respondCheckIn: (action: OverlayAction) => void;
  setIgnoreMouse: (ignore: boolean) => void;
  onOverlayUpdate: (cb: (payload: OverlayStatePayload) => void) => () => void;
}

declare global {
  interface Window {
    hydroApi?: HydroApi;
  }
}
