import type {
  AppSettings,
  DailyHistoryEntry,
  DashboardStatePayload,
  IntakeLogEntry,
  MessageTone,
  ReminderState,
  ThemeMode,
  UpdateAvailableInfo,
  VolumeUnit,
} from '../electron/shared';
import {
  DEFAULT_SETTINGS,
  MAX_DAILY_GOAL_ML,
  MAX_INTAKE_ML,
  MIN_DAILY_GOAL_ML,
  ML_PER_OZ,
} from '../electron/shared';
import {
  computeScheduleSlots,
  formatVolume,
  fromMinutes,
  getSleepDurationMinutes,
  isMinuteInSleep,
  toMinutes,
} from '../electron/schedule';

type TabView = 'today' | 'reminders' | 'insights';

interface UiState {
  activeView: TabView;
  onboardingCompleted: boolean;
  userName: string;
  theme: ThemeMode;
  shouldUseDarkColors: boolean;
  unit: VolumeUnit;
  dailyGoalMl: number;
  celebratedToday: boolean;
  logs: IntakeLogEntry[];
  weeklyHistory: DailyHistoryEntry[];
  overlayState: ReminderState;
  secondsRemaining: number;
  nextSlotTime: string | null;
  availableUpdate: UpdateAvailableInfo | null;
  reminders: {
    enabled: boolean;
    intervalMin: number;
    reminderDurationSeconds: number;
    snoozeMinutes: number;
    soundEnabled: boolean;
    sleepEnabled: boolean;
    sleepStart: string;
    sleepEnd: string;
    activeDays: boolean[];
    mutedSlots: string[];
    customTimes: string[];
    tone: MessageTone;
    snoozedUntil: number | null;
    pauseOnFullscreen: boolean;
    openAtLogin: boolean;
  };
}

const TAB_STORAGE_KEY = 'hydro_buddy_active_tab';
const PRESET_INTERVALS = [15, 30, 45, 60, 90];
const SHORT_DAYS = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'];
const THEME_CYCLE: ThemeMode[] = ['light', 'dark', 'system'];

const THEME_ICONS: Record<ThemeMode, string> = {
  light:
    '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><circle cx="12" cy="12" r="4"/><path d="M12 2v2M12 20v2M4.93 4.93l1.41 1.41M17.66 17.66l1.41 1.41M2 12h2M20 12h2M6.34 17.66l-1.41 1.41M19.07 4.93l-1.41 1.41"/></svg>',
  dark:
    '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><path d="M12 3a6 6 0 0 0 9 9 9 9 0 1 1-9-9Z"/></svg>',
  system:
    '<svg class="w-3.5 h-3.5" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"><rect x="2" y="3" width="20" height="14" rx="2"/><path d="M8 21h8M12 17v4"/></svg>',
};

const DROPLET_ICON_SVG =
  '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M7 16.3c2.2 0 4-1.83 4-4.05 0-1.16-.57-2.26-1.71-3.19S7.29 6.75 7 5.3c-.29 1.45-1.14 2.84-2.29 3.76S3 11.1 3 12.25c0 2.22 1.8 4.05 4 4.05z"/><path d="M12.56 6.6A10.97 10.97 0 0 0 14 3.02c.5 2.5 2 4.9 4 6.5s3 3.5 3 5.5a6.98 6.98 0 0 1-11.91 4.97"/></svg>';

const TRASH_ICON_SVG =
  '<svg class="w-4 h-4" viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round"><path d="M3 6h18"/><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"/><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"/><line x1="10" x2="10" y1="11" y2="17"/><line x1="14" x2="14" y1="11" y2="17"/></svg>';

const api = window.hydroApi;
let showAllSlots = false;
let toastTimer: number | null = null;
let bannerTimer: number | null = null;
let counterRafId: number | null = null;
let obTankRafId: number | null = null;
let obSleepZzzTimer: number | null = null;
let confettiRafId: number | null = null;
let confettiCanvas: HTMLCanvasElement | null = null;
let resetConfirmTimer: number | null = null;
let settingsDebounceTimer: number | null = null;
let pendingDebouncedPatch: Partial<AppSettings> = {};
let lastDataRevision = -1;
let lastOverlayState: ReminderState = 'idle';
let unsubscribeDashboardUpdate: (() => void) | null = null;
let obCurrentStep = 1;
let obWeightUnit: 'kg' | 'lb' = 'kg';
let isDraggingSleepBar = false;
let hasCheckedInitialOnboarding = false;
const counterTweenState = { ml: 0, pct: 0 };
const obTankTween = { ml: DEFAULT_SETTINGS.dailyGoalMl };
const sleepModalState = {
  open: false,
  focus: 'start' as 'start' | 'end',
  start: DEFAULT_SETTINGS.sleepStart,
  end: DEFAULT_SETTINGS.sleepEnd,
};

function buildEmptyWeeklyHistory(): DailyHistoryEntry[] {
  const now = new Date();
  const out: DailyHistoryEntry[] = [];
  for (let offset = 6; offset >= 1; offset--) {
    const dt = new Date(now);
    dt.setDate(now.getDate() - offset);
    out.push({ day: SHORT_DAYS[dt.getDay()], ml: 0 });
  }
  return out;
}

function makeInitialUiState(): UiState {
  const prefersDark = window.matchMedia('(prefers-color-scheme: dark)').matches;
  return {
    activeView: 'today',
    onboardingCompleted: DEFAULT_SETTINGS.onboardingCompleted,
    userName: DEFAULT_SETTINGS.userName,
    theme: DEFAULT_SETTINGS.theme,
    shouldUseDarkColors:
      DEFAULT_SETTINGS.theme === 'system' ? prefersDark : DEFAULT_SETTINGS.theme === 'dark',
    unit: DEFAULT_SETTINGS.unit,
    dailyGoalMl: DEFAULT_SETTINGS.dailyGoalMl,
    celebratedToday: false,
    logs: [],
    weeklyHistory: buildEmptyWeeklyHistory(),
    overlayState: 'idle',
    secondsRemaining: DEFAULT_SETTINGS.intervalMinutes * 60,
    nextSlotTime: null,
    availableUpdate: null,
    reminders: {
      enabled: DEFAULT_SETTINGS.remindersEnabled,
      intervalMin: DEFAULT_SETTINGS.intervalMinutes,
      reminderDurationSeconds: DEFAULT_SETTINGS.reminderDurationSeconds,
      snoozeMinutes: DEFAULT_SETTINGS.snoozeMinutes,
      soundEnabled: DEFAULT_SETTINGS.soundEnabled,
      sleepEnabled: DEFAULT_SETTINGS.sleepEnabled,
      sleepStart: DEFAULT_SETTINGS.sleepStart,
      sleepEnd: DEFAULT_SETTINGS.sleepEnd,
      activeDays: [...DEFAULT_SETTINGS.activeDays],
      mutedSlots: [...DEFAULT_SETTINGS.mutedSlots],
      customTimes: [...DEFAULT_SETTINGS.customTimes],
      tone: DEFAULT_SETTINGS.tone,
      snoozedUntil: DEFAULT_SETTINGS.focusUntil,
      pauseOnFullscreen: DEFAULT_SETTINGS.pauseOnFullscreen,
      openAtLogin: DEFAULT_SETTINGS.openAtLogin,
    },
  };
}

const state: UiState = makeInitialUiState();

function persistActiveTab(): void {
  try {
    localStorage.setItem(TAB_STORAGE_KEY, state.activeView);
  } catch {
    // Ignore storage quota errors
  }
}

function applyPayload(payload: DashboardStatePayload): void {
  const s = payload.settings;
  state.overlayState = payload.state;
  state.secondsRemaining = payload.secondsRemaining;
  state.nextSlotTime = payload.nextSlotTime;
  if (payload.availableUpdate !== undefined) {
    state.availableUpdate = payload.availableUpdate;
  }
  state.onboardingCompleted = s.onboardingCompleted;
  state.userName =
    pendingDebouncedPatch.userName !== undefined ? state.userName : s.userName;
  state.theme = s.theme;
  state.shouldUseDarkColors = payload.shouldUseDarkColors;
  state.unit = s.unit;
  state.dailyGoalMl =
    pendingDebouncedPatch.dailyGoalMl !== undefined ? state.dailyGoalMl : s.dailyGoalMl;
  state.logs = payload.logs;
  state.weeklyHistory = payload.weeklyHistory;
  if (getTodayTotalMl() < state.dailyGoalMl) {
    state.celebratedToday = false;
  }
  const keepLocalSleep =
    isDraggingSleepBar ||
    pendingDebouncedPatch.sleepStart !== undefined ||
    pendingDebouncedPatch.sleepEnd !== undefined ||
    pendingDebouncedPatch.sleepEnabled !== undefined;
  state.reminders = {
    enabled: s.remindersEnabled,
    intervalMin:
      pendingDebouncedPatch.intervalMinutes !== undefined
        ? state.reminders.intervalMin
        : s.intervalMinutes,
    reminderDurationSeconds: s.reminderDurationSeconds,
    snoozeMinutes: s.snoozeMinutes,
    soundEnabled: s.soundEnabled,
    sleepEnabled: keepLocalSleep ? state.reminders.sleepEnabled : s.sleepEnabled,
    sleepStart: keepLocalSleep ? state.reminders.sleepStart : s.sleepStart,
    sleepEnd: keepLocalSleep ? state.reminders.sleepEnd : s.sleepEnd,
    activeDays: [...s.activeDays],
    mutedSlots: [...s.mutedSlots],
    customTimes: [...s.customTimes],
    tone: s.tone,
    snoozedUntil: s.focusMode ? s.focusUntil : null,
    pauseOnFullscreen: s.pauseOnFullscreen,
    openAtLogin: s.openAtLogin,
  };
  if (payload.storageWarning) {
    showSystemAlert(payload.storageWarning, { canRetry: false, canDismiss: true });
  } else if (getApi()) {
    hideSystemAlert();
  }
}

function getApi() {
  return window.hydroApi ?? api;
}

function pushSettingsPatch(partial: Partial<AppSettings>): void {
  const currentApi = getApi();
  if (currentApi) {
    void currentApi.updateSettings(partial).catch((err) => {
      console.error('Failed saving settings patch:', err);
      showSystemAlert('Unable to save settings changes. Please try again.', {
        canRetry: true,
        canDismiss: true,
      });
    });
  }
}

function flushDebouncedSettingsPatch(): void {
  if (settingsDebounceTimer !== null) {
    window.clearTimeout(settingsDebounceTimer);
    settingsDebounceTimer = null;
  }
  if (Object.keys(pendingDebouncedPatch).length === 0) return;
  const patch = { ...pendingDebouncedPatch };
  pendingDebouncedPatch = {};
  pushSettingsPatch(patch);
}

function scheduleDebouncedSettingsPatch(partial: Partial<AppSettings>, delayMs = 220): void {
  pendingDebouncedPatch = { ...pendingDebouncedPatch, ...partial };
  if (settingsDebounceTimer !== null) {
    window.clearTimeout(settingsDebounceTimer);
  }
  settingsDebounceTimer = window.setTimeout(flushDebouncedSettingsPatch, delayMs);
}

function escapeHtml(raw: string): string {
  return raw
    .replaceAll('&', '&amp;')
    .replaceAll('<', '&lt;')
    .replaceAll('>', '&gt;')
    .replaceAll('"', '&quot;')
    .replaceAll("'", '&#39;');
}

function formatVol(ml: number, includeUnit = true): string {
  return formatVolume(ml, state.unit, includeUnit);
}

function format12Hour(hhmm: string): string {
  const [h, m] = hhmm.split(':').map(Number);
  const suffix = h >= 12 ? 'PM' : 'AM';
  const h12 = h % 12 || 12;
  return `${h12}:${String(m).padStart(2, '0')} ${suffix}`;
}

function getCurrentHHMM(): string {
  const now = new Date();
  return `${String(now.getHours()).padStart(2, '0')}:${String(now.getMinutes()).padStart(2, '0')}`;
}

function getTodayTotalMl(): number {
  return state.logs.reduce((sum, item) => sum + item.ml, 0);
}

function getToneMessage(tone: MessageTone): string {
  const glass = formatVol(250);
  if (tone === 'crisp') return `Hydration check: ${glass} now.`;
  if (tone === 'playful') return `Your cells are waving! Take a ${glass} sip 💧`;
  return `Time for a refreshing ${glass} sip of water.`;
}

function getReminderSettingsForSchedule(): Pick<
  AppSettings,
  'intervalMinutes' | 'sleepEnabled' | 'sleepStart' | 'sleepEnd' | 'customTimes' | 'mutedSlots'
> {
  return {
    intervalMinutes: state.reminders.intervalMin,
    sleepEnabled: state.reminders.sleepEnabled,
    sleepStart: state.reminders.sleepStart,
    sleepEnd: state.reminders.sleepEnd,
    customTimes: state.reminders.customTimes,
    mutedSlots: state.reminders.mutedSlots,
  };
}

function formatClock(diffSec: number): string {
  const safe = Math.max(0, diffSec);
  const hrs = Math.floor(safe / 3600);
  const mins = String(Math.floor((safe % 3600) / 60)).padStart(2, '0');
  const secs = String(safe % 60).padStart(2, '0');
  return hrs > 0 ? `${hrs}:${mins}:${secs}` : `${mins}:${secs}`;
}

function prefersReducedMotion(): boolean {
  return window.matchMedia('(prefers-reduced-motion: reduce)').matches;
}

function getTimeAwareGreeting(name: string): string {
  const h = new Date().getHours();
  const suffix = name ? `, ${name}` : '';
  if (h >= 5 && h < 12) return `Good morning${suffix} — let's start fresh`;
  if (h >= 12 && h < 17) return `Good afternoon${suffix} — let's find your calm rhythm`;
  return `Late start today${suffix}? No pressure, let's set up your rhythm.`;
}

