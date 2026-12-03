import {
  app,
  BrowserWindow,
  dialog,
  ipcMain,
  Menu,
  nativeImage,
  nativeTheme,
  powerMonitor,
  screen,
  session,
  shell,
  Tray,
} from 'electron';
import * as fs from 'fs';
import * as path from 'path';
import * as zlib from 'zlib';
import {
  AppSettings,
  BackupActionResult,
  DashboardStatePayload,
  DEFAULT_SETTINGS,
  OverlayStatePayload,
  ReminderState,
  ThemeMode,
  UpdateAvailableInfo,
} from './shared';
import {
  evaluateIdleSchedule,
  findMissedSlotSince,
  getMonSunDayIndex,
  isMinuteInSleep,
} from './schedule';
import {
  buildBackupJson,
  clearStorageWarning,
  getStorageWarning,
  loadStore,
  logAppEvent,
  PersistedData,
  restoreFromBackupJson,
  rolloverStoreIfNewDay,
  saveStore,
  todayKey,
} from './store';
import {
  validateBooleanFlag,
  validateDeleteIntakeId,
  validateLogIntakeArgs,
  validateOverlayAction,
  validateSettingsPatch,
  validateSnoozeMinutes,
} from './validation';
import { disposeWin32Worker, queryForegroundWindow } from './win32';
import {
  checkLatestGithubRelease,
  GITHUB_RELEASES_PAGE,
  isValidReleaseUrl,
} from './updater';

const isDev = Boolean(!app.isPackaged && process.env.VITE_DEV_SERVER_URL);
const DEV_URL = process.env.VITE_DEV_SERVER_URL ?? 'http://localhost:5173';
const FULLSCREEN_POLL_COOLDOWN_MS = 2500;

let dashboardWin: BrowserWindow | null = null;
let overlayWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let isTicking = false;

let storeData: PersistedData;
let currentState: ReminderState = 'idle';
let secondsRemaining = DEFAULT_SETTINGS.intervalMinutes * 60;
let remindEndsAt = 0;
let nextSlotTime: string | null = null;
let isExiting = false;
let exitTimer: NodeJS.Timeout | null = null;
let tickTimer: NodeJS.Timeout | null = null;
let lastTriggeredSlotKey = '';
let deferredDueSlotKey: string | null = null;
let pausedRemindSecondsRemaining: number | null = null;
let activeOverlayDisplayId: number | null = null;
let lastFullscreenCheckAt = 0;
let lastTickAt = Date.now();
let dataRevision = 1;
let lastOverlayBroadcastState: ReminderState | null = null;
let availableUpdate: UpdateAvailableInfo | null = null;

function bumpDataRevision(): void {
  dataRevision += 1;
}

