import { contextBridge, ipcRenderer } from 'electron';
import {
  AppSettings,
  BackupActionResult,
  DashboardStatePayload,
  OverlayAction,
  OverlayStatePayload,
} from './shared';

contextBridge.exposeInMainWorld('hydroApi', {
  // Dashboard -> Main
  getDashboardState: (): Promise<DashboardStatePayload> => ipcRenderer.invoke('dashboard:get-state'),
  updateSettings: (partial: Partial<AppSettings>): Promise<AppSettings> =>
    ipcRenderer.invoke('dashboard:update-settings', partial),
  logIntake: (ml: number, label: string): Promise<void> =>
    ipcRenderer.invoke('dashboard:log-intake', ml, label),
  deleteIntake: (id: string): Promise<void> => ipcRenderer.invoke('dashboard:delete-intake', id),
  resetToday: (): Promise<void> => ipcRenderer.invoke('dashboard:reset-today'),
  triggerNow: (): Promise<void> => ipcRenderer.invoke('dashboard:trigger-now'),
  dismissGlass: (): Promise<void> => ipcRenderer.invoke('dashboard:dismiss-glass'),
  snoozeMinutes: (minutes: number): Promise<void> => ipcRenderer.invoke('dashboard:snooze', minutes),
  exportBackup: (): Promise<BackupActionResult> => ipcRenderer.invoke('dashboard:export-backup'),
  importBackup: (): Promise<BackupActionResult> => ipcRenderer.invoke('dashboard:import-backup'),
  dismissStorageWarning: (): Promise<void> => ipcRenderer.invoke('dashboard:dismiss-storage-warning'),
  openUpdateRelease: (): Promise<void> => ipcRenderer.invoke('dashboard:open-release'),
  onDashboardUpdate: (cb: (payload: DashboardStatePayload) => void) => {
    const handler = (_: unknown, payload: DashboardStatePayload) => cb(payload);
    ipcRenderer.on('dashboard:state', handler);
    return () => ipcRenderer.removeListener('dashboard:state', handler);
  },

  // Overlay -> Main
  getOverlayState: (): Promise<OverlayStatePayload> => ipcRenderer.invoke('overlay:get-state'),
  respondCheckIn: (action: OverlayAction): void => ipcRenderer.send('overlay:respond', action),
  setIgnoreMouse: (ignore: boolean): void => ipcRenderer.send('overlay:set-ignore-mouse', ignore),
  onOverlayUpdate: (cb: (payload: OverlayStatePayload) => void) => {
    const handler = (_: unknown, payload: OverlayStatePayload) => cb(payload);
    ipcRenderer.on('overlay:state', handler);
    return () => ipcRenderer.removeListener('overlay:state', handler);
  },
});