function getShortTimeGreeting(name: string): string {
  const h = new Date().getHours();
  const base = h >= 5 && h < 12 ? 'Good morning' : h >= 12 && h < 17 ? 'Good afternoon' : 'Good evening';
  return name ? `${base}, ${name}` : base;
}

// Midnight-centered 24h bar: 0% = 6 PM (1080m), 25% = 12 AM (0m), 50% = 6 AM (360m), 75% = 12 PM (720m), 100% = 6 PM
function minToBarPct(min: number): number {
  return (((min - 1080 + 1440) % 1440) / 1440) * 100;
}

function barPctToMin(pct: number): number {
  const clamped = Math.max(0, Math.min(100, pct));
  const rawMin = Math.round(((clamped / 100) * 1440) / 15) * 15;
  return (rawMin + 1080) % 1440;
}

function renderMidnightSleepSegments(
  containerEl: HTMLElement | null,
  startHHMM: string,
  endHHMM: string,
  enabled: boolean,
): void {
  if (!containerEl) return;
  containerEl.innerHTML = '';
  if (!enabled || startHHMM === endHHMM) return;
  const sPct = minToBarPct(toMinutes(startHHMM));
  const ePct = minToBarPct(toMinutes(endHHMM));
  const addSeg = (left: number, width: number) => {
    const d = document.createElement('div');
    d.className = 'absolute top-0 bottom-0 bg-indigo-500/95';
    d.style.left = `${left}%`;
    d.style.width = `${width}%`;
    containerEl.appendChild(d);
  };
  if (sPct < ePct) {
    addSeg(sPct, ePct - sPct);
  } else {
    addSeg(sPct, 100 - sPct);
    addSeg(0, ePct);
  }
}

function getSleepPresetKey(
  start = state.reminders.sleepStart,
  end = state.reminders.sleepEnd,
): 'early' | 'standard' | 'owl' | 'custom' {
  if (start === '22:00' && end === '06:00') return 'early';
  if (start === '23:00' && end === '07:00') return 'standard';
  if (start === '01:00' && end === '09:00') return 'owl';
  return 'custom';
}

function flashOnboardingSleepyDroplet(): void {
  const awake = document.getElementById('ob-mini-awake');
  const asleep = document.getElementById('ob-mini-sleep');
  const zzz = document.getElementById('ob-mini-zzz');
  if (!awake || !asleep || !zzz) return;
  awake.classList.add('hidden');
  asleep.classList.remove('hidden');
  zzz.classList.remove('hidden');
  if (obSleepZzzTimer !== null) window.clearTimeout(obSleepZzzTimer);
  obSleepZzzTimer = window.setTimeout(() => {
    obSleepZzzTimer = null;
    awake.classList.remove('hidden');
    asleep.classList.add('hidden');
    zzz.classList.add('hidden');
  }, 1800);
}

function nudgeSleepTime(which: 'start' | 'end', deltaMin: number): void {
  const cur = which === 'start' ? state.reminders.sleepStart : state.reminders.sleepEnd;
  const next = fromMinutes(toMinutes(cur) + deltaMin);
  if (which === 'start') state.reminders.sleepStart = next;
  else state.reminders.sleepEnd = next;
  state.reminders.sleepEnabled = true;

  scheduleDebouncedSettingsPatch(
    {
      sleepEnabled: true,
      sleepStart: state.reminders.sleepStart,
      sleepEnd: state.reminders.sleepEnd,
    },
    150,
  );
  renderOnboardingRhythmUI();
  renderRemindersView();
  renderTodayView(false);
  updateLiveTickers();
  const overlay = document.getElementById('onboarding-overlay');
  if (overlay && !overlay.classList.contains('hidden')) {
    flashOnboardingSleepyDroplet();
  }
}

function applySleepPreset(start: string, end: string): void {
  state.reminders.sleepEnabled = true;
  state.reminders.sleepStart = start;
  state.reminders.sleepEnd = end;
  delete pendingDebouncedPatch.sleepEnabled;
  delete pendingDebouncedPatch.sleepStart;
  delete pendingDebouncedPatch.sleepEnd;
  pushSettingsPatch({
    sleepEnabled: true,
    sleepStart: start,
    sleepEnd: end,
  });
  renderOnboardingRhythmUI();
  renderRemindersView();
  renderTodayView(false);
  updateLiveTickers();
  const overlay = document.getElementById('onboarding-overlay');
  if (overlay && !overlay.classList.contains('hidden')) {
    flashOnboardingSleepyDroplet();
  }
}

function attachSleepBarDrag(
  barId: string,
  handleStartId: string,
  handleEndId: string,
  tipStartId: string,
  tipEndId: string,
): void {
  const bar = document.getElementById(barId);
  const hStart = document.getElementById(handleStartId);
  const hEnd = document.getElementById(handleEndId);
  const tStart = document.getElementById(tipStartId);
  const tEnd = document.getElementById(tipEndId);
  if (!bar || !hStart || !hEnd || !tStart || !tEnd) return;

  const bindHandle = (handleEl: HTMLElement, tipEl: HTMLElement, which: 'start' | 'end') => {
    let dragging = false;
    handleEl.addEventListener('pointerdown', (e) => {
      e.preventDefault();
      e.stopPropagation();
      dragging = true;
      isDraggingSleepBar = true;
      if (typeof handleEl.setPointerCapture === 'function') {
        handleEl.setPointerCapture(e.pointerId);
      }
      tipEl.textContent = format12Hour(
        which === 'start' ? state.reminders.sleepStart : state.reminders.sleepEnd,
      );
      tipEl.classList.remove('hidden');
    });

    handleEl.addEventListener('pointermove', (e) => {
      if (!dragging) return;
      const rect = bar.getBoundingClientRect();
      if (rect.width <= 0) return;
      const pct = ((e.clientX - rect.left) / rect.width) * 100;
      const newHHMM = fromMinutes(barPctToMin(pct));
      if (which === 'start') state.reminders.sleepStart = newHHMM;
      else state.reminders.sleepEnd = newHHMM;
      state.reminders.sleepEnabled = true;
      tipEl.textContent = format12Hour(newHHMM);
      renderOnboardingRhythmUI();
      renderRemindersView();
      renderTodayView(false);
      updateLiveTickers();
    });

    const endDrag = () => {
      if (!dragging) return;
      dragging = false;
      isDraggingSleepBar = false;
      tipEl.classList.add('hidden');
      delete pendingDebouncedPatch.sleepEnabled;
      delete pendingDebouncedPatch.sleepStart;
      delete pendingDebouncedPatch.sleepEnd;
      pushSettingsPatch({
        sleepEnabled: true,
        sleepStart: state.reminders.sleepStart,
        sleepEnd: state.reminders.sleepEnd,
      });
      const overlay = document.getElementById('onboarding-overlay');
      if (overlay && !overlay.classList.contains('hidden')) {
        flashOnboardingSleepyDroplet();
      }
    };

    handleEl.addEventListener('pointerup', endDrag);
    handleEl.addEventListener('pointercancel', endDrag);
  };

  bindHandle(hStart, tStart, 'start');
  bindHandle(hEnd, tEnd, 'end');
}

function getModalFocusedParts(): { h24: number; h12: number; m: number; isPM: boolean } {
  const hhmm = sleepModalState.focus === 'start' ? sleepModalState.start : sleepModalState.end;
  const [h24Raw, mRaw] = hhmm.split(':').map(Number);
  const h24 = Number.isFinite(h24Raw) ? h24Raw : 0;
  const m = Number.isFinite(mRaw) ? mRaw : 0;
  const isPM = h24 >= 12;
  const h12 = h24 % 12 || 12;
  return { h24, h12, m, isPM };
}

function setModalFocusedParts(h12: number, m: number, isPM: boolean): void {
  let h24 = h12 % 12;
  if (isPM) h24 += 12;
  const hhmm = `${String(h24).padStart(2, '0')}:${String(((m % 60) + 60) % 60).padStart(2, '0')}`;
  if (sleepModalState.focus === 'start') sleepModalState.start = hhmm;
  else sleepModalState.end = hhmm;
  renderSleepEditorModal();
}

function renderSleepEditorModal(): void {
  const isStart = sleepModalState.focus === 'start';
  const { h12, m, isPM } = getModalFocusedParts();

  document.getElementById('modal-start-val')!.textContent = format12Hour(sleepModalState.start);
  document.getElementById('modal-end-val')!.textContent = format12Hour(sleepModalState.end);

  const tabStart = document.getElementById('modal-tab-start')!;
  const tabEnd = document.getElementById('modal-tab-end')!;
  tabStart.className = isStart
    ? 'spring-press rounded-xl py-2 px-3 text-left bg-white border border-indigo-300 shadow-sm transition'
    : 'spring-press rounded-xl py-2 px-3 text-left text-slate-500 hover:bg-white/60 transition';
  tabStart.setAttribute('aria-pressed', String(isStart));

  tabEnd.className = !isStart
    ? 'spring-press rounded-xl py-2 px-3 text-left bg-white border border-amber-300 shadow-sm transition'
    : 'spring-press rounded-xl py-2 px-3 text-left text-slate-500 hover:bg-white/60 transition';
  tabEnd.setAttribute('aria-pressed', String(!isStart));

  document.getElementById('modal-stepper-box')!.className = isStart
    ? 'rounded-2xl border-2 border-indigo-200 bg-indigo-50/30 p-4 space-y-4 transition-colors'
    : 'rounded-2xl border-2 border-amber-200 bg-amber-50/30 p-4 space-y-4 transition-colors';

  document.getElementById('modal-hr-display')!.textContent = String(h12).padStart(2, '0');
  document.getElementById('modal-min-display')!.textContent = String(m).padStart(2, '0');

  const activeAccent = isStart
    ? 'bg-indigo-600 text-white border-indigo-600 shadow-sm'
    : 'bg-amber-500 text-white border-amber-500 shadow-sm';
  const idleAccent = 'bg-white text-slate-600 border-slate-200 hover:bg-slate-50';

  const amBtn = document.getElementById('modal-am-btn')!;
  const pmBtn = document.getElementById('modal-pm-btn')!;
  amBtn.className = `spring-press w-14 py-2.5 rounded-xl font-mono text-xs font-extrabold border transition ${!isPM ? activeAccent : idleAccent}`;
  amBtn.setAttribute('aria-pressed', String(!isPM));
  pmBtn.className = `spring-press w-14 py-2.5 rounded-xl font-mono text-xs font-extrabold border transition ${isPM ? activeAccent : idleAccent}`;
  pmBtn.setAttribute('aria-pressed', String(isPM));

  document.querySelectorAll<HTMLButtonElement>('.modal-qmin-btn').forEach((btn) => {
    const active = Number(btn.dataset.modalQmin) === m;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = `modal-qmin-btn spring-press py-1.5 rounded-xl font-mono text-xs font-bold border transition ${active ? activeAccent : idleAccent}`;
  });

  renderMidnightSleepSegments(
    document.getElementById('modal-sleep-segments'),
    sleepModalState.start,
    sleepModalState.end,
    true,
  );
  const dur = getSleepDurationMinutes({
    sleepEnabled: true,
    sleepStart: sleepModalState.start,
    sleepEnd: sleepModalState.end,
  });
  document.getElementById('modal-sleep-readout')!.textContent =
    dur > 0
      ? `No reminders between ${format12Hour(sleepModalState.start)} and ${format12Hour(sleepModalState.end)} (${Math.floor(dur / 60)}h ${String(dur % 60).padStart(2, '0')}m)`
      : 'Start and end time match — 0h sleep duration';
}