function crc32(buf: Buffer): number {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type: string, data: Buffer): Buffer {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderDropletPngBuffer(size: number, darkMode: boolean): Buffer {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const cx = (size - 1) / 2;
  const bulbY = size * 0.625;
  const radius = size * 0.30;
  const topY = size * 0.11;

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      const nx = (x - cx) / radius;
      const ny = (y - bulbY) / radius;
      let inside: number;
      if (y >= bulbY) {
        inside = 1 - Math.hypot(nx, ny);
      } else {
        const taper = Math.max(0.001, (y - topY) / Math.max(1, bulbY - topY));
        const halfW = taper * radius;
        const dx = Math.abs(x - cx) / halfW;
        inside = (1 - dx) * Math.min(1, (y - topY) / (size * 0.12));
      }

      const off = rowOff + 1 + x * 4;
      if (inside > 0) {
        const alpha = Math.min(255, Math.round(inside * 4.5 * 255));
        const hlDist = Math.hypot((x - (cx - size * 0.10)) / (size * 0.08), (y - (bulbY - size * 0.05)) / (size * 0.12));
        const hl = Math.max(0, 1 - hlDist);
        const isRim = inside < 0.16;

        if (darkMode) {
          raw[off] = isRim ? 14 : Math.round(32 + hl * 200);
          raw[off + 1] = isRim ? 165 : Math.round(195 + hl * 55);
          raw[off + 2] = isRim ? 233 : Math.round(248 + hl * 7);
        } else {
          // Slightly deeper cobalt-sky outline so droplet stays crisp on light taskbars
          raw[off] = isRim ? 3 : Math.round(12 + hl * 180);
          raw[off + 1] = isRim ? 105 : Math.round(162 + hl * 72);
          raw[off + 2] = isRim ? 161 : Math.round(230 + hl * 25);
        }
        raw[off + 3] = alpha;
      }
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function createTrayIcon(darkMode = nativeTheme.shouldUseDarkColors): Electron.NativeImage {
  const img = nativeImage.createEmpty();
  img.addRepresentation({
    scaleFactor: 1.0,
    width: 16,
    height: 16,
    buffer: renderDropletPngBuffer(16, darkMode),
  });
  img.addRepresentation({
    scaleFactor: 2.0,
    width: 32,
    height: 32,
    buffer: renderDropletPngBuffer(32, darkMode),
  });
  return img;
}

function getTodayMl(): number {
  return storeData.logs.reduce((sum, item) => sum + item.ml, 0);
}

function refreshIdleSchedule(): { dueNowSlotKey: string | null; mode: 'paused' | 'snooze' | 'sleep' | 'active' } {
  const prevNext = nextSlotTime;
  const evalRes = evaluateIdleSchedule(storeData.settings, new Date(), lastTriggeredSlotKey);
  if (evalRes.snoozeExpired) {
    storeData.settings.focusMode = false;
    storeData.settings.focusUntil = null;
    saveStore(storeData);
    bumpDataRevision();
  }
  secondsRemaining = evalRes.secondsRemaining;
  nextSlotTime = evalRes.nextSlotTime;
  if (prevNext !== nextSlotTime) {
    bumpDataRevision();
  }
  return { dueNowSlotKey: evalRes.dueNowSlotKey, mode: evalRes.mode };
}

function syncElectronTheme(): void {
  const pref = storeData.settings.theme ?? 'light';
  nativeTheme.themeSource = pref;
  const isDark = nativeTheme.shouldUseDarkColors;
  if (dashboardWin && !dashboardWin.isDestroyed()) {
    dashboardWin.setBackgroundColor(isDark ? '#070B12' : '#F6F9FC');
  }
  if (tray) {
    try {
      tray.setImage(createTrayIcon(isDark));
    } catch (err) {
      logAppEvent('WARN', `Unable to update tray icon image: ${String(err)}`);
    }
  }
}

function syncLoginItem(): void {
  if (app.isPackaged) {
    app.setLoginItemSettings({ openAtLogin: Boolean(storeData.settings.openAtLogin) });
  }
}

function getCurrentSlotKey(now = new Date()): string {
  return `${todayKey(now)} ${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function getActiveOverlayDisplay(): Electron.Display {
  const all = screen.getAllDisplays();
  if (activeOverlayDisplayId !== null) {
    const found = all.find((d) => d.id === activeOverlayDisplayId);
    if (found) return found;
  }
  try {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint());
  } catch {
    return screen.getPrimaryDisplay();
  }
}

function getOverlayStripBounds(display: Electron.Display): Electron.Rectangle {
  const rightInset = Math.max(
    0,
    display.bounds.x + display.bounds.width - (display.workArea.x + display.workArea.width),
  );
  const width = Math.min(display.bounds.width, Math.max(460, rightInset + 460));
  return {
    x: display.bounds.x + display.bounds.width - width,
    y: display.bounds.y,
    width,
    height: display.bounds.height,
  };
}

function getOverlayPayload(): OverlayStatePayload {
  const display = getActiveOverlayDisplay();
  return {
    state: currentState,
    todayMl: getTodayMl(),
    dailyGoalMl: storeData.settings.dailyGoalMl,
    unit: storeData.settings.unit,
    theme: storeData.settings.theme,
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    tone: storeData.settings.tone,
    intervalMinutes: storeData.settings.intervalMinutes,
    snoozeMinutes: storeData.settings.snoozeMinutes,
    soundEnabled: storeData.settings.soundEnabled,
    workArea: display.workArea,
    screenBounds: display.bounds,
    windowBounds: getOverlayStripBounds(display),
    secondsRemaining,
    isExiting,
  };
}

function getDashboardPayload(): DashboardStatePayload {
  return {
    state: currentState,
    settings: storeData.settings,
    logs: storeData.logs,
    weeklyHistory: storeData.weeklyHistory,
    todayMl: getTodayMl(),
    lastDrinkAt: storeData.lastDrinkAt,
    secondsRemaining,
    nextSlotTime,
    shouldUseDarkColors: nativeTheme.shouldUseDarkColors,
    dataRevision,
    storageWarning: getStorageWarning(),
    availableUpdate,
  };
}

function broadcastState(): void {
  if (dashboardWin && !dashboardWin.isDestroyed() && dashboardWin.isVisible()) {
    dashboardWin.webContents.send('dashboard:state', getDashboardPayload());
  }
  if (overlayWin && !overlayWin.isDestroyed()) {
    if (currentState !== 'idle' || lastOverlayBroadcastState !== 'idle') {
      lastOverlayBroadcastState = currentState;
      overlayWin.webContents.send('overlay:state', getOverlayPayload());
    }
  }
}

function syncOverlayVisibility(): void {
  if (!overlayWin || overlayWin.isDestroyed()) return;
  if (currentState === 'idle') {
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.hide();
  } else {
    const display = getActiveOverlayDisplay();
    overlayWin.setBounds(getOverlayStripBounds(display));
    overlayWin.setIgnoreMouseEvents(true, { forward: true });
    overlayWin.showInactive();
    overlayWin.setAlwaysOnTop(true, 'screen-saver');
  }
}

function transitionTo(
  next: ReminderState,
  options?: { resumeRemainingSeconds?: number | null },
): void {
  if (exitTimer) {
    clearTimeout(exitTimer);
    exitTimer = null;
  }
  isExiting = false;
  currentState = next;

  if (next === 'idle') {
    activeOverlayDisplayId = null;
    remindEndsAt = 0;
    refreshIdleSchedule();
  } else {
    // Record current minute slot so manual triggers inside a slot grace window do not re-trigger on dismiss
    lastTriggeredSlotKey = getCurrentSlotKey();
    try {
      activeOverlayDisplayId = screen.getDisplayNearestPoint(screen.getCursorScreenPoint()).id;
    } catch {
      activeOverlayDisplayId = screen.getPrimaryDisplay().id;
    }
    deferredDueSlotKey = null;
    lastFullscreenCheckAt = Date.now();
    const defaultDur = Math.max(5, storeData.settings.reminderDurationSeconds || 60);
    const resumeDur = options?.resumeRemainingSeconds;
    const durSec =
      typeof resumeDur === 'number' && resumeDur > 0
        ? Math.max(5, Math.min(defaultDur, resumeDur))
        : defaultDur;
    pausedRemindSecondsRemaining = null;
    remindEndsAt = Date.now() + durSec * 1000;
    secondsRemaining = durSec;
  }

  syncOverlayVisibility();
  broadcastState();
  updateTrayMenu();
  scheduleNextTick();
}

function beginExitToIdle(): void {
  if (currentState === 'idle' || isExiting) return;
  deferredDueSlotKey = null;
  pausedRemindSecondsRemaining = null;
  isExiting = true;
  remindEndsAt = 0;
  secondsRemaining = 0;
  overlayWin?.setIgnoreMouseEvents(true, { forward: true });
  broadcastState();

  exitTimer = setTimeout(() => {
    exitTimer = null;
    transitionTo('idle');
  }, 850);
}

function logIntakeMl(ml: number, label: string): void {
  const { ml: clampedMl, label: cleanLabel } = validateLogIntakeArgs(ml, label);
  rolloverStoreIfNewDay(storeData);

  const now = new Date();
  const hhmm = `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
  storeData.logs.unshift({
    id: `l_${Date.now()}_${Math.random().toString(36).slice(2, 6)}`,
    ml: clampedMl,
    label: cleanLabel,
    time: hhmm,
  });
  storeData.lastDrinkAt = Date.now();
  storeData.settings.focusMode = false;
  storeData.settings.focusUntil = null;
  deferredDueSlotKey = null;
  pausedRemindSecondsRemaining = null;
  saveStore(storeData);
  bumpDataRevision();

  if (currentState === 'remind') {
    beginExitToIdle();
  } else {
    refreshIdleSchedule();
    broadcastState();
    updateTrayMenu();
    scheduleNextTick();
  }
}

function activateSnooze(minutes = storeData.settings.snoozeMinutes): void {
  const safeMins = validateSnoozeMinutes(minutes, storeData.settings.snoozeMinutes);
  storeData.settings.focusMode = true;
  storeData.settings.focusUntil = Date.now() + safeMins * 60 * 1000;
  deferredDueSlotKey = null;
  pausedRemindSecondsRemaining = null;
  saveStore(storeData);
  bumpDataRevision();

  if (currentState === 'remind') {
    beginExitToIdle();
  } else {
    refreshIdleSchedule();
    broadcastState();
    updateTrayMenu();
    scheduleNextTick();
  }
}

function disableSnooze(): void {
  storeData.settings.focusMode = false;
  storeData.settings.focusUntil = null;
  saveStore(storeData);
  bumpDataRevision();
  refreshIdleSchedule();
  broadcastState();
  updateTrayMenu();
  scheduleNextTick();
}

async function tick(): Promise<void> {
  if (isTicking || isExiting) return;
  isTicking = true;

  try {
    const now = new Date();
    const prevTickAt = lastTickAt;
    lastTickAt = now.getTime();

    const rolledOver = rolloverStoreIfNewDay(storeData);
    if (rolledOver) {
      deferredDueSlotKey = null;
      pausedRemindSecondsRemaining = null;
      bumpDataRevision();
      updateTrayMenu();
    }

    if (currentState === 'idle') {
      const { dueNowSlotKey, mode } = refreshIdleSchedule();
      if (mode !== 'active') {
        deferredDueSlotKey = null;
        pausedRemindSecondsRemaining = null;
      }

      const missedSlotKey =
        !dueNowSlotKey && mode === 'active'
          ? findMissedSlotSince(
              storeData.settings,
              prevTickAt,
              now,
              lastTriggeredSlotKey,
              storeData.lastDrinkAt,
            )
          : null;
      const slotToTrigger = dueNowSlotKey ?? missedSlotKey;

      if (slotToTrigger) {
        lastTriggeredSlotKey = slotToTrigger;
        if (storeData.settings.pauseOnFullscreen) {
          lastFullscreenCheckAt = Date.now();
          const info = await queryForegroundWindow();
          if (
            currentState !== 'idle' ||
            isExiting ||
            !storeData.settings.remindersEnabled ||
            storeData.settings.focusMode
          ) {
            return;
          }
          if (info.isFullscreen) {
            deferredDueSlotKey = slotToTrigger;
            pausedRemindSecondsRemaining = null;
            broadcastState();
            return;
          }
        }
        deferredDueSlotKey = null;
        pausedRemindSecondsRemaining = null;
        transitionTo('remind');
        return;
      }

      if (deferredDueSlotKey && mode === 'active') {
        if (!storeData.settings.pauseOnFullscreen) {
          const resumeSec = pausedRemindSecondsRemaining;
          deferredDueSlotKey = null;
          pausedRemindSecondsRemaining = null;
          transitionTo('remind', { resumeRemainingSeconds: resumeSec });
          return;
        }
        if (Date.now() - lastFullscreenCheckAt >= FULLSCREEN_POLL_COOLDOWN_MS) {
          lastFullscreenCheckAt = Date.now();
          const info = await queryForegroundWindow();
          if (
            currentState !== 'idle' ||
            isExiting ||
            !storeData.settings.remindersEnabled ||
            storeData.settings.focusMode ||
            !deferredDueSlotKey
          ) {
            return;
          }
          if (!info.isFullscreen) {
            const resumeSec = pausedRemindSecondsRemaining;
            deferredDueSlotKey = null;
            pausedRemindSecondsRemaining = null;
            transitionTo('remind', { resumeRemainingSeconds: resumeSec });
            return;
          }
        }
      }

      broadcastState();
      return;
    }

    // Active 'remind' state: check if user entered fullscreen mid-reminder
    if (storeData.settings.pauseOnFullscreen && Date.now() - lastFullscreenCheckAt >= FULLSCREEN_POLL_COOLDOWN_MS) {
      lastFullscreenCheckAt = Date.now();
      const info = await queryForegroundWindow();
      if (currentState !== 'remind' || isExiting) {
        return;
      }
      if (info.isFullscreen) {
        const remainingBeforePause = Math.max(5, Math.ceil((remindEndsAt - Date.now()) / 1000));
        const resumeKey = lastTriggeredSlotKey || `${todayKey()} deferred`;
        transitionTo('idle');
        deferredDueSlotKey = resumeKey;
        pausedRemindSecondsRemaining = remainingBeforePause;
        return;
      }
    }

    secondsRemaining = Math.max(0, Math.ceil((remindEndsAt - Date.now()) / 1000));
    if (secondsRemaining <= 0) {
      beginExitToIdle();
      return;
    }

    broadcastState();
  } finally {
    isTicking = false;
  }
}

function isDashboardVisible(): boolean {
  return Boolean(dashboardWin && !dashboardWin.isDestroyed() && dashboardWin.isVisible());
}

function scheduleNextTick(): void {
  if (isQuitting) return;
  if (tickTimer) clearTimeout(tickTimer);
  let delay: number;
  if (currentState === 'remind' || deferredDueSlotKey !== null || isDashboardVisible()) {
    delay = Math.max(60, 1000 - (Date.now() % 1000) + 15);
  } else {
    const targetMs = secondsRemaining > 0 ? secondsRemaining * 1000 + 25 : 60_000;
    delay = Math.max(1000, Math.min(60_000, targetMs));
  }
  tickTimer = setTimeout(() => {
    void tick().finally(() => {
      scheduleNextTick();
    });
  }, delay);
}

function hardenWebContents(win: BrowserWindow): void {
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', (e, url) => {
    if (isDev && url.startsWith(DEV_URL)) return;
    if (url.startsWith('file://')) return;
    e.preventDefault();
  });
}

