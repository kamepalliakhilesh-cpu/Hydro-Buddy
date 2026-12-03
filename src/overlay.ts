import type { OverlayStatePayload } from '../electron/shared';
import { WaterGlassScene } from './mascot3d';

const webglCanvas = document.getElementById('webgl-canvas') as HTMLCanvasElement;
const reminderPill = document.getElementById('reminder-pill')!;
const pillTextEl = reminderPill.querySelector('.pill-text')!;
const pillTimer = document.getElementById('pill-timer')!;
const pillModelStatus = document.getElementById('pill-model-status')!;
const btnDrink = document.getElementById('btn-drink')!;
const btnSnooze = document.getElementById('btn-snooze')!;
const btnDismiss = document.getElementById('btn-dismiss')!;

let audioCtx: AudioContext | null = null;
let lastOverlayState: OverlayStatePayload['state'] = 'idle';

const scene = new WaterGlassScene(webglCanvas, (status) => {
  if (status === 'loading') {
    pillModelStatus.textContent = 'Loading 3D glass…';
    pillModelStatus.classList.remove('hidden');
  } else if (status === 'error') {
    pillModelStatus.textContent = '3D model unavailable (pill mode)';
    pillModelStatus.classList.remove('hidden');
  } else {
    pillModelStatus.classList.add('hidden');
  }
});

function playSoftWaterChime(): void {
  try {
    const AudioCtx = window.AudioContext || (window as unknown as { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
    if (!AudioCtx) return;
    if (!audioCtx || audioCtx.state === 'closed') {
      audioCtx = new AudioCtx();
    }
    if (audioCtx.state === 'suspended') {
      void audioCtx.resume();
    }
    const now = audioCtx.currentTime;
    const playTone = (freqStart: number, freqEnd: number, delay: number, gainPeak: number) => {
      if (!audioCtx) return;
      const osc = audioCtx.createOscillator();
      const gain = audioCtx.createGain();
      osc.type = 'sine';
      osc.frequency.setValueAtTime(freqStart, now + delay);
      osc.frequency.exponentialRampToValueAtTime(freqEnd, now + delay + 0.16);
      gain.gain.setValueAtTime(0.0001, now + delay);
      gain.gain.exponentialRampToValueAtTime(gainPeak, now + delay + 0.02);
      gain.gain.exponentialRampToValueAtTime(0.0001, now + delay + 0.28);
      osc.connect(gain);
      gain.connect(audioCtx.destination);
      osc.start(now + delay);
      osc.stop(now + delay + 0.3);
    };
    playTone(587.33, 880, 0, 0.07);
    playTone(783.99, 1046.5, 0.11, 0.05);
  } catch {
    // Ignore Web Audio errors when autoplay/audio device is unavailable
  }
}

function formatClock(totalSeconds: number): string {
  const safe = Math.max(0, totalSeconds);
  const m = Math.floor(safe / 60);
  const s = safe % 60;
  return `${m}:${String(s).padStart(2, '0')}`;
}

function getTonePrompt(tone: OverlayStatePayload['tone']): string {
  if (tone === 'crisp') return 'Hydration check';
  if (tone === 'playful') return 'Your cells are waving 💧';
  return 'Time to drink water';
}

function updatePill(payload: OverlayStatePayload): void {
  reminderPill.classList.toggle('light-theme', !payload.shouldUseDarkColors);

  if (payload.state === 'idle' || payload.isExiting) {
    reminderPill.classList.add('hidden');
    return;
  }

  const wa = payload.workArea;
  const wb = payload.windowBounds ?? payload.screenBounds;
  const rawLeft = wa.x - wb.x + wa.width - 148;
  const left = Math.max(200, Math.min(wb.width - 12, rawLeft));
  const top = Math.max(80, Math.min(wb.height - 12, wa.y - wb.y + wa.height - 16));
  reminderPill.style.left = `${left}px`;
  reminderPill.style.top = `${top}px`;

  pillTextEl.textContent = getTonePrompt(payload.tone);
  btnDrink.textContent = payload.unit === 'oz' ? '+8.5 oz' : '+250 ml';
  btnSnooze.textContent = `${payload.snoozeMinutes}m`;
  btnSnooze.setAttribute('title', `Snooze for ${payload.snoozeMinutes} minutes`);
  btnSnooze.setAttribute('aria-label', `Snooze for ${payload.snoozeMinutes} minutes`);
  pillTimer.textContent = formatClock(payload.secondsRemaining);
  reminderPill.classList.remove('hidden');
}

async function init(): Promise<void> {
  const api = window.hydroApi;
  if (!api) {
    console.error('Hydro-Buddy overlay preload bridge unavailable.');
    return;
  }

  const onEnter = () => api.setIgnoreMouse(false);
  const onLeave = () => api.setIgnoreMouse(true);
  const onDrink = () => {
    api.setIgnoreMouse(true);
    api.respondCheckIn('yes');
  };
  const onSnooze = () => {
    api.setIgnoreMouse(true);
    api.respondCheckIn('snooze');
  };
  const onDismiss = () => {
    api.setIgnoreMouse(true);
    api.respondCheckIn('no');
  };

  reminderPill.addEventListener('mouseenter', onEnter);
  reminderPill.addEventListener('mouseleave', onLeave);
  btnDrink.addEventListener('click', onDrink);
  btnSnooze.addEventListener('click', onSnooze);
  btnDismiss.addEventListener('click', onDismiss);

  let unsubUpdate: (() => void) | null = null;

  const cleanup = () => {
    reminderPill.removeEventListener('mouseenter', onEnter);
    reminderPill.removeEventListener('mouseleave', onLeave);
    btnDrink.removeEventListener('click', onDrink);
    btnSnooze.removeEventListener('click', onSnooze);
    btnDismiss.removeEventListener('click', onDismiss);
    unsubUpdate?.();
    if (audioCtx && audioCtx.state !== 'closed') {
      void audioCtx.close();
      audioCtx = null;
    }
    scene.dispose();
  };
  window.addEventListener('beforeunload', cleanup, { once: true });

  const initial = await api.getOverlayState();
  lastOverlayState = initial.state;
  scene.setState(initial);
  updatePill(initial);
  if (initial.state === 'remind' && !initial.isExiting && initial.soundEnabled) {
    playSoftWaterChime();
  }

  unsubUpdate = api.onOverlayUpdate((payload) => {
    const enteredRemind =
      lastOverlayState === 'idle' && payload.state === 'remind' && !payload.isExiting;
    lastOverlayState = payload.state;
    scene.setState(payload);
    updatePill(payload);
    if (enteredRemind && payload.soundEnabled) {
      playSoftWaterChime();
    }
  });
}

void init();