function openSleepEditorModal(focusField: 'start' | 'end' = 'start'): void {
  sleepModalState.open = true;
  sleepModalState.focus = focusField;
  sleepModalState.start = state.reminders.sleepStart;
  sleepModalState.end = state.reminders.sleepEnd;

  const modal = document.getElementById('sleep-editor-modal')!;
  const card = document.getElementById('sleep-editor-card')!;
  modal.classList.remove('hidden');
  renderSleepEditorModal();

  if (!prefersReducedMotion()) {
    if (typeof modal.animate === 'function') {
      modal.animate([{ opacity: 0 }, { opacity: 1 }], { duration: 180, easing: 'ease-out' });
    }
    if (typeof card.animate === 'function') {
      card.animate(
        [
          { transform: 'scale(0.95) translateY(10px)', opacity: 0.7 },
          { transform: 'scale(1) translateY(0)', opacity: 1 },
        ],
        { duration: 240, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
      );
    }
  }
  document.getElementById(focusField === 'start' ? 'modal-tab-start' : 'modal-tab-end')?.focus();
}

function closeSleepEditorModal(): void {
  sleepModalState.open = false;
  document.getElementById('sleep-editor-modal')?.classList.add('hidden');
}

function updateWeightCalculator(): void {
  const weightEl = document.getElementById('ob-weight-input') as HTMLInputElement | null;
  const activityEl = document.getElementById('ob-activity-select') as HTMLSelectElement | null;
  const resultEl = document.getElementById('ob-weight-result');
  const applyBtn = document.getElementById('ob-apply-weight-btn') as HTMLButtonElement | null;
  if (!weightEl || !activityEl || !resultEl || !applyBtn) return;

  const parsed = parseFloat(weightEl.value);
  const rawWeight = Number.isFinite(parsed) && parsed > 0 ? parsed : obWeightUnit === 'lb' ? 154 : 70;
  const kg = obWeightUnit === 'lb' ? rawWeight * 0.453592 : rawWeight;
  const bonus = Number(activityEl.value) || 0;
  const recMl = Math.max(
    Math.max(1500, MIN_DAILY_GOAL_ML),
    Math.min(Math.min(4500, MAX_DAILY_GOAL_ML), Math.round((kg * 35 + bonus) / 100) * 100),
  );
  resultEl.textContent = formatVol(recMl);
  applyBtn.dataset.recMl = String(recMl);
}

function renderOnboardingGoalUI(animateTank = true): void {
  document.querySelectorAll<HTMLButtonElement>('.ob-unit-btn').forEach((btn) => {
    const active = btn.dataset.obUnit === state.unit;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'ob-unit-btn px-3 py-1 rounded-lg font-mono text-xs font-bold bg-white text-sky-700 shadow-sm transition'
      : 'ob-unit-btn px-3 py-1 rounded-lg font-mono text-xs font-semibold text-slate-500 hover:text-slate-800 transition';
  });

  document.querySelectorAll<HTMLButtonElement>('.ob-goal-card').forEach((card) => {
    const ml = Number(card.dataset.obGoal);
    const active = state.dailyGoalMl === ml;
    card.setAttribute('aria-pressed', String(active));
    const volEl = card.querySelector('.ob-goal-vol');
    if (volEl) volEl.textContent = formatVol(ml);
    card.className = active
      ? 'ob-goal-card spring-press w-full text-left p-3.5 rounded-2xl border-2 border-sky-500 bg-sky-50/60 shadow-sm transition flex items-center justify-between gap-3'
      : 'ob-goal-card spring-press w-full text-left p-3.5 rounded-2xl border border-slate-200 bg-white hover:border-sky-300 transition flex items-center justify-between gap-3';
  });

  const fillEl = document.getElementById('ob-mini-tank-fill') as HTMLElement | null;
  const valEl = document.getElementById('ob-tank-val');
  const fillPct = Math.max(22, Math.min(92, ((state.dailyGoalMl - 1000) / 3000) * 65 + 28));
  if (fillEl) fillEl.style.height = `${fillPct}%`;

  if (obTankRafId !== null) {
    cancelAnimationFrame(obTankRafId);
    obTankRafId = null;
  }

  if (valEl) {
    if (animateTank && !prefersReducedMotion()) {
      const startMl = obTankTween.ml;
      const targetMl = state.dailyGoalMl;
      const startTime = performance.now();
      const duration = 380;
      const tick = (now: number) => {
        const p = Math.min(1, (now - startTime) / duration);
        const ease = 1 - Math.pow(1 - p, 3);
        obTankTween.ml = startMl + (targetMl - startMl) * ease;
        valEl.textContent = formatVol(obTankTween.ml);
        if (p < 1) {
          obTankRafId = requestAnimationFrame(tick);
        } else {
          obTankRafId = null;
        }
      };
      obTankRafId = requestAnimationFrame(tick);
    } else {
      obTankTween.ml = state.dailyGoalMl;
      valEl.textContent = formatVol(state.dailyGoalMl);
    }
  }

  updateWeightCalculator();
}

function renderOnboardingRhythmUI(): void {
  const r = state.reminders;
  const dur = getSleepDurationMinutes(getReminderSettingsForSchedule());
  const durEl = document.getElementById('ob-sleep-duration');
  if (durEl) {
    durEl.textContent = `${Math.floor(dur / 60)}h ${String(dur % 60).padStart(2, '0')}m quiet · Strictly silenced`;
  }
  const bedEl = document.getElementById('ob-bedtime-display');
  const wakeEl = document.getElementById('ob-wakeup-display');
  if (bedEl) bedEl.textContent = format12Hour(r.sleepStart);
  if (wakeEl) wakeEl.textContent = format12Hour(r.sleepEnd);

  const presetKey = getSleepPresetKey();
  document.querySelectorAll<HTMLButtonElement>('.ob-sleep-preset').forEach((btn) => {
    const active = btn.dataset.sleepPreset === presetKey;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'ob-sleep-preset spring-press py-1.5 px-2 rounded-xl text-[11px] font-bold border border-indigo-600 bg-indigo-600 text-white shadow-sm transition text-center'
      : 'ob-sleep-preset spring-press py-1.5 px-2 rounded-xl text-[11px] font-bold border border-slate-200 bg-white text-slate-600 hover:border-indigo-300 transition text-center';
  });

  renderMidnightSleepSegments(
    document.getElementById('ob-sleep-segments'),
    r.sleepStart,
    r.sleepEnd,
    true,
  );
  const hStart = document.getElementById('ob-handle-start') as HTMLElement | null;
  const hEnd = document.getElementById('ob-handle-end') as HTMLElement | null;
  if (hStart) hStart.style.left = `${minToBarPct(toMinutes(r.sleepStart))}%`;
  if (hEnd) hEnd.style.left = `${minToBarPct(toMinutes(r.sleepEnd))}%`;

  const intInput = document.getElementById('ob-int-input') as HTMLInputElement | null;
  if (intInput && document.activeElement !== intInput) {
    intInput.value = String(r.intervalMin);
  }
  document
    .getElementById('ob-custom-interval-badge')
    ?.classList.toggle('hidden', [15, 30, 45, 60].includes(r.intervalMin));

  document.querySelectorAll<HTMLButtonElement>('.ob-int-chip').forEach((chip) => {
    const active = Number(chip.dataset.obInt) === r.intervalMin;
    chip.setAttribute('aria-pressed', String(active));
    chip.className = active
      ? 'ob-int-chip spring-press py-1.5 rounded-xl font-mono text-xs font-bold bg-sky-600 text-white shadow-pill transition'
      : 'ob-int-chip spring-press py-1.5 rounded-xl font-mono text-xs font-semibold bg-white border border-slate-200 text-slate-600 hover:border-sky-300 transition';
  });
}

function renderOnboardingSummaryUI(): void {
  const r = state.reminders;
  const chips = [
    `Goal: ${formatVol(state.dailyGoalMl)}`,
    `Every ${r.intervalMin} min`,
    `Sleep ${format12Hour(r.sleepStart)} – ${format12Hour(r.sleepEnd)}`,
    r.soundEnabled ? 'Soft Chime' : '100% Silent',
  ];
  const container = document.getElementById('ob-summary-chips');
  if (container) {
    container.innerHTML = chips
      .map(
        (c) =>
          `<span class="font-mono text-[11px] font-semibold text-slate-700 bg-slate-100 border border-slate-200/80 px-2.5 py-1 rounded-full">${escapeHtml(c)}</span>`,
      )
      .join('');
  }
  const glassLabel = document.getElementById('ob-first-glass-label');
  if (glassLabel) {
    glassLabel.textContent = `Log Your First Glass (+${formatVol(250)})`;
  }
}

function renderOnboardingStep(step: number, direction = 1): void {
  obCurrentStep = step;
  const counterEl = document.getElementById('ob-step-counter');
  if (counterEl) counterEl.textContent = `Step ${step} of 4`;

  for (let i = 1; i <= 4; i++) {
    const prog = document.getElementById(`ob-prog-${i}`) as HTMLElement | null;
    if (prog) prog.style.width = i <= step ? '100%' : '0%';
    const el = document.getElementById(`ob-step-${i}`);
    if (!el) continue;
    if (i === step) {
      el.classList.remove('hidden');
      if (direction !== 0 && !prefersReducedMotion() && typeof el.animate === 'function') {
        el.animate(
          [{ transform: `translateX(${direction * 22}px)`, opacity: 0.7 }, { transform: 'translateX(0)', opacity: 1 }],
          { duration: 280, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
        );
      }
    } else {
      el.classList.add('hidden');
    }
  }

  document.getElementById('ob-back-btn')?.classList.toggle('invisible', step === 1);
  document.getElementById('ob-footer-nav')?.classList.toggle('hidden', step === 4);

  if (step === 2) renderOnboardingGoalUI(true);
  if (step === 3) renderOnboardingRhythmUI();
  if (step === 4) renderOnboardingSummaryUI();
}

function openOnboarding(): void {
  obCurrentStep = 1;

  const overlay = document.getElementById('onboarding-overlay');
  if (!overlay) return;
  overlay.classList.remove('hidden');
  overlay.style.opacity = '1';

  const nameInput = document.getElementById('ob-name-input') as HTMLInputElement | null;
  if (nameInput) nameInput.value = state.userName || '';
  const headline = document.getElementById('ob-greeting-headline');
  if (headline) headline.textContent = getTimeAwareGreeting(state.userName);
  const intInput = document.getElementById('ob-int-input') as HTMLInputElement | null;
  if (intInput) intInput.value = String(state.reminders.intervalMin);

  const permStatus = document.getElementById('ob-perm-status');
  if (permStatus) {
    permStatus.textContent = 'Silent desktop nudges ready';
    permStatus.className = 'text-[11px] font-medium text-slate-500';
  }

  renderOnboardingStep(1, 0);
  renderOnboardingGoalUI(false);
  renderOnboardingRhythmUI();
  renderOnboardingSummaryUI();

  const mascot = document.getElementById('ob-mascot-drop');
  if (mascot && !prefersReducedMotion() && typeof mascot.animate === 'function') {
    mascot.animate(
      [
        { transform: 'translateY(-18px) scale(0.86)' },
        { transform: 'translateY(3px) scale(1.03)' },
        { transform: 'translateY(0) scale(1)' },
      ],
      { duration: 540, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
  }
}

function finishOnboarding(opts: { logFirstGlass?: boolean } = {}): void {
  if (settingsDebounceTimer !== null) {
    window.clearTimeout(settingsDebounceTimer);
    settingsDebounceTimer = null;
  }
  pendingDebouncedPatch = {};

  state.onboardingCompleted = true;
  state.activeView = 'today';
  persistActiveTab();

  pushSettingsPatch({
    onboardingCompleted: true,
    userName: state.userName,
    unit: state.unit,
    dailyGoalMl: state.dailyGoalMl,
    intervalMinutes: state.reminders.intervalMin,
    sleepEnabled: state.reminders.sleepEnabled,
    sleepStart: state.reminders.sleepStart,
    sleepEnd: state.reminders.sleepEnd,
  });

  document.getElementById('onboarding-overlay')?.classList.add('hidden');
  renderAll(false);
  animateViewEntrance('today');

  if (opts.logFirstGlass) {
    window.setTimeout(() => {
      logWater(250, 'First Glass', true);
    }, 180);
  }

  const pill = document.getElementById('header-next-pill');
  if (pill) {
    pill.classList.remove('pill-focus-pulse');
    void pill.offsetWidth;
    pill.classList.add('pill-focus-pulse');
  }
}

function getLiveReminderStatus(): {
  mode: 'active' | 'sleep' | 'snooze' | 'paused' | 'remind';
  pillText: string;
  masterText: string;
  nextSlotTime: string | null;
} {
  const r = state.reminders;
  const now = new Date();
  const nowSec = now.getHours() * 3600 + now.getMinutes() * 60 + now.getSeconds();
  const nowMin = now.getHours() * 60 + now.getMinutes();
  const monSunIdx = (now.getDay() + 6) % 7;

  if (state.overlayState === 'remind') {
    const secStr = `${Math.max(0, state.secondsRemaining)}s`;
    return {
      mode: 'remind',
      pillText: `Glass active · ${secStr}`,
      masterText: `Water glass on screen · ${secStr} left`,
      nextSlotTime: state.nextSlotTime,
    };
  }

  if (!r.enabled) {
    return {
      mode: 'paused',
      pillText: 'Reminders Off',
      masterText: 'Reminders paused',
      nextSlotTime: null,
    };
  }

  if (r.snoozedUntil && r.snoozedUntil > Date.now()) {
    const rem = getApi()
      ? state.secondsRemaining
      : Math.max(1, Math.ceil((r.snoozedUntil - Date.now()) / 1000));
    const clock = formatClock(rem);
    return {
      mode: 'snooze',
      pillText: `Snoozed ${clock}`,
      masterText: `Snoozed · Resumes in ${clock}`,
      nextSlotTime: null,
    };
  }

  if (!r.activeDays[monSunIdx]) {
    return {
      mode: 'paused',
      pillText: 'Off today',
      masterText: 'Reminders paused for today',
      nextSlotTime: null,
    };
  }

  if (isMinuteInSleep(nowMin, getReminderSettingsForSchedule())) {
    const wake = format12Hour(r.sleepEnd);
    return {
      mode: 'sleep',
      pillText: `Sleeping · ${wake}`,
      masterText: `Sleep Mode · Resumes at ${wake}`,
      nextSlotTime: r.sleepEnd,
    };
  }

  const activeSlots = computeScheduleSlots(getReminderSettingsForSchedule()).filter((s) => !s.muted);
  if (activeSlots.length === 0) {
    return {
      mode: 'paused',
      pillText: 'All Slots Muted',
      masterText: 'All reminder slots muted',
      nextSlotTime: null,
    };
  }

  let nextSlot = activeSlots.find((s) => s.min * 60 > nowSec);
  let diffSec = 0;
  if (nextSlot) {
    diffSec = nextSlot.min * 60 - nowSec;
  } else {
    nextSlot = activeSlots[0];
    diffSec = 86400 - nowSec + nextSlot.min * 60;
  }

  const hasApi = Boolean(getApi());
  const clockStr = formatClock(hasApi ? state.secondsRemaining : diffSec);
  const slotTime = hasApi ? state.nextSlotTime ?? nextSlot.time : nextSlot.time;
  return {
    mode: 'active',
    pillText: `Next in ${clockStr}`,
    masterText: `Next in ${clockStr} (${format12Hour(slotTime)}) · ${activeSlots.length} daily slots`,
    nextSlotTime: slotTime,
  };
}

function showSystemAlert(
  message: string,
  opts: { canRetry?: boolean; canDismiss?: boolean } = {},
): void {
  const banner = document.getElementById('system-alert-banner');
  const textEl = document.getElementById('system-alert-text');
  const retryBtn = document.getElementById('system-alert-retry-btn');
  const dismissBtn = document.getElementById('system-alert-dismiss-btn');
  if (!banner || !textEl || !retryBtn || !dismissBtn) return;

  textEl.textContent = message;
  retryBtn.classList.toggle('hidden', !opts.canRetry);
  dismissBtn.classList.toggle('hidden', !opts.canDismiss);
  banner.classList.remove('hidden');
}

function hideSystemAlert(): void {
  const banner = document.getElementById('system-alert-banner');
  if (banner) banner.classList.add('hidden');
}

function showToast(text: string, icon = '💧'): void {
  const toast = document.getElementById('toast')!;
  document.getElementById('toast-icon')!.textContent = icon;
  document.getElementById('toast-text')!.textContent = text;
  toast.classList.remove('opacity-0', 'translate-y-3');
  toast.classList.add('opacity-100', 'translate-y-0');
  if (toastTimer !== null) window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => {
    toast.classList.add('opacity-0', 'translate-y-3');
    toast.classList.remove('opacity-100', 'translate-y-0');
  }, 2300);
}

function triggerSilentNotification(): void {
  const banner = document.getElementById('push-banner') as HTMLElement;
  document.getElementById('push-banner-msg')!.textContent = getToneMessage(state.reminders.tone);
  document.getElementById('notif-btn-drink')!.textContent = `Drink +${formatVol(250)}`;
  document.getElementById('notif-btn-snooze')!.textContent = `Snooze ${state.reminders.snoozeMinutes}m`;
  banner.style.pointerEvents = 'auto';
  banner.style.opacity = '1';
  banner.style.transform = 'translate(-50%, 0)';
  if (bannerTimer !== null) window.clearTimeout(bannerTimer);
  bannerTimer = window.setTimeout(hideNotificationBanner, 9000);
}

function hideNotificationBanner(): void {
  const banner = document.getElementById('push-banner') as HTMLElement;
  banner.style.pointerEvents = 'none';
  banner.style.opacity = '0';
  banner.style.transform = 'translate(-50%, -140%)';
  if (bannerTimer !== null) window.clearTimeout(bannerTimer);
}

function bounceMascot(): void {
  const mascot = document.getElementById('mascot-wrapper');
  if (!mascot || typeof mascot.animate !== 'function') return;
  mascot.animate(
    [
      { transform: 'scale(0.90) translateY(3px)' },
      { transform: 'scale(1.06) translateY(-4px)' },
      { transform: 'scale(0.98) translateY(1px)' },
      { transform: 'scale(1) translateY(0)' },
    ],
    { duration: 480, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
  );
}

function cleanupConfetti(): void {
  if (confettiRafId !== null) {
    cancelAnimationFrame(confettiRafId);
    confettiRafId = null;
  }
  if (confettiCanvas) {
    confettiCanvas.remove();
    confettiCanvas = null;
  }
}

function triggerGoalConfetti(): void {
  cleanupConfetti();
  const canvas = document.createElement('canvas');
  canvas.style.position = 'fixed';
  canvas.style.inset = '0';
  canvas.style.width = '100%';
  canvas.style.height = '100%';
  canvas.style.pointerEvents = 'none';
  canvas.style.zIndex = '60';
  canvas.width = window.innerWidth;
  canvas.height = window.innerHeight;
  document.body.appendChild(canvas);
  confettiCanvas = canvas;

  const ctx = canvas.getContext('2d');
  if (!ctx) {
    cleanupConfetti();
    return;
  }

  const colors = ['#0284C7', '#0EA5E9', '#38BDF8', '#06B6D4', '#BAE6FD'];
  const pieces = Array.from({ length: 56 }, (_, i) => {
    const angle = -Math.PI / 2 + (Math.random() - 0.5) * 1.45;
    const speed = 5 + Math.random() * 8;
    return {
      x: canvas.width * 0.5,
      y: canvas.height * 0.62,
      vx: Math.cos(angle) * speed,
      vy: Math.sin(angle) * speed - 2,
      size: 5 + Math.random() * 5,
      rot: Math.random() * Math.PI * 2,
      vrot: (Math.random() - 0.5) * 0.25,
      color: colors[i % colors.length],
    };
  });

  const start = performance.now();
  const draw = (now: number) => {
    const elapsed = now - start;
    ctx.clearRect(0, 0, canvas.width, canvas.height);
    const alpha = Math.max(0, 1 - elapsed / 1700);
    if (alpha <= 0) {
      cleanupConfetti();
      return;
    }
    ctx.globalAlpha = alpha;
    for (const p of pieces) {
      p.x += p.vx;
      p.y += p.vy;
      p.vy += 0.26;
      p.rot += p.vrot;
      ctx.save();
      ctx.translate(p.x, p.y);
      ctx.rotate(p.rot);
      ctx.fillStyle = p.color;
      ctx.fillRect(-p.size * 0.5, -p.size * 0.35, p.size, p.size * 0.7);
      ctx.restore();
    }
    confettiRafId = requestAnimationFrame(draw);
  };
  confettiRafId = requestAnimationFrame(draw);
}

function animateViewEntrance(viewId: TabView): void {
  const cards = document.querySelectorAll<HTMLElement>(`#view-${viewId} .stagger-card`);
  cards.forEach((card, idx) => {
    card.classList.remove('card-enter');
    void card.offsetWidth;
    card.style.animationDelay = `${idx * 45}ms`;
    card.classList.add('card-enter');
  });
}

function logWater(ml: number, label = 'Water', alwaysCelebrate = false): void {
  const currentApi = getApi();
  if (!ml || ml <= 0 || !currentApi) return;
  const prevTotal = getTodayTotalMl();
  const rounded = Math.round(ml);
  const newTotal = prevTotal + rounded;

  void currentApi.logIntake(rounded, label);

  const crossedGoal = prevTotal < state.dailyGoalMl && newTotal >= state.dailyGoalMl;
  if (crossedGoal && !state.celebratedToday) {
    state.celebratedToday = true;
    triggerGoalConfetti();
    showToast('Daily hydration goal achieved!', '🎉');
  } else {
    if (alwaysCelebrate) {
      triggerGoalConfetti();
    }
    showToast(`+${formatVol(rounded)} logged`, '💧');
  }
  bounceMascot();
}

function deleteLog(id: string): void {
  const currentApi = getApi();
  if (!currentApi) return;
  void currentApi.deleteIntake(id);
  showToast('Entry removed', '↩️');
}

function setIntervalMinutes(val: number, debounce = false): void {
  const clamped = Math.max(1, Math.min(240, Math.round(val)));
  state.reminders.intervalMin = clamped;
  if (debounce) {
    scheduleDebouncedSettingsPatch({ intervalMinutes: clamped });
  } else {
    delete pendingDebouncedPatch.intervalMinutes;
    pushSettingsPatch({ intervalMinutes: clamped });
  }
  renderOnboardingRhythmUI();
  renderRemindersView();
  renderTodayView(false);
  updateLiveTickers();
}

function setSwitchVisual(
  btnId: string,
  checked: boolean,
  activeBgClass: string,
  knobOn: string,
  knobOff: string,
): void {
  const btn = document.getElementById(btnId);
  if (!btn) return;
  const knob = btn.querySelector('span');
  btn.setAttribute('aria-checked', String(checked));
  btn.classList.toggle(activeBgClass, checked);
  btn.classList.toggle('bg-slate-300', !checked);
  if (knob) {
    knob.classList.toggle(knobOn, checked);
    knob.classList.toggle(knobOff, !checked);
  }
}

function resolveIsDark(): boolean {
  if (state.theme === 'dark') return true;
  if (state.theme === 'light') return false;
  return state.shouldUseDarkColors;
}

function applyDocumentTheme(): void {
  const isDark = resolveIsDark();
  const root = document.documentElement;
  root.classList.toggle('dark', isDark);
  root.classList.toggle('light', !isDark);

  const desc = document.getElementById('theme-status-desc');
  if (desc) {
    if (state.theme === 'system') {
      desc.textContent = `System Default · ${isDark ? 'Dark' : 'Light'}`;
    } else if (state.theme === 'dark') {
      desc.textContent = 'Onyx Slate Dark';
    } else {
      desc.textContent = 'Porcelain Light';
    }
  }

  const labelText =
    state.theme === 'system' ? 'System' : state.theme === 'dark' ? 'Dark' : 'Light';
  const iconHtml = THEME_ICONS[state.theme];

  document.querySelectorAll<HTMLButtonElement>('.theme-cycle-btn').forEach((btn) => {
    const iconEl = btn.querySelector('.theme-cycle-icon');
    const labelEl = btn.querySelector('.theme-cycle-label');
    if (iconEl) iconEl.innerHTML = iconHtml;
    if (labelEl) labelEl.textContent = labelText;
  });

  document.querySelectorAll<HTMLButtonElement>('.theme-btn').forEach((btn) => {
    const active = btn.dataset.theme === state.theme;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'theme-btn px-2.5 py-1.5 rounded-lg font-mono text-xs font-bold bg-white text-sky-700 shadow-sm transition'
      : 'theme-btn px-2.5 py-1.5 rounded-lg font-mono text-xs font-semibold text-slate-500 hover:text-slate-800 transition';
  });
}

function setTheme(theme: ThemeMode, notify = false): void {
  state.theme = theme;
  state.shouldUseDarkColors =
    theme === 'dark'
      ? true
      : theme === 'light'
        ? false
        : window.matchMedia('(prefers-color-scheme: dark)').matches;
  pushSettingsPatch({ theme });
  applyDocumentTheme();
  if (notify) {
    const label = theme === 'system' ? 'System Default' : theme === 'dark' ? 'Dark Mode' : 'Light Mode';
    showToast(`Theme: ${label}`, theme === 'light' ? '☀️' : theme === 'dark' ? '🌙' : '💻');
  }
}

function updateLiveTickers(): void {
  const status = getLiveReminderStatus();
  const pillText = document.getElementById('header-pill-text')!;
  const pillDot = document.getElementById('header-pill-dot')!;

  pillText.textContent = status.pillText;
  if (status.mode === 'sleep') {
    pillDot.className = 'w-2.5 h-2.5 rounded-full bg-indigo-500 shrink-0';
  } else if (status.mode === 'paused') {
    pillDot.className = 'w-2.5 h-2.5 rounded-full bg-slate-400 shrink-0';
  } else {
    pillDot.className = 'w-2.5 h-2.5 rounded-full bg-sky-500 animate-pulse shrink-0';
  }

  document.getElementById('master-countdown')!.textContent = status.masterText;

  const snoozeBtn = document.getElementById('snooze-toggle-btn') as HTMLButtonElement | null;
  if (snoozeBtn) {
    const snoozed = status.mode === 'snooze';
    snoozeBtn.textContent = snoozed ? 'Resume' : `Snooze ${state.reminders.snoozeMinutes}m`;
    snoozeBtn.disabled = !state.reminders.enabled;
    snoozeBtn.classList.toggle('opacity-45', !state.reminders.enabled);
  }

  const headerAlertBadge = document.getElementById('header-alert-mode-badge');
  if (headerAlertBadge) {
    headerAlertBadge.textContent = state.reminders.soundEnabled
      ? 'Soft Chime Visual Alerts'
      : 'Silent Visual Alerts';
  }
  const masterAlertBadge = document.getElementById('master-alert-mode-badge');
  if (masterAlertBadge) {
    masterAlertBadge.textContent = state.reminders.soundEnabled ? 'Soft Chime On' : '100% Silent';
  }

  const isSleeping = status.mode === 'sleep';
  document.getElementById('mascot-awake-face')!.classList.toggle('hidden', isSleeping);
  document.getElementById('mascot-sleep-face')!.classList.toggle('hidden', !isSleeping);
  document.getElementById('mascot-zzz')!.classList.toggle('hidden', !isSleeping);

  const now = new Date();
  const nowPct = minToBarPct(now.getHours() * 60 + now.getMinutes());
  const marker = document.getElementById('timeline-now-marker');
  if (marker) marker.style.left = `${nowPct}%`;
}

function renderNavigation(animate = true): void {
  (['today', 'reminders', 'insights'] as const).forEach((v) => {
    document.getElementById(`view-${v}`)!.classList.toggle('hidden', v !== state.activeView);
  });

  const pill = document.getElementById('nav-spring-pill') as HTMLElement | null;
  document.querySelectorAll<HTMLButtonElement>('.desktop-nav-btn').forEach((btn) => {
    const active = btn.dataset.nav === state.activeView;
    btn.setAttribute('aria-pressed', String(active));
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('text-slate-600', !active);
    btn.classList.toggle('hover:text-slate-900', !active);

    if (active && pill && btn.offsetWidth > 0) {
      const left = btn.offsetLeft - 6;
      const width = btn.offsetWidth;
      if (!animate) {
        pill.style.transition = 'none';
      }
      pill.style.transform = `translateX(${left}px)`;
      pill.style.width = `${width}px`;
      if (!animate) {
        void pill.offsetWidth;
        pill.style.transition =
          'transform 0.35s cubic-bezier(0.22, 1, 0.36, 1), width 0.35s cubic-bezier(0.22, 1, 0.36, 1)';
      }
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.mobile-nav-btn').forEach((btn) => {
    const active = btn.dataset.nav === state.activeView;
    btn.setAttribute('aria-pressed', String(active));
    if (active) btn.setAttribute('aria-current', 'page');
    else btn.removeAttribute('aria-current');
    btn.classList.toggle('bg-sky-600', active);
    btn.classList.toggle('text-white', active);
    btn.classList.toggle('shadow-pill', active);
    btn.classList.toggle('text-slate-500', !active);
  });

  if (animate) {
    animateViewEntrance(state.activeView);
    if (state.activeView === 'insights') {
      renderInsightsView(true);
    }
  }
}

function renderTodayView(animateCounters = false): void {
  document.getElementById('header-date')!.textContent = new Date().toLocaleDateString('en-US', {
    weekday: 'long',
    month: 'short',
    day: 'numeric',
  });

  const userBadge = document.getElementById('header-user-badge');
  if (userBadge) {
    if (state.userName) {
      userBadge.textContent = `Hi, ${state.userName}`;
      userBadge.classList.remove('hidden');
    } else {
      userBadge.classList.add('hidden');
    }
  }
  const greetingEl = document.getElementById('hero-time-greeting');
  if (greetingEl) greetingEl.textContent = getShortTimeGreeting(state.userName);

  const r = state.reminders;
  const sleepTxt = r.sleepEnabled
    ? `Sleep ${format12Hour(r.sleepStart)} – ${format12Hour(r.sleepEnd)}`
    : '24h Active';
  const miniSummary = document.getElementById('mini-rhythm-summary');
  if (miniSummary) miniSummary.textContent = `Every ${r.intervalMin} min · ${sleepTxt}`;

  const totalMl = getTodayTotalMl();
  const goalMl = Math.max(1, state.dailyGoalMl);
  const pct = Math.min(100, Math.round((totalMl / goalMl) * 100));
  const visualFill = Math.max(4, Math.min(100, pct));

  const circumference = 640.88;
  const targetOffset = circumference - (pct / 100) * circumference;
  (document.getElementById('water-fill-level') as HTMLElement).style.height = `${visualFill}%`;
  document.getElementById('tank-progress-ring')!.setAttribute('stroke-dashoffset', String(targetOffset));

  const heroPercent = document.getElementById('hero-percent')!;
  const heroAmount = document.getElementById('hero-amount')!;

  if (counterRafId !== null) {
    cancelAnimationFrame(counterRafId);
    counterRafId = null;
  }

  if (animateCounters) {
    const startMl = counterTweenState.ml;
    const startPct = counterTweenState.pct;
    const startTime = performance.now();
    const duration = 520;
    const step = (now: number) => {
      const p = Math.min(1, (now - startTime) / duration);
      const ease = 1 - Math.pow(1 - p, 3);
      counterTweenState.ml = startMl + (totalMl - startMl) * ease;
      counterTweenState.pct = startPct + (pct - startPct) * ease;
      heroPercent.textContent = `${Math.round(counterTweenState.pct)}%`;
      heroAmount.textContent = `${formatVol(counterTweenState.ml, false)} / ${formatVol(goalMl)}`;
      if (p < 1) {
        counterRafId = requestAnimationFrame(step);
      } else {
        counterRafId = null;
      }
    };
    counterRafId = requestAnimationFrame(step);
  } else {
    counterTweenState.ml = totalMl;
    counterTweenState.pct = pct;
    heroPercent.textContent = `${pct}%`;
    heroAmount.textContent = `${formatVol(totalMl, false)} / ${formatVol(goalMl)}`;
  }

  const rem = Math.max(0, goalMl - totalMl);
  document.getElementById('hero-remaining')!.textContent =
    rem > 0
      ? `${formatVol(rem)} left to reach your daily goal`
      : `Goal surpassed by ${formatVol(totalMl - goalMl)}!`;

  const titleEl = document.getElementById('hydration-status-title')!;
  const badgeEl = document.getElementById('hydration-status-badge')!;
  const speechEl = document.getElementById('mascot-speech')!;
  const mouth = document.getElementById('mascot-mouth')!;

  if (pct >= 100) {
    titleEl.textContent = 'Daily goal achieved!';
    badgeEl.textContent = '100% Complete';
    speechEl.textContent = 'Amazing work! You hit peak hydration today.';
    mouth.setAttribute('d', 'M18.5 32C20.5 36.2 27.5 36.2 29.5 32');
  } else if (pct >= 50) {
    titleEl.textContent = 'Great pace — stay refreshed';
    badgeEl.textContent = 'On Track';
    speechEl.textContent = 'Halfway there! Keep sipping steadily.';
    mouth.setAttribute('d', 'M20 33C21.5 35 26.5 35 28 33');
  } else {
    titleEl.textContent = 'Start your hydration flow';
    badgeEl.textContent = 'Getting Started';
    speechEl.textContent = 'A quick glass now sets a great rhythm.';
    mouth.setAttribute('d', 'M20.5 33.5C22 34.2 26 34.2 27.5 33.5');
  }

  document.querySelectorAll<HTMLButtonElement>('.quick-add-btn').forEach((btn) => {
    const valEl = btn.querySelector('.quick-add-val');
    if (valEl) {
      valEl.textContent = `+${formatVol(Number(btn.dataset.addMl))}`;
    }
  });
  const customInput = document.getElementById('custom-ml-input') as HTMLInputElement;
  if (state.unit === 'oz') {
    customInput.min = '0.1';
    customInput.max = String(Math.floor((MAX_INTAKE_ML / ML_PER_OZ) * 10) / 10);
    customInput.step = '0.1';
    customInput.placeholder = '10';
  } else {
    customInput.min = '1';
    customInput.max = String(MAX_INTAKE_ML);
    customInput.step = '1';
    customInput.placeholder = '320';
  }
  document.getElementById('custom-unit-label')!.textContent = state.unit;

  const logList = document.getElementById('today-log-list')!;
  document.getElementById('log-count-badge')!.textContent = `${state.logs.length} ${
    state.logs.length === 1 ? 'drink' : 'drinks'
  }`;

  if (state.logs.length === 0) {
    logList.innerHTML = `
      <div class="rounded-2xl p-8 text-center border border-dashed border-slate-200 bg-slate-50/60">
        <p class="text-xs font-semibold text-slate-600">No drinks logged yet today.</p>
        <p class="text-[11px] text-slate-400 mt-1">Tap a Quick Add card to start tracking.</p>
      </div>
    `;
  } else {
    logList.innerHTML = state.logs
      .map(
        (item) => `
      <div class="group rounded-2xl px-3.5 py-2.5 bg-slate-50/70 hover:bg-sky-50/60 border border-slate-200/70 flex items-center justify-between gap-3 transition">
        <div class="flex items-center gap-3">
          <div class="w-9 h-9 rounded-xl bg-white border border-slate-200/80 text-sky-600 flex items-center justify-center shadow-sm shrink-0">
            ${DROPLET_ICON_SVG}
          </div>
          <div>
            <p class="font-mono tabular-nums text-xs font-bold text-slate-900">${formatVol(item.ml)} <span class="font-sans font-medium text-slate-500">· ${escapeHtml(item.label)}</span></p>
            <p class="font-mono text-[11px] text-slate-400">${format12Hour(item.time)}</p>
          </div>
        </div>
        <button data-delete-id="${escapeHtml(item.id)}" type="button" class="delete-log-btn p-2 rounded-xl text-slate-400 hover:text-rose-600 hover:bg-rose-50 transition" title="Undo entry">
          ${TRASH_ICON_SVG}
        </button>
      </div>
    `,
      )
      .join('');

    logList.querySelectorAll<HTMLButtonElement>('.delete-log-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        if (btn.dataset.deleteId) deleteLog(btn.dataset.deleteId);
      });
    });
  }
}

function renderRemindersView(): void {
  const r = state.reminders;
  const status = getLiveReminderStatus();

  setSwitchVisual('master-toggle', r.enabled, 'bg-sky-600', 'translate-x-6', 'translate-x-0');
  const wrapper = document.getElementById('reminder-controls-wrapper')!;
  wrapper.classList.toggle('opacity-45', !r.enabled);
  wrapper.classList.toggle('pointer-events-none', !r.enabled);

  const numInput = document.getElementById('interval-number-input') as HTMLInputElement;
  if (document.activeElement !== numInput) numInput.value = String(r.intervalMin);
  (document.getElementById('interval-slider') as HTMLInputElement).value = String(r.intervalMin);
  document.getElementById('interval-custom-badge')!.classList.toggle('hidden', PRESET_INTERVALS.includes(r.intervalMin));

  document.querySelectorAll<HTMLButtonElement>('.interval-chip').forEach((chip) => {
    const active = Number(chip.dataset.interval) === r.intervalMin;
    chip.setAttribute('aria-pressed', String(active));
    chip.className = active
      ? 'interval-chip spring-press py-2 rounded-xl font-mono text-xs font-bold bg-sky-600 text-white shadow-pill transition'
      : 'interval-chip spring-press py-2 rounded-xl font-mono text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-sky-50 hover:text-sky-700 transition';
  });

  document.getElementById('snooze-duration-label')!.textContent = `${r.snoozeMinutes}m`;
  document.querySelectorAll<HTMLButtonElement>('.snooze-chip').forEach((chip) => {
    const active = Number(chip.dataset.snoozeMin) === r.snoozeMinutes;
    chip.setAttribute('aria-pressed', String(active));
    chip.className = active
      ? 'snooze-chip spring-press py-2 rounded-xl font-mono text-xs font-bold bg-sky-600 text-white shadow-pill transition'
      : 'snooze-chip spring-press py-2 rounded-xl font-mono text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-sky-50 hover:text-sky-700 transition';
  });

  document.getElementById('duration-display-label')!.textContent = `${r.reminderDurationSeconds}s`;
  document.querySelectorAll<HTMLButtonElement>('.duration-chip').forEach((chip) => {
    const active = Number(chip.dataset.durationSec) === r.reminderDurationSeconds;
    chip.setAttribute('aria-pressed', String(active));
    chip.className = active
      ? 'duration-chip spring-press py-2 rounded-xl font-mono text-xs font-bold bg-sky-600 text-white shadow-pill transition'
      : 'duration-chip spring-press py-2 rounded-xl font-mono text-xs font-semibold bg-slate-100 text-slate-600 hover:bg-sky-50 hover:text-sky-700 transition';
  });

  setSwitchVisual('toggle-sleep-hours', r.sleepEnabled, 'bg-indigo-500', 'translate-x-5', 'translate-x-0');
  const sleepPickers = document.getElementById('sleep-pickers-wrapper')!;
  sleepPickers.classList.toggle('opacity-45', !r.sleepEnabled);
  sleepPickers.classList.toggle('pointer-events-none', !r.sleepEnabled);

  const remBedtimeEl = document.getElementById('rem-bedtime-display');
  const remWakeupEl = document.getElementById('rem-wakeup-display');
  if (remBedtimeEl) remBedtimeEl.textContent = format12Hour(r.sleepStart);
  if (remWakeupEl) remWakeupEl.textContent = format12Hour(r.sleepEnd);

  const presetKey = getSleepPresetKey();
  document.querySelectorAll<HTMLButtonElement>('.rem-sleep-preset').forEach((btn) => {
    const active = btn.dataset.sleepPreset === presetKey;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'rem-sleep-preset spring-press py-1.5 px-2 rounded-xl text-[11px] font-bold border border-indigo-600 bg-indigo-600 text-white shadow-sm transition text-center'
      : 'rem-sleep-preset spring-press py-1.5 px-2 rounded-xl text-[11px] font-bold border border-slate-200 bg-slate-50 text-slate-600 hover:border-indigo-300 transition text-center';
  });

  const sleepDur = getSleepDurationMinutes(getReminderSettingsForSchedule());
  document.getElementById('sleep-summary-text')!.textContent =
    r.sleepEnabled && sleepDur > 0
      ? `${Math.floor(sleepDur / 60)}h ${String(sleepDur % 60).padStart(2, '0')}m quiet · No reminders`
      : 'Sleep silence off · 24h active';

  renderMidnightSleepSegments(
    document.getElementById('timeline-sleep-segments'),
    r.sleepStart,
    r.sleepEnd,
    r.sleepEnabled,
  );
  const remHandleStart = document.getElementById('rem-handle-start') as HTMLElement | null;
  const remHandleEnd = document.getElementById('rem-handle-end') as HTMLElement | null;
  if (remHandleStart) remHandleStart.style.left = `${minToBarPct(toMinutes(r.sleepStart))}%`;
  if (remHandleEnd) remHandleEnd.style.left = `${minToBarPct(toMinutes(r.sleepEnd))}%`;

  const dayNames = ['Monday', 'Tuesday', 'Wednesday', 'Thursday', 'Friday', 'Saturday', 'Sunday'];
  const dayLabels = ['M', 'T', 'W', 'T', 'F', 'S', 'S'];
  const daysContainer = document.getElementById('days-selector')!;
  daysContainer.innerHTML = dayLabels
    .map((letter, idx) => {
      const active = r.activeDays[idx];
      return `
        <button data-day-idx="${idx}" type="button" aria-label="${dayNames[idx]}" aria-pressed="${String(active)}" class="day-toggle-btn spring-press w-9 h-9 rounded-full text-xs font-bold transition ${
          active
            ? 'bg-sky-600 text-white shadow-pill'
            : 'bg-slate-100 text-slate-400 hover:bg-slate-200/70'
        }">${letter}</button>
      `;
    })
    .join('');

  daysContainer.querySelectorAll<HTMLButtonElement>('.day-toggle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const idx = Number(btn.dataset.dayIdx);
      const nextDays = [...state.reminders.activeDays];
      nextDays[idx] = !nextDays[idx];
      state.reminders.activeDays = nextDays;
      pushSettingsPatch({ activeDays: nextDays });
      renderRemindersView();
      updateLiveTickers();
    });
  });

  const activeDaysCount = r.activeDays.filter(Boolean).length;
  document.getElementById('active-days-summary')!.textContent =
    activeDaysCount === 7
      ? 'Every day'
      : activeDaysCount === 0
        ? 'None selected'
        : `${activeDaysCount} days / week`;

  document.querySelectorAll<HTMLButtonElement>('.tone-btn').forEach((btn) => {
    const active = btn.dataset.tone === r.tone;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'tone-btn spring-press py-2 px-3 rounded-xl text-xs font-bold border border-sky-600 bg-sky-600 text-white shadow-pill transition'
      : 'tone-btn spring-press py-2 px-3 rounded-xl text-xs font-semibold border border-slate-200 bg-slate-50 text-slate-600 hover:bg-sky-50 hover:text-sky-700 transition';
  });
  document.getElementById('tone-preview-text')!.textContent = getToneMessage(r.tone);

  setSwitchVisual(
    'toggle-sound-chime',
    r.soundEnabled,
    'bg-sky-600',
    'translate-x-5',
    'translate-x-0',
  );
  setSwitchVisual(
    'toggle-fullscreen-pause',
    r.pauseOnFullscreen,
    'bg-sky-600',
    'translate-x-5',
    'translate-x-0',
  );
  setSwitchVisual(
    'toggle-open-login',
    r.openAtLogin,
    'bg-sky-600',
    'translate-x-5',
    'translate-x-0',
  );

  const allSlots = computeScheduleSlots(getReminderSettingsForSchedule());
  const activeCount = allSlots.filter((s) => !s.muted).length;
  document.getElementById('schedule-total-badge')!.textContent = `${activeCount} active`;
  const plainSummaryEl = document.getElementById('sleep-plain-summary');
  if (plainSummaryEl) {
    plainSummaryEl.textContent =
      r.sleepEnabled && sleepDur > 0
        ? `Silent from ${format12Hour(r.sleepStart)} to ${format12Hour(r.sleepEnd)} · ${Math.floor(sleepDur / 60)}h ${String(sleepDur % 60).padStart(2, '0')}m sleep · ~${activeCount} nudges/day`
        : `24-hour active reminders · ~${activeCount} nudges/day`;
  }

  const nowMin = toMinutes(getCurrentHHMM());
  const ordered = [
    ...allSlots.filter((s) => s.min > nowMin),
    ...allSlots.filter((s) => s.min <= nowMin),
  ];
  const visible = showAllSlots ? ordered : ordered.slice(0, 14);
  const grid = document.getElementById('schedule-slots-grid')!;

  if (visible.length === 0) {
    grid.innerHTML = `<p class="text-xs text-slate-400 py-2">No active slots outside Sleep Hours.</p>`;
  } else {
    grid.innerHTML = visible
      .map((slot) => {
        const isNext = status.nextSlotTime === slot.time && !slot.muted && status.mode === 'active';
        let cls = 'bg-slate-50 text-slate-700 border-slate-200 hover:border-sky-300';
        if (slot.muted) cls = 'bg-slate-50/50 text-slate-400 border-slate-200/60 line-through';
        else if (isNext) cls = 'bg-sky-50 text-sky-800 border-sky-400 ring-2 ring-sky-500/15';
        else if (slot.isCustom) cls = 'bg-cyan-50 text-cyan-800 border-cyan-300';

        return `
          <button data-slot-time="${slot.time}" type="button" aria-pressed="${String(slot.muted)}" class="slot-chip spring-press inline-flex items-center gap-1.5 px-2.5 py-1.5 rounded-xl font-mono text-[11px] font-semibold border transition ${cls}">
            ${isNext ? `<span class="w-1.5 h-1.5 rounded-full bg-sky-500 animate-pulse"></span>` : ''}
            <span>${format12Hour(slot.time)}</span>
            ${slot.isCustom ? `<span data-remove-custom="${slot.time}" class="remove-custom-x ml-0.5 text-sky-600 hover:text-rose-600 font-bold">×</span>` : ''}
          </button>
        `;
      })
      .join('');

    grid.querySelectorAll<HTMLButtonElement>('.slot-chip').forEach((chip) => {
      chip.addEventListener('click', (e) => {
        const target = e.target as HTMLElement;
        if (target.classList.contains('remove-custom-x')) {
          e.stopPropagation();
          const t = target.dataset.removeCustom;
          if (t) {
            const nextCustom = state.reminders.customTimes.filter((x) => x !== t);
            state.reminders.customTimes = nextCustom;
            pushSettingsPatch({ customTimes: nextCustom });
            renderRemindersView();
            updateLiveTickers();
          }
          return;
        }
        const t = chip.dataset.slotTime;
        if (!t) return;
        const nextMuted = [...state.reminders.mutedSlots];
        const idx = nextMuted.indexOf(t);
        if (idx >= 0) nextMuted.splice(idx, 1);
        else nextMuted.push(t);
        state.reminders.mutedSlots = nextMuted;
        pushSettingsPatch({ mutedSlots: nextMuted });
        renderRemindersView();
        updateLiveTickers();
      });
    });
  }

  const expandBtn = document.getElementById('toggle-expand-slots-btn')!;
  if (allSlots.length > 14) {
    expandBtn.classList.remove('hidden');
    expandBtn.textContent = showAllSlots ? 'Collapse schedule' : `Show all ${allSlots.length} daily slots`;
  } else {
    expandBtn.classList.add('hidden');
  }
}