function resolveWindowIcon(): Electron.NativeImage {
  const pngPath = path.join(__dirname, '../build/icon.png');
  if (fs.existsSync(pngPath)) {
    const loaded = nativeImage.createFromPath(pngPath);
    if (!loaded.isEmpty()) return loaded;
  }
  return createTrayIcon(nativeTheme.shouldUseDarkColors);
}

function createDashboardWindow(): void {
  dashboardWin = new BrowserWindow({
    width: 1080,
    height: 820,
    minWidth: 460,
    minHeight: 680,
    resizable: true,
    maximizable: true,
    title: 'Hydro-Buddy',
    backgroundColor: nativeTheme.shouldUseDarkColors ? '#070B12' : '#F6F9FC',
    autoHideMenuBar: true,
    icon: resolveWindowIcon(),
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  if (app.isPackaged) {
    dashboardWin.removeMenu();
  }
  hardenWebContents(dashboardWin);

  if (isDev) {
    dashboardWin.loadURL(`${DEV_URL}/index.html`);
  } else {
    dashboardWin.loadFile(path.join(__dirname, '../dist/index.html'));
  }

  dashboardWin.on('hide', () => {
    scheduleNextTick();
  });

  dashboardWin.on('show', () => {
    scheduleNextTick();
  });

  dashboardWin.on('closed', () => {
    dashboardWin = null;
    scheduleNextTick();
  });
}

function createOverlayWindow(): void {
  const bounds = getOverlayStripBounds(screen.getPrimaryDisplay());
  overlayWin = new BrowserWindow({
    x: bounds.x,
    y: bounds.y,
    width: bounds.width,
    height: bounds.height,
    transparent: true,
    frame: false,
    alwaysOnTop: true,
    skipTaskbar: true,
    resizable: false,
    movable: false,
    hasShadow: false,
    focusable: false,
    show: false,
    webPreferences: {
      preload: path.join(__dirname, 'preload.js'),
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  hardenWebContents(overlayWin);
  overlayWin.setIgnoreMouseEvents(true, { forward: true });

  if (isDev) {
    overlayWin.loadURL(`${DEV_URL}/overlay.html`);
  } else {
    overlayWin.loadFile(path.join(__dirname, '../dist/overlay.html'));
  }
}

function applySettingsPatch(validated: Partial<AppSettings>): void {
  const prev = storeData.settings;
  const next: AppSettings = { ...prev, ...validated };

  if (validated.focusMode !== undefined) {
    if (!validated.focusMode) {
      next.focusUntil = null;
    } else if (validated.focusUntil === undefined) {
      next.focusUntil = Date.now() + next.snoozeMinutes * 60 * 1000;
    }
  }
  if (next.focusMode) {
    deferredDueSlotKey = null;
    pausedRemindSecondsRemaining = null;
  }

  const themeChanged = prev.theme !== next.theme;
  const loginChanged = prev.openAtLogin !== next.openAtLogin;
  const trayChanged =
    prev.focusMode !== next.focusMode ||
    prev.snoozeMinutes !== next.snoozeMinutes ||
    prev.theme !== next.theme ||
    prev.unit !== next.unit ||
    prev.dailyGoalMl !== next.dailyGoalMl;

  if (validated.pauseOnFullscreen === true) {
    lastFullscreenCheckAt = 0;
  }

  storeData.settings = next;
  saveStore(storeData);
  bumpDataRevision();

  if (themeChanged) {
    syncElectronTheme();
  }
  if (loginChanged) {
    syncLoginItem();
  }

  const now = new Date();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const monSunIdx = getMonSunDayIndex(now);
  const shouldSilenceActive =
    !next.remindersEnabled ||
    !next.activeDays[monSunIdx] ||
    isMinuteInSleep(nowMin, next) ||
    Boolean(next.focusMode && next.focusUntil && next.focusUntil > now.getTime());

  if (currentState === 'remind' && shouldSilenceActive) {
    beginExitToIdle();
    return;
  }

  if (currentState === 'idle') {
    refreshIdleSchedule();
  }
  broadcastState();
  if (trayChanged) {
    updateTrayMenu();
  }
  scheduleNextTick();
}

function showDashboardWindow(): void {
  if (!dashboardWin || dashboardWin.isDestroyed()) {
    createDashboardWindow();
  }
  if (!dashboardWin) return;
  if (dashboardWin.isMinimized()) dashboardWin.restore();
  if (!dashboardWin.isVisible()) dashboardWin.show();
  dashboardWin.focus();
  if (currentState === 'idle') refreshIdleSchedule();
  broadcastState();
  scheduleNextTick();
}

function updateTrayMenu(): void {
  if (!tray) return;
  const snoozeMins = storeData.settings.snoozeMinutes;
  const snoozeLabel = storeData.settings.focusMode
    ? 'Resume Reminders'
    : `Snooze Reminders (${snoozeMins}m)`;
  const currentTheme: ThemeMode = storeData.settings.theme ?? 'light';

  const menu = Menu.buildFromTemplate([
    {
      label: 'Open Hydro-Buddy',
      click: showDashboardWindow,
    },
    {
      label: 'Show Water Glass Now',
      click: () => transitionTo('remind'),
    },
    {
      label: snoozeLabel,
      click: () => {
        if (storeData.settings.focusMode) {
          disableSnooze();
        } else {
          activateSnooze(snoozeMins);
        }
      },
    },
    {
      label: 'Theme',
      submenu: [
        {
          label: 'System Default',
          type: 'radio',
          checked: currentTheme === 'system',
          click: () => applySettingsPatch({ theme: 'system' }),
        },
        {
          label: 'Light Mode',
          type: 'radio',
          checked: currentTheme === 'light',
          click: () => applySettingsPatch({ theme: 'light' }),
        },
        {
          label: 'Dark Mode',
          type: 'radio',
          checked: currentTheme === 'dark',
          click: () => applySettingsPatch({ theme: 'dark' }),
        },
      ],
    },
    { type: 'separator' },
    {
      label: 'Quit',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);

  try {
    tray.setContextMenu(menu);
    const ml = getTodayMl();
    const goal = storeData.settings.dailyGoalMl;
    const tipVol =
      storeData.settings.unit === 'oz'
        ? `${Math.round((ml / 29.5735) * 10) / 10} / ${Math.round((goal / 29.5735) * 10) / 10} oz`
        : `${ml} / ${goal} ml`;
    tray.setToolTip(`Hydro-Buddy • ${tipVol}`);
  } catch (err) {
    logAppEvent('WARN', `Failed updating tray menu/tooltip: ${String(err)}`);
  }
}

async function handleExportBackup(): Promise<BackupActionResult> {
  try {
    const defaultName = `hydro-buddy-backup-${todayKey()}.json`;
    const parent = dashboardWin && !dashboardWin.isDestroyed() ? dashboardWin : undefined;
    const opts: Electron.SaveDialogOptions = {
      title: 'Export Hydro-Buddy Backup',
      defaultPath: defaultName,
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    };
    const res = parent
      ? await dialog.showSaveDialog(parent, opts)
      : await dialog.showSaveDialog(opts);

    if (res.canceled || !res.filePath) {
      return { ok: false, cancelled: true, message: 'Export cancelled.' };
    }

    const content = buildBackupJson(storeData);
    fs.writeFileSync(res.filePath, content, 'utf-8');
    return {
      ok: true,
      message: 'Backup exported successfully.',
      filePath: res.filePath,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logAppEvent('ERROR', `Export backup failed: ${msg}`);
    return { ok: false, message: `Export failed: ${msg}` };
  }
}

async function handleImportBackup(): Promise<BackupActionResult> {
  try {
    const parent = dashboardWin && !dashboardWin.isDestroyed() ? dashboardWin : undefined;
    const opts: Electron.OpenDialogOptions = {
      title: 'Import Hydro-Buddy Backup',
      properties: ['openFile'],
      filters: [{ name: 'JSON Backup', extensions: ['json'] }],
    };
    const res = parent
      ? await dialog.showOpenDialog(parent, opts)
      : await dialog.showOpenDialog(opts);

    if (res.canceled || res.filePaths.length === 0) {
      return { ok: false, cancelled: true, message: 'Import cancelled.' };
    }

    const filePath = res.filePaths[0];
    const raw = fs.readFileSync(filePath, 'utf-8');
    const restored = restoreFromBackupJson(raw);

    storeData = restored;
    deferredDueSlotKey = null;
    saveStore(storeData);
    bumpDataRevision();
    syncElectronTheme();
    syncLoginItem();
    if (currentState === 'idle') {
      refreshIdleSchedule();
    }
    broadcastState();
    updateTrayMenu();
    scheduleNextTick();

    return {
      ok: true,
      message: 'Backup restored successfully.',
      filePath,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    logAppEvent('WARN', `Import backup failed: ${msg}`);
    return { ok: false, message: `Import failed: ${msg}` };
  }
}

function registerIpc(): void {
  ipcMain.handle('dashboard:get-state', () => {
    const rolled = rolloverStoreIfNewDay(storeData);
    if (rolled) bumpDataRevision();
    if (currentState === 'idle') refreshIdleSchedule();
    return getDashboardPayload();
  });

  ipcMain.handle('dashboard:update-settings', (_e, partial: unknown) => {
    const validated = validateSettingsPatch(partial);
    applySettingsPatch(validated);
    return storeData.settings;
  });

  ipcMain.handle('dashboard:log-intake', (_e, ml: unknown, label: unknown) => {
    const { ml: validMl, label: validLabel } = validateLogIntakeArgs(ml, label);
    logIntakeMl(validMl, validLabel);
  });

  ipcMain.handle('dashboard:delete-intake', (_e, id: unknown) => {
    const validId = validateDeleteIntakeId(id);
    rolloverStoreIfNewDay(storeData);
    storeData.logs = storeData.logs.filter((item) => item.id !== validId);
    if (storeData.logs.length === 0) {
      storeData.lastDrinkAt = null;
    }
    saveStore(storeData);
    bumpDataRevision();
    broadcastState();
    updateTrayMenu();
  });

  ipcMain.handle('dashboard:reset-today', () => {
    rolloverStoreIfNewDay(storeData);
    storeData.logs = [];
    storeData.lastDrinkAt = null;
    deferredDueSlotKey = null;
    pausedRemindSecondsRemaining = null;
    saveStore(storeData);
    bumpDataRevision();
    broadcastState();
    updateTrayMenu();
  });

  ipcMain.handle('dashboard:trigger-now', () => {
    transitionTo('remind');
  });

  ipcMain.handle('dashboard:dismiss-glass', () => {
    beginExitToIdle();
  });

  ipcMain.handle('dashboard:snooze', (_e, minutes: unknown) => {
    const mins = validateSnoozeMinutes(minutes, storeData.settings.snoozeMinutes);
    activateSnooze(mins);
  });

  ipcMain.handle('dashboard:export-backup', () => handleExportBackup());
  ipcMain.handle('dashboard:import-backup', () => handleImportBackup());

  ipcMain.handle('dashboard:dismiss-storage-warning', () => {
    clearStorageWarning();
    bumpDataRevision();
    broadcastState();
  });

  ipcMain.handle('dashboard:open-release', async () => {
    const target = availableUpdate?.releaseUrl;
    const url = target && isValidReleaseUrl(target) ? target : GITHUB_RELEASES_PAGE;
    await shell.openExternal(url);
  });

  ipcMain.handle('overlay:get-state', () => getOverlayPayload());

  ipcMain.on('overlay:respond', (_e, rawAction: unknown) => {
    const action = validateOverlayAction(rawAction);
    if (!action) {
      logAppEvent('WARN', `Ignored invalid overlay action: ${String(rawAction)}`);
      return;
    }
    if (action === 'yes') {
      logIntakeMl(250, 'Reminder');
    } else if (action === 'no') {
      beginExitToIdle();
    } else if (action === 'remind_later') {
      activateSnooze(Math.min(5, storeData.settings.snoozeMinutes));
    } else if (action === 'snooze') {
      activateSnooze(storeData.settings.snoozeMinutes);
    }
  });

  ipcMain.on('overlay:set-ignore-mouse', (_e, rawIgnore: unknown) => {
    const ignore = validateBooleanFlag(rawIgnore);
    if (ignore === null) {
      logAppEvent('WARN', `Ignored invalid overlay:set-ignore-mouse flag: ${String(rawIgnore)}`);
      return;
    }
    if (overlayWin && !overlayWin.isDestroyed()) {
      if (ignore) {
        overlayWin.setIgnoreMouseEvents(true, { forward: true });
      } else {
        overlayWin.setIgnoreMouseEvents(false);
      }
    }
  });
}

const gotSingleInstanceLock = app.requestSingleInstanceLock();
if (!gotSingleInstanceLock) {
  app.quit();
} else {
  app.setAppUserModelId('com.hydrobuddy.desktop');

  app.on('second-instance', () => {
    showDashboardWindow();
  });

  app.whenReady().then(() => {
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => {
      callback(false);
    });
    session.defaultSession.webRequest.onBeforeRequest((details, callback) => {
      const url = details.url;
      const allowedLocal =
        url.startsWith('file://') ||
        url.startsWith('data:') ||
        url.startsWith('blob:') ||
        url.startsWith('devtools://') ||
        (isDev &&
          (url.startsWith(DEV_URL) ||
            url.startsWith('ws://localhost:') ||
            url.startsWith('ws://127.0.0.1:')));
      if (!allowedLocal) {
        logAppEvent('WARN', `Blocked outbound non-local request: ${url}`);
      }
      callback({ cancel: !allowedLocal });
    });

    storeData = loadStore();
    syncElectronTheme();
    syncLoginItem();
    refreshIdleSchedule();

    nativeTheme.on('updated', () => {
      if (storeData.settings.theme === 'system') {
        syncElectronTheme();
        bumpDataRevision();
        broadcastState();
      } else if (tray) {
        try {
          tray.setImage(createTrayIcon(nativeTheme.shouldUseDarkColors));
        } catch (err) {
          logAppEvent('WARN', `Unable to update tray icon on theme change: ${String(err)}`);
        }
      }
    });

    const refreshDisplayBounds = (): void => {
      if (overlayWin && !overlayWin.isDestroyed()) {
        overlayWin.setBounds(getOverlayStripBounds(getActiveOverlayDisplay()));
      }
      broadcastState();
    };
    screen.on('display-metrics-changed', refreshDisplayBounds);
    screen.on('display-added', refreshDisplayBounds);
    screen.on('display-removed', refreshDisplayBounds);

    process.on('uncaughtException', (err) => {
      logAppEvent('ERROR', `Uncaught exception in main process: ${err.stack || err.message}`);
    });
    process.on('unhandledRejection', (reason) => {
      logAppEvent('ERROR', `Unhandled rejection in main process: ${String(reason)}`);
    });
    app.on('render-process-gone', (_e, _wc, details) => {
      logAppEvent('ERROR', `Renderer process gone: reason=${details.reason} exitCode=${details.exitCode}`);
    });
    app.on('child-process-gone', (_e, details) => {
      logAppEvent('WARN', `Child process gone: type=${details.type} reason=${details.reason}`);
    });

    powerMonitor.on('resume', () => {
      void tick().finally(() => {
        scheduleNextTick();
      });
    });
    powerMonitor.on('unlock-screen', () => {
      void tick().finally(() => {
        scheduleNextTick();
      });
    });

    registerIpc();
    createDashboardWindow();
    createOverlayWindow();

    try {
      tray = new Tray(createTrayIcon(nativeTheme.shouldUseDarkColors));
      tray.on('double-click', showDashboardWindow);
      updateTrayMenu();
    } catch (err) {
      tray = null;
      logAppEvent('WARN', `Unable to initialize system tray icon: ${String(err)}`);
    }

    scheduleNextTick();

    void checkLatestGithubRelease(app.getVersion()).then((info) => {
      if (!info || isQuitting) return;
      availableUpdate = info;
      bumpDataRevision();
      broadcastState();
    });
  });

  app.on('window-all-closed', () => {
    // Keep Hydro-Buddy running in the tray when the dashboard window is closed
  });

  app.on('before-quit', () => {
    isQuitting = true;
    if (tickTimer) {
      clearTimeout(tickTimer);
      tickTimer = null;
    }
    if (exitTimer) {
      clearTimeout(exitTimer);
      exitTimer = null;
    }
    disposeWin32Worker();
  });
}