function renderInsightsView(animateBars = false): void {
  const nameInput = document.getElementById('profile-name-input') as HTMLInputElement | null;
  if (nameInput && document.activeElement !== nameInput) {
    nameInput.value = state.userName || '';
  }

  const todayMl = getTodayTotalMl();
  const allDays = [
    ...state.weeklyHistory.map((d) => ({ ...d, isToday: false })),
    { day: 'Today', ml: todayMl, isToday: true },
  ];
  const goal = Math.max(1, state.dailyGoalMl);

  const avgMl = Math.round(allDays.reduce((s, d) => s + d.ml, 0) / allDays.length);
  const rate = Math.round((allDays.filter((d) => d.ml >= goal).length / allDays.length) * 100);

  let streak = 0;
  for (let i = allDays.length - 1; i >= 0; i--) {
    if (allDays[i].ml >= goal * 0.85) streak++;
    else if (!allDays[i].isToday) break;
  }

  document.getElementById('stat-streak')!.textContent = `${streak} ${streak === 1 ? 'Day' : 'Days'}`;
  document.getElementById('stat-avg')!.textContent = formatVol(avgMl);
  document.getElementById('stat-rate')!.textContent = `${rate}%`;
  document.getElementById('chart-goal-badge')!.textContent = `Goal: ${formatVol(goal)}`;

  const maxVal = Math.max(goal * 1.2, ...allDays.map((d) => d.ml), 1200);
  const goalPct = Math.min(92, (goal / maxVal) * 100);
  (document.getElementById('chart-goal-line') as HTMLElement).style.bottom = `calc(${goalPct}% + 28px)`;

  const barsContainer = document.getElementById('weekly-chart-bars')!;
  barsContainer.innerHTML = allDays
    .map((d, idx) => {
      const targetH = Math.max(6, Math.min(100, (d.ml / maxVal) * 100));
      const met = d.ml >= goal;
      const barColor = d.isToday
        ? 'bg-gradient-to-t from-sky-600 to-cyan-400 shadow-pill'
        : met
          ? 'bg-sky-500/80'
          : 'bg-slate-200';
      return `
        <button data-bar-idx="${idx}" type="button" class="chart-bar-btn flex-1 h-full flex flex-col items-center justify-end gap-2 group focus:outline-none">
          <div class="w-full max-w-[36px] flex-1 flex items-end">
            <div class="chart-bar-fill w-full rounded-t-xl ${barColor} group-hover:brightness-105 transition-colors" data-target-h="${targetH}%" style="height: ${animateBars ? '0%' : `${targetH}%`}; transition: height 0.55s cubic-bezier(0.22, 1, 0.36, 1);"></div>
          </div>
          <span class="font-mono text-[11px] font-semibold ${d.isToday ? 'text-sky-700' : 'text-slate-400'}">${escapeHtml(d.day)}</span>
        </button>
      `;
    })
    .join('');

  if (animateBars) {
    requestAnimationFrame(() => {
      barsContainer.querySelectorAll<HTMLElement>('.chart-bar-fill').forEach((bar) => {
        bar.style.height = bar.dataset.targetH ?? '6%';
      });
    });
  }

  barsContainer.querySelectorAll<HTMLButtonElement>('.chart-bar-btn').forEach((btn) => {
    const showInfo = () => {
      const d = allDays[Number(btn.dataset.barIdx)];
      document.getElementById('chart-selected-info')!.textContent = `${d.day}: ${formatVol(d.ml)} (${Math.round((d.ml / goal) * 100)}%)`;
    };
    btn.addEventListener('click', showInfo);
    btn.addEventListener('mouseenter', showInfo);
  });

  document.querySelectorAll<HTMLButtonElement>('.unit-btn').forEach((btn) => {
    const active = btn.dataset.unit === state.unit;
    btn.setAttribute('aria-pressed', String(active));
    btn.className = active
      ? 'unit-btn px-3.5 py-1.5 rounded-lg font-mono text-xs font-bold bg-white text-sky-700 shadow-sm transition'
      : 'unit-btn px-3.5 py-1.5 rounded-lg font-mono text-xs font-semibold text-slate-500 hover:text-slate-800 transition';
  });

  const slider = document.getElementById('goal-slider') as HTMLInputElement;
  slider.min = String(MIN_DAILY_GOAL_ML);
  slider.max = String(MAX_DAILY_GOAL_ML);
  slider.value = String(Math.min(MAX_DAILY_GOAL_ML, Math.max(MIN_DAILY_GOAL_ML, state.dailyGoalMl)));
  document.getElementById('goal-display-badge')!.textContent = formatVol(state.dailyGoalMl);
  document.getElementById('goal-min-label')!.textContent = formatVol(MIN_DAILY_GOAL_ML);
  document.getElementById('goal-mid-label')!.textContent = formatVol(
    Math.round((MIN_DAILY_GOAL_ML + MAX_DAILY_GOAL_ML) / 2),
  );
  document.getElementById('goal-max-label')!.textContent = formatVol(MAX_DAILY_GOAL_ML);
}

function renderUpdateBadge(): void {
  const badge = document.getElementById('header-update-badge');
  const label = document.getElementById('header-update-label');
  if (!badge || !label) return;
  const update = state.availableUpdate;
  if (update) {
    label.textContent = `Update v${update.version}`;
    badge.title = `Hydro-Buddy v${update.version} is available on GitHub Releases`;
    badge.classList.remove('hidden');
    badge.classList.add('inline-flex');
  } else {
    badge.classList.add('hidden');
    badge.classList.remove('inline-flex');
  }
}

function renderAll(animateCounters = false): void {
  applyDocumentTheme();
  renderNavigation(false);
  renderUpdateBadge();
  renderTodayView(animateCounters);
  renderRemindersView();
  renderInsightsView(false);
  updateLiveTickers();
}

function getSelectedCustomTimeHHMM(): string {
  const hrEl = document.getElementById('custom-time-hr') as HTMLSelectElement | null;
  const minEl = document.getElementById('custom-time-min') as HTMLSelectElement | null;
  const ampmEl = document.getElementById('custom-time-ampm') as HTMLSelectElement | null;
  const h12 = Number(hrEl?.value ?? 2);
  const min = minEl?.value ?? '15';
  const ampm = ampmEl?.value ?? 'PM';
  let h24 = h12 % 12;
  if (ampm === 'PM') h24 += 12;
  return `${String(h24).padStart(2, '0')}:${min}`;
}

function bindEvents(): void {
  // --- Onboarding Events ---
  document.getElementById('ob-skip-btn')?.addEventListener('click', () => {
    finishOnboarding();
  });
  document.getElementById('ob-back-btn')?.addEventListener('click', () => {
    if (obCurrentStep > 1) renderOnboardingStep(obCurrentStep - 1, -1);
  });
  document.getElementById('ob-next-btn')?.addEventListener('click', () => {
    if (obCurrentStep < 4) renderOnboardingStep(obCurrentStep + 1, 1);
  });

  const obNameInput = document.getElementById('ob-name-input') as HTMLInputElement | null;
  obNameInput?.addEventListener('input', () => {
    state.userName = obNameInput.value.trim().slice(0, 24);
    scheduleDebouncedSettingsPatch({ userName: state.userName }, 220);
    const headline = document.getElementById('ob-greeting-headline');
    if (headline) headline.textContent = getTimeAwareGreeting(state.userName);
    renderTodayView(false);
  });

  document.querySelectorAll<HTMLButtonElement>('.ob-unit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const unit = btn.dataset.obUnit as VolumeUnit | undefined;
      if (!unit) return;
      state.unit = unit;
      pushSettingsPatch({ unit });
      renderOnboardingGoalUI(false);
      renderTodayView(false);
      renderInsightsView(false);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.ob-goal-card').forEach((card) => {
    card.addEventListener('click', () => {
      const goalMl = Number(card.dataset.obGoal);
      if (!goalMl) return;
      state.dailyGoalMl = goalMl;
      pushSettingsPatch({ dailyGoalMl: goalMl });
      renderOnboardingGoalUI(true);
      renderTodayView(false);
      renderInsightsView(false);
    });
  });

  const weightToggleBtn = document.getElementById('ob-weight-toggle');
  weightToggleBtn?.addEventListener('click', () => {
    const panel = document.getElementById('ob-weight-panel');
    const chev = document.getElementById('ob-weight-chevron');
    if (!panel || !chev) return;
    const willOpen = panel.classList.contains('hidden');
    panel.classList.toggle('hidden');
    chev.classList.toggle('rotate-180');
    weightToggleBtn.setAttribute('aria-expanded', String(willOpen));
  });
  document.getElementById('ob-weight-input')?.addEventListener('input', updateWeightCalculator);
  document.getElementById('ob-activity-select')?.addEventListener('change', updateWeightCalculator);
  document.getElementById('ob-weight-unit-btn')?.addEventListener('click', (e) => {
    obWeightUnit = obWeightUnit === 'kg' ? 'lb' : 'kg';
    (e.currentTarget as HTMLButtonElement).textContent = obWeightUnit;
    const weightInput = document.getElementById('ob-weight-input') as HTMLInputElement | null;
    if (weightInput) weightInput.value = obWeightUnit === 'lb' ? '154' : '70';
    updateWeightCalculator();
  });
  document.getElementById('ob-apply-weight-btn')?.addEventListener('click', (e) => {
    const rec = Number((e.currentTarget as HTMLButtonElement).dataset.recMl) || 2500;
    state.dailyGoalMl = rec;
    pushSettingsPatch({ dailyGoalMl: rec });
    renderOnboardingGoalUI(true);
    renderTodayView(false);
    renderInsightsView(false);
    showToast(`Goal set to ${formatVol(state.dailyGoalMl)}`, '🎯');
  });

  // --- Shared Sleep Presets, Nudge Steppers & Modal Triggers ---
  document.querySelectorAll<HTMLButtonElement>('[data-open-sleep-modal]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const target = btn.dataset.openSleepModal === 'end' ? 'end' : 'start';
      openSleepEditorModal(target);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('[data-nudge-sleep]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const which = btn.dataset.nudgeSleep === 'end' ? 'end' : 'start';
      const delta = Number(btn.dataset.delta);
      if (Number.isFinite(delta)) nudgeSleepTime(which, delta);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.ob-sleep-preset, .rem-sleep-preset').forEach((btn) => {
    btn.addEventListener('click', () => {
      if (btn.dataset.sleepPreset === 'custom') {
        openSleepEditorModal('start');
      } else if (btn.dataset.start && btn.dataset.end) {
        applySleepPreset(btn.dataset.start, btn.dataset.end);
        showToast(`Sleep set to ${btn.textContent?.trim() || 'custom'}`, '🌙');
      }
    });
  });

  attachSleepBarDrag('ob-sleep-bar', 'ob-handle-start', 'ob-handle-end', 'ob-tip-start', 'ob-tip-end');
  attachSleepBarDrag('rem-sleep-bar', 'rem-handle-start', 'rem-handle-end', 'rem-tip-start', 'rem-tip-end');

  // --- Sleep Schedule Editor Modal Events ---
  document.getElementById('sleep-modal-close')?.addEventListener('click', closeSleepEditorModal);
  document.getElementById('sleep-modal-cancel')?.addEventListener('click', closeSleepEditorModal);
  document.getElementById('sleep-editor-modal')?.addEventListener('click', (e) => {
    if ((e.target as HTMLElement)?.id === 'sleep-editor-modal') closeSleepEditorModal();
  });
  document.getElementById('modal-tab-start')?.addEventListener('click', () => {
    sleepModalState.focus = 'start';
    renderSleepEditorModal();
  });
  document.getElementById('modal-tab-end')?.addEventListener('click', () => {
    sleepModalState.focus = 'end';
    renderSleepEditorModal();
  });
  document.getElementById('modal-hr-up')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12 === 12 ? 1 : p.h12 + 1, p.m, p.isPM);
  });
  document.getElementById('modal-hr-down')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12 === 1 ? 12 : p.h12 - 1, p.m, p.isPM);
  });
  document.getElementById('modal-min-up')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12, (p.m + 1) % 60, p.isPM);
  });
  document.getElementById('modal-min-down')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12, (p.m + 59) % 60, p.isPM);
  });
  document.getElementById('modal-am-btn')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12, p.m, false);
  });
  document.getElementById('modal-pm-btn')?.addEventListener('click', () => {
    const p = getModalFocusedParts();
    setModalFocusedParts(p.h12, p.m, true);
  });
  document.querySelectorAll<HTMLButtonElement>('.modal-qmin-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const p = getModalFocusedParts();
      setModalFocusedParts(p.h12, Number(btn.dataset.modalQmin), p.isPM);
    });
  });
  document.querySelectorAll<HTMLButtonElement>('.modal-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const parts = (btn.dataset.modalPreset || '').split('|');
      if (parts.length !== 2) return;
      sleepModalState.start = parts[0];
      sleepModalState.end = parts[1];
      renderSleepEditorModal();
    });
  });
  document.getElementById('sleep-modal-save')?.addEventListener('click', () => {
    state.reminders.sleepEnabled = true;
    state.reminders.sleepStart = sleepModalState.start;
    state.reminders.sleepEnd = sleepModalState.end;
    delete pendingDebouncedPatch.sleepEnabled;
    delete pendingDebouncedPatch.sleepStart;
    delete pendingDebouncedPatch.sleepEnd;
    pushSettingsPatch({
      sleepEnabled: true,
      sleepStart: sleepModalState.start,
      sleepEnd: sleepModalState.end,
    });
    closeSleepEditorModal();
    renderOnboardingRhythmUI();
    renderRemindersView();
    renderTodayView(false);
    updateLiveTickers();
    const overlay = document.getElementById('onboarding-overlay');
    if (overlay && !overlay.classList.contains('hidden')) {
      flashOnboardingSleepyDroplet();
    }
    showToast(
      `Sleep hours saved (${format12Hour(state.reminders.sleepStart)} – ${format12Hour(state.reminders.sleepEnd)})`,
      '🌙',
    );
  });

  // Onboarding Interval Controls
  document.getElementById('ob-int-dec')?.addEventListener('click', () => {
    setIntervalMinutes(state.reminders.intervalMin - 1, true);
  });
  document.getElementById('ob-int-inc')?.addEventListener('click', () => {
    setIntervalMinutes(state.reminders.intervalMin + 1, true);
  });
  const obIntInput = document.getElementById('ob-int-input') as HTMLInputElement | null;
  obIntInput?.addEventListener('input', () => {
    const v = parseInt(obIntInput.value, 10);
    if (!Number.isNaN(v) && v >= 1 && v <= 240) {
      setIntervalMinutes(v, true);
    }
  });
  obIntInput?.addEventListener('blur', () => {
    const v = parseInt(obIntInput.value, 10);
    setIntervalMinutes(Number.isNaN(v) ? state.reminders.intervalMin : v, false);
  });
  document.querySelectorAll<HTMLButtonElement>('.ob-int-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      setIntervalMinutes(Number(chip.dataset.obInt), false);
    });
  });

  document.getElementById('ob-enable-notif-btn')?.addEventListener('click', () => {
    if (!state.reminders.enabled) {
      state.reminders.enabled = true;
      pushSettingsPatch({ remindersEnabled: true });
    }
    const permStatus = document.getElementById('ob-perm-status');
    if (permStatus) {
      permStatus.textContent = 'Silent desktop nudges active ✓';
      permStatus.className = 'text-[11px] font-semibold text-emerald-600';
    }
    triggerSilentNotification();
  });

  document.getElementById('ob-first-glass-btn')?.addEventListener('click', () => {
    finishOnboarding({ logFirstGlass: true });
  });
  document.getElementById('ob-straight-dashboard-btn')?.addEventListener('click', () => {
    finishOnboarding({ logFirstGlass: false });
  });

  document.getElementById('mini-edit-sleep-btn')?.addEventListener('click', () => {
    openSleepEditorModal('start');
  });

  document.querySelectorAll<HTMLButtonElement>('[data-nav]').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nav = btn.dataset.nav as TabView | undefined;
      if (!nav || state.activeView === nav) return;
      state.activeView = nav;
      persistActiveTab();
      renderNavigation(true);
      window.scrollTo({ top: 0, behavior: 'smooth' });
    });
  });

  document.getElementById('header-next-pill')!.addEventListener('click', () => {
    state.activeView = 'reminders';
    persistActiveTab();
    renderNavigation(true);
  });

  document.getElementById('header-update-badge')?.addEventListener('click', () => {
    const currentApi = getApi();
    if (currentApi) {
      void currentApi.openUpdateRelease();
    }
  });

  document.querySelectorAll<HTMLButtonElement>('.theme-cycle-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const nextIdx = (THEME_CYCLE.indexOf(state.theme) + 1) % THEME_CYCLE.length;
      setTheme(THEME_CYCLE[nextIdx], true);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.quick-add-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const ripple = document.createElement('span');
      ripple.className = 'ripple-ring absolute inset-0 rounded-2xl bg-sky-400/20 pointer-events-none';
      btn.appendChild(ripple);
      window.setTimeout(() => ripple.remove(), 550);
      logWater(Number(btn.dataset.addMl), btn.dataset.label || 'Water');
    });
  });

  const customCard = document.getElementById('custom-intake-card')!;
  const customInput = document.getElementById('custom-ml-input') as HTMLInputElement;
  const submitCustom = () => {
    const val = parseFloat(customInput.value);
    if (!Number.isFinite(val) || val <= 0) {
      showToast('Enter a valid amount', '⚠️');
      return;
    }
    const rawMl = state.unit === 'oz' ? val * ML_PER_OZ : val;
    if (rawMl > MAX_INTAKE_ML) {
      const maxDisplay = state.unit === 'oz' ? `${Math.floor((MAX_INTAKE_ML / ML_PER_OZ) * 10) / 10} oz` : `${MAX_INTAKE_ML} ml`;
      showToast(`Max single entry is ${maxDisplay}`, '⚠️');
      return;
    }
    logWater(rawMl, 'Custom');
    customInput.value = '';
    customCard.classList.add('hidden');
    document.getElementById('open-custom-btn')?.setAttribute('aria-expanded', 'false');
  };

  document.getElementById('open-custom-btn')!.addEventListener('click', () => {
    const willOpen = customCard.classList.contains('hidden');
    customCard.classList.toggle('hidden');
    document.getElementById('open-custom-btn')?.setAttribute('aria-expanded', String(willOpen));
    if (willOpen) customInput.focus();
  });
  document.getElementById('close-custom-btn')!.addEventListener('click', () => {
    customCard.classList.add('hidden');
    document.getElementById('open-custom-btn')?.setAttribute('aria-expanded', 'false');
  });
  document.getElementById('submit-custom-btn')!.addEventListener('click', submitCustom);
  customInput.addEventListener('keydown', (e) => {
    if (e.key === 'Enter') submitCustom();
  });

  document.getElementById('master-toggle')!.addEventListener('click', () => {
    const nextEnabled = !state.reminders.enabled;
    state.reminders.enabled = nextEnabled;
    pushSettingsPatch({ remindersEnabled: nextEnabled });
    renderRemindersView();
    updateLiveTickers();
    showToast(nextEnabled ? 'Visual reminders enabled' : 'Reminders paused', nextEnabled ? '✨' : '⏸️');
  });

  document.getElementById('snooze-toggle-btn')!.addEventListener('click', () => {
    const currentApi = getApi();
    if (!currentApi || !state.reminders.enabled) return;
    const isSnoozed = Boolean(state.reminders.snoozedUntil && state.reminders.snoozedUntil > Date.now());
    if (isSnoozed) {
      pushSettingsPatch({ focusMode: false, focusUntil: null });
      showToast('Reminders resumed', '🔔');
    } else {
      const mins = state.reminders.snoozeMinutes;
      void currentApi.snoozeMinutes(mins);
      showToast(`Snoozed for ${mins} minutes`, '💤');
    }
  });

  const attachStepper = (btnId: string, delta: number) => {
    const btn = document.getElementById(btnId)!;
    let holdTimer: number | null = null;
    let repeatTimer: number | null = null;
    const stop = () => {
      if (holdTimer !== null) window.clearTimeout(holdTimer);
      if (repeatTimer !== null) window.clearInterval(repeatTimer);
      holdTimer = null;
      repeatTimer = null;
      flushDebouncedSettingsPatch();
    };
    btn.addEventListener('pointerdown', () => {
      setIntervalMinutes(state.reminders.intervalMin + delta, true);
      holdTimer = window.setTimeout(() => {
        repeatTimer = window.setInterval(() => setIntervalMinutes(state.reminders.intervalMin + delta, true), 85);
      }, 380);
    });
    btn.addEventListener('pointerup', stop);
    btn.addEventListener('pointerleave', stop);
    btn.addEventListener('pointercancel', stop);
  };
  attachStepper('interval-dec-btn', -1);
  attachStepper('interval-inc-btn', 1);

  const intervalNumInput = document.getElementById('interval-number-input') as HTMLInputElement;
  intervalNumInput.addEventListener('input', () => {
    const v = parseInt(intervalNumInput.value, 10);
    if (!Number.isNaN(v) && v >= 1 && v <= 240) setIntervalMinutes(v, true);
  });
  intervalNumInput.addEventListener('blur', () => {
    const v = parseInt(intervalNumInput.value, 10);
    setIntervalMinutes(Number.isNaN(v) ? state.reminders.intervalMin : v, false);
  });

  const intervalSlider = document.getElementById('interval-slider') as HTMLInputElement;
  intervalSlider.addEventListener('input', () => setIntervalMinutes(Number(intervalSlider.value), true));
  intervalSlider.addEventListener('change', () => setIntervalMinutes(Number(intervalSlider.value), false));

  document.querySelectorAll<HTMLButtonElement>('.interval-chip').forEach((chip) => {
    chip.addEventListener('click', () => setIntervalMinutes(Number(chip.dataset.interval)));
  });

  document.getElementById('toggle-sleep-hours')!.addEventListener('click', () => {
    const nextSleep = !state.reminders.sleepEnabled;
    state.reminders.sleepEnabled = nextSleep;
    pushSettingsPatch({ sleepEnabled: nextSleep });
    renderRemindersView();
    renderTodayView(false);
    updateLiveTickers();
  });

  const customTimeBox = document.getElementById('add-custom-time-box')!;
  const sleepWarn = document.getElementById('custom-time-sleep-warning')!;
  const checkSleepWarn = () => {
    const hhmm = getSelectedCustomTimeHHMM();
    sleepWarn.classList.toggle(
      'hidden',
      !isMinuteInSleep(toMinutes(hhmm), getReminderSettingsForSchedule()),
    );
  };
  const saveCustomTime = () => {
    const val = getSelectedCustomTimeHHMM();
    if (!val) return;
    if (isMinuteInSleep(toMinutes(val), getReminderSettingsForSchedule())) {
      showToast('Blocked: inside Sleep Hours', '🌙');
      return;
    }
    if (!state.reminders.customTimes.includes(val)) {
      const nextCustom = [...state.reminders.customTimes, val];
      state.reminders.customTimes = nextCustom;
      pushSettingsPatch({ customTimes: nextCustom });
      renderRemindersView();
      updateLiveTickers();
      showToast(`Added ${format12Hour(val)} reminder`, '⏰');
    }
    customTimeBox.classList.add('hidden');
    document.getElementById('toggle-add-time-btn')?.setAttribute('aria-expanded', 'false');
  };

  document.getElementById('toggle-add-time-btn')!.addEventListener('click', () => {
    const willOpen = customTimeBox.classList.contains('hidden');
    customTimeBox.classList.toggle('hidden');
    document.getElementById('toggle-add-time-btn')?.setAttribute('aria-expanded', String(willOpen));
    checkSleepWarn();
  });
  (['custom-time-hr', 'custom-time-min', 'custom-time-ampm'] as const).forEach((id) => {
    document.getElementById(id)?.addEventListener('change', checkSleepWarn);
  });
  document.getElementById('save-custom-time-btn')!.addEventListener('click', saveCustomTime);

  document.getElementById('toggle-expand-slots-btn')!.addEventListener('click', () => {
    showAllSlots = !showAllSlots;
    renderRemindersView();
  });

  document.querySelectorAll<HTMLButtonElement>('.tone-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const tone = btn.dataset.tone as MessageTone | undefined;
      if (tone) {
        state.reminders.tone = tone;
        pushSettingsPatch({ tone });
        renderRemindersView();
      }
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.snooze-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const mins = Number(chip.dataset.snoozeMin);
      if (!Number.isFinite(mins) || mins < 1) return;
      state.reminders.snoozeMinutes = mins;
      pushSettingsPatch({ snoozeMinutes: mins });
      renderRemindersView();
      updateLiveTickers();
      showToast(`Default snooze set to ${mins}m`, '💤');
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.duration-chip').forEach((chip) => {
    chip.addEventListener('click', () => {
      const secs = Number(chip.dataset.durationSec);
      if (!Number.isFinite(secs) || secs < 10) return;
      state.reminders.reminderDurationSeconds = secs;
      pushSettingsPatch({ reminderDurationSeconds: secs });
      renderRemindersView();
      showToast(`Glass stays on screen for ${secs}s`, '⏱️');
    });
  });

  document.getElementById('toggle-sound-chime')!.addEventListener('click', () => {
    const nextVal = !state.reminders.soundEnabled;
    state.reminders.soundEnabled = nextVal;
    pushSettingsPatch({ soundEnabled: nextVal });
    renderRemindersView();
    updateLiveTickers();
    showToast(nextVal ? 'Soft reminder chime enabled' : 'Silent visual mode enabled', nextVal ? '🔔' : '🔕');
  });

  document.getElementById('toggle-fullscreen-pause')!.addEventListener('click', () => {
    const nextVal = !state.reminders.pauseOnFullscreen;
    state.reminders.pauseOnFullscreen = nextVal;
    pushSettingsPatch({ pauseOnFullscreen: nextVal });
    renderRemindersView();
    showToast(nextVal ? 'Fullscreen pause enabled' : 'Fullscreen pause disabled', '🖥️');
  });

  document.getElementById('toggle-open-login')!.addEventListener('click', () => {
    const nextVal = !state.reminders.openAtLogin;
    state.reminders.openAtLogin = nextVal;
    pushSettingsPatch({ openAtLogin: nextVal });
    renderRemindersView();
    showToast(nextVal ? 'Starts on Windows sign-in' : 'Startup launch disabled', '⚡');
  });

  document.getElementById('test-reminder-btn')!.addEventListener('click', () => {
    triggerSilentNotification();
    const currentApi = getApi();
    if (currentApi) {
      void currentApi.triggerNow();
    }
  });

  document.getElementById('notif-btn-drink')!.addEventListener('click', () => {
    hideNotificationBanner();
    logWater(250, 'Reminder');
  });
  document.getElementById('notif-btn-snooze')!.addEventListener('click', () => {
    hideNotificationBanner();
    const currentApi = getApi();
    const mins = state.reminders.snoozeMinutes;
    if (currentApi) {
      void currentApi.snoozeMinutes(mins);
    }
    showToast(`Snoozed for ${mins} minutes`, '💤');
  });
  document.getElementById('notif-btn-dismiss')!.addEventListener('click', () => {
    hideNotificationBanner();
    const currentApi = getApi();
    if (currentApi && state.overlayState === 'remind') {
      void currentApi.dismissGlass();
    }
  });

  const profileNameInput = document.getElementById('profile-name-input') as HTMLInputElement | null;
  profileNameInput?.addEventListener('input', () => {
    const trimmed = profileNameInput.value.trim().slice(0, 24);
    state.userName = trimmed;
    scheduleDebouncedSettingsPatch({ userName: trimmed }, 220);
    renderTodayView(false);
  });
  profileNameInput?.addEventListener('blur', () => {
    flushDebouncedSettingsPatch();
  });

  document.querySelectorAll<HTMLButtonElement>('.theme-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const theme = btn.dataset.theme as ThemeMode | undefined;
      if (theme) setTheme(theme);
    });
  });

  document.querySelectorAll<HTMLButtonElement>('.unit-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const unit = btn.dataset.unit as VolumeUnit | undefined;
      if (unit) {
        state.unit = unit;
        pushSettingsPatch({ unit });
        renderTodayView(false);
        renderRemindersView();
        renderInsightsView(false);
      }
    });
  });

  const goalSlider = document.getElementById('goal-slider') as HTMLInputElement;
  goalSlider.addEventListener('input', () => {
    const ml = Number(goalSlider.value);
    state.dailyGoalMl = ml;
    scheduleDebouncedSettingsPatch({ dailyGoalMl: ml });
    renderTodayView(false);
    renderInsightsView(false);
  });
  goalSlider.addEventListener('change', () => {
    const ml = Number(goalSlider.value);
    state.dailyGoalMl = ml;
    delete pendingDebouncedPatch.dailyGoalMl;
    flushDebouncedSettingsPatch();
    pushSettingsPatch({ dailyGoalMl: ml });
    renderTodayView(false);
    renderInsightsView(false);
  });

  document.querySelectorAll<HTMLButtonElement>('.goal-preset-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const preset = Number(btn.dataset.goalPreset);
      if (!preset) return;
      state.dailyGoalMl = preset;
      pushSettingsPatch({ dailyGoalMl: preset });
      renderTodayView(true);
      renderInsightsView(false);
      showToast(`Daily goal set to ${formatVol(preset)}`, '🎯');
    });
  });

  const exportBtn = document.getElementById('export-backup-btn') as HTMLButtonElement;
  const importBtn = document.getElementById('import-backup-btn') as HTMLButtonElement;
  exportBtn.addEventListener('click', async () => {
    const currentApi = getApi();
    if (!currentApi) {
      showToast('Desktop bridge unavailable', '⚠️');
      return;
    }
    exportBtn.disabled = true;
    try {
      const res = await currentApi.exportBackup();
      if (!res.cancelled) {
        showToast(res.message, res.ok ? '💾' : '⚠️');
      }
    } finally {
      exportBtn.disabled = false;
    }
  });

  importBtn.addEventListener('click', async () => {
    const currentApi = getApi();
    if (!currentApi) {
      showToast('Desktop bridge unavailable', '⚠️');
      return;
    }
    importBtn.disabled = true;
    try {
      const res = await currentApi.importBackup();
      if (!res.cancelled) {
        showToast(res.message, res.ok ? '✅' : '⚠️');
      }
    } finally {
      importBtn.disabled = false;
    }
  });

  const resetBtn = document.getElementById('reset-today-btn')!;
  const resetConfirmBox = document.getElementById('reset-confirm-actions')!;
  const hideResetConfirm = () => {
    resetConfirmBox.classList.add('hidden');
    resetBtn.classList.remove('hidden');
    resetBtn.setAttribute('aria-expanded', 'false');
    if (resetConfirmTimer !== null) {
      window.clearTimeout(resetConfirmTimer);
      resetConfirmTimer = null;
    }
  };

  resetBtn.addEventListener('click', () => {
    resetBtn.classList.add('hidden');
    resetConfirmBox.classList.remove('hidden');
    resetBtn.setAttribute('aria-expanded', 'true');
    document.getElementById('cancel-reset-btn')?.focus();
    if (resetConfirmTimer !== null) window.clearTimeout(resetConfirmTimer);
    resetConfirmTimer = window.setTimeout(hideResetConfirm, 6000);
  });

  document.getElementById('cancel-reset-btn')!.addEventListener('click', hideResetConfirm);
  document.getElementById('confirm-reset-btn')!.addEventListener('click', () => {
    hideResetConfirm();
    state.celebratedToday = false;
    const currentApi = getApi();
    if (currentApi) {
      void currentApi.resetToday();
    }
    showToast("Today's log cleared", '↩️');
  });

  document.getElementById('system-alert-retry-btn')!.addEventListener('click', () => {
    void connectAndSync();
  });
  document.getElementById('system-alert-dismiss-btn')!.addEventListener('click', () => {
    hideSystemAlert();
    const currentApi = getApi();
    if (currentApi) {
      void currentApi.dismissStorageWarning();
    }
  });
}

async function connectAndSync(): Promise<boolean> {
  const currentApi = getApi();
  if (!currentApi) {
    console.error('Hydro-Buddy preload bridge unavailable.');
    showSystemAlert(
      'Unable to connect to Hydro-Buddy background service. Click Retry Connection or restart the app.',
      { canRetry: true, canDismiss: false },
    );
    return false;
  }

  try {
    const initial = await currentApi.getDashboardState();
    lastDataRevision = initial.dataRevision;
    lastOverlayState = initial.state;
    applyPayload(initial);
    renderAll(false);
    if (!hasCheckedInitialOnboarding) {
      hasCheckedInitialOnboarding = true;
      if (!state.onboardingCompleted) {
        openOnboarding();
      } else {
        animateViewEntrance(state.activeView);
      }
    } else {
      animateViewEntrance(state.activeView);
    }

    unsubscribeDashboardUpdate?.();
    unsubscribeDashboardUpdate = currentApi.onDashboardUpdate((payload) => {
      const transitionedToRemind = lastOverlayState === 'idle' && payload.state === 'remind';
      lastOverlayState = payload.state;

      const prevTotal = getTodayTotalMl();
      applyPayload(payload);
      if (payload.dataRevision !== lastDataRevision) {
        lastDataRevision = payload.dataRevision;
        const animateToday = getTodayTotalMl() !== prevTotal;
        renderAll(animateToday);
      } else {
        updateLiveTickers();
      }

      if (transitionedToRemind) {
        triggerSilentNotification();
      }
    });
    return true;
  } catch (err) {
    console.error('Failed loading dashboard state:', err);
    showSystemAlert(
      'Could not load hydration state from background process. Click Retry Connection.',
      { canRetry: true, canDismiss: false },
    );
    return false;
  }
}

async function init(): Promise<void> {
  try {
    const savedTab = localStorage.getItem(TAB_STORAGE_KEY);
    if (savedTab === 'today' || savedTab === 'reminders' || savedTab === 'insights') {
      state.activeView = savedTab;
    }
  } catch {
    // Ignore storage access errors
  }

  bindEvents();
  applyDocumentTheme();

  const colorSchemeQuery = window.matchMedia('(prefers-color-scheme: dark)');
  const onColorSchemeChange = (e: MediaQueryListEvent) => {
    if (state.theme === 'system') {
      state.shouldUseDarkColors = e.matches;
      applyDocumentTheme();
    }
  };
  colorSchemeQuery.addEventListener('change', onColorSchemeChange);

  const onResize = () => renderNavigation(false);
  window.addEventListener('resize', onResize);

  const onKeyDown = (e: KeyboardEvent) => {
    if (e.key === 'Escape') {
      if (sleepModalState.open) {
        closeSleepEditorModal();
        return;
      }
      const customCard = document.getElementById('custom-intake-card');
      if (customCard && !customCard.classList.contains('hidden')) {
        customCard.classList.add('hidden');
        document.getElementById('open-custom-btn')?.setAttribute('aria-expanded', 'false');
      }
      const customTimeBox = document.getElementById('add-custom-time-box');
      if (customTimeBox && !customTimeBox.classList.contains('hidden')) {
        customTimeBox.classList.add('hidden');
        document.getElementById('toggle-add-time-btn')?.setAttribute('aria-expanded', 'false');
      }
      const resetConfirmBox = document.getElementById('reset-confirm-actions');
      const resetBtn = document.getElementById('reset-today-btn');
      if (resetConfirmBox && resetBtn && !resetConfirmBox.classList.contains('hidden')) {
        resetConfirmBox.classList.add('hidden');
        resetBtn.classList.remove('hidden');
        resetBtn.setAttribute('aria-expanded', 'false');
      }
    }
  };
  window.addEventListener('keydown', onKeyDown);

  const onBeforeUnload = () => {
    flushDebouncedSettingsPatch();
    isDraggingSleepBar = false;
    colorSchemeQuery.removeEventListener('change', onColorSchemeChange);
    window.removeEventListener('resize', onResize);
    window.removeEventListener('keydown', onKeyDown);
    unsubscribeDashboardUpdate?.();
    unsubscribeDashboardUpdate = null;
    if (toastTimer !== null) window.clearTimeout(toastTimer);
    if (bannerTimer !== null) window.clearTimeout(bannerTimer);
    if (obSleepZzzTimer !== null) window.clearTimeout(obSleepZzzTimer);
    if (counterRafId !== null) cancelAnimationFrame(counterRafId);
    if (obTankRafId !== null) cancelAnimationFrame(obTankRafId);
    if (resetConfirmTimer !== null) window.clearTimeout(resetConfirmTimer);
    cleanupConfetti();
  };
  window.addEventListener('beforeunload', onBeforeUnload, { once: true });

  const connected = await connectAndSync();
  if (!connected) {
    renderAll(false);
    animateViewEntrance(state.activeView);
  }
}

void init();
