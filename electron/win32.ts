import { ChildProcessWithoutNullStreams, spawn } from 'child_process';
import { screen } from 'electron';
import { AnchorRect } from './shared';

export interface ForegroundInfo {
  rect: AnchorRect | null;
  isFullscreen: boolean;
}

const PS_WORKER_SCRIPT = `
Add-Type @"
using System;
using System.Text;
using System.Runtime.InteropServices;
public struct RECT { public int Left; public int Top; public int Right; public int Bottom; }
public class Win32Helper {
  [DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow();
  [DllImport("user32.dll")] public static extern bool GetWindowRect(IntPtr hWnd, out RECT lpRect);
  [DllImport("user32.dll")] public static extern bool IsZoomed(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern bool IsIconic(IntPtr hWnd);
  [DllImport("user32.dll")] public static extern uint GetWindowThreadProcessId(IntPtr hWnd, out uint lpdwProcessId);
  [DllImport("user32.dll", CharSet = CharSet.Auto)] public static extern int GetClassName(IntPtr hWnd, StringBuilder lpClassName, int nMaxCount);
  [DllImport("shell32.dll")] public static extern int SHQueryUserNotificationState(out int pquns);
}
"@
while (($line = [Console]::In.ReadLine()) -ne $null) {
  $quns = 0
  try { [Win32Helper]::SHQueryUserNotificationState([ref]$quns) | Out-Null } catch { $quns = 0 }
  $hwnd = [Win32Helper]::GetForegroundWindow()
  if ($hwnd -eq [IntPtr]::Zero) {
    if ($quns -eq 3 -or $quns -eq 4) { [Console]::Out.WriteLine("0|0|0|0|0|False|$quns") }
    else { [Console]::Out.WriteLine("NONE") }
    [Console]::Out.Flush()
    continue
  }
  if ([Win32Helper]::IsIconic($hwnd)) { [Console]::Out.WriteLine("NONE"); [Console]::Out.Flush(); continue }
  $sb = New-Object System.Text.StringBuilder 256
  [Win32Helper]::GetClassName($hwnd, $sb, 256) | Out-Null
  $cls = $sb.ToString()
  if ($cls -eq 'Progman' -or $cls -eq 'WorkerW' -or $cls -eq 'Shell_TrayWnd' -or $cls -eq 'Shell_SecondaryTrayWnd') {
    [Console]::Out.WriteLine("NONE"); [Console]::Out.Flush(); continue
  }
  $procId = 0
  [Win32Helper]::GetWindowThreadProcessId($hwnd, [ref]$procId) | Out-Null
  $r = New-Object RECT
  if ([Win32Helper]::GetWindowRect($hwnd, [ref]$r)) {
    $zoomed = [Win32Helper]::IsZoomed($hwnd)
    [Console]::Out.WriteLine("$procId|$($r.Left)|$($r.Top)|$($r.Right - $r.Left)|$($r.Bottom - $r.Top)|$zoomed|$quns")
  } else {
    [Console]::Out.WriteLine("NONE")
  }
  [Console]::Out.Flush()
}
`;

const WORKER_IDLE_TIMEOUT_MS = 30_000;
const WORKER_COLD_TIMEOUT_MS = 3500;
const WORKER_WARM_TIMEOUT_MS = 1500;

let psWorker: ChildProcessWithoutNullStreams | null = null;
let psIdleTimer: NodeJS.Timeout | null = null;
let psQueue: Promise<string> = Promise.resolve('');

function clearWorkerIdleTimer(): void {
  if (psIdleTimer) {
    clearTimeout(psIdleTimer);
    psIdleTimer = null;
  }
}

/** Terminates any cached Win32 PowerShell helper process immediately. */
export function disposeWin32Worker(): void {
  clearWorkerIdleTimer();
  const proc = psWorker;
  psWorker = null;
  if (proc && !proc.killed) {
    try {
      proc.stdin.end();
    } catch {
      // Ignore closed stdin during shutdown
    }
    proc.kill();
  }
}

function resetWorkerIdleTimer(): void {
  clearWorkerIdleTimer();
  psIdleTimer = setTimeout(() => {
    psIdleTimer = null;
    disposeWin32Worker();
  }, WORKER_IDLE_TIMEOUT_MS);
  psIdleTimer.unref?.();
}

function runWorkerLine(): Promise<string> {
  psQueue = psQueue.then(
    () =>
      new Promise<string>((resolve) => {
        clearWorkerIdleTimer();
        let wasFreshSpawn = false;
        if (!psWorker || psWorker.killed || psWorker.exitCode !== null) {
          wasFreshSpawn = true;
          const spawned = spawn(
            'powershell.exe',
            ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_WORKER_SCRIPT],
            { windowsHide: true },
          );
          spawned.stderr.resume();
          spawned.stdin.on('error', () => {
            if (psWorker === spawned) psWorker = null;
          });
          spawned.on('exit', () => {
            if (psWorker === spawned) psWorker = null;
          });
          spawned.on('error', () => {
            if (psWorker === spawned) psWorker = null;
          });
          psWorker = spawned;
        }

        const proc = psWorker;
        if (!proc || proc.killed || proc.exitCode !== null || !proc.stdin.writable) {
          if (psWorker === proc) psWorker = null;
          resolve('');
          return;
        }

        let buffer = '';
        let settled = false;
        const timeoutMs = wasFreshSpawn ? WORKER_COLD_TIMEOUT_MS : WORKER_WARM_TIMEOUT_MS;
        const timer = setTimeout(() => {
          finish('', true);
        }, timeoutMs);

        const cleanup = () => {
          clearTimeout(timer);
          proc.stdout.off('data', onData);
          proc.off('close', onClose);
        };

        const finish = (result: string, timedOut: boolean) => {
          if (settled) return;
          settled = true;
          cleanup();
          if (timedOut) {
            proc.kill();
            if (psWorker === proc) psWorker = null;
          } else if (psWorker === proc && !proc.killed && proc.exitCode === null) {
            resetWorkerIdleTimer();
          }
          resolve(result);
        };

        const onData = (chunk: Buffer) => {
          buffer += chunk.toString('utf8');
          const nl = buffer.indexOf('\n');
          if (nl !== -1) {
            finish(buffer.slice(0, nl).trim(), false);
          }
        };

        const onClose = () => {
          if (psWorker === proc) psWorker = null;
          finish('', false);
        };

        proc.stdout.on('data', onData);
        proc.once('close', onClose);
        proc.stdin.write('CHECK\n');
      }),
  );
  return psQueue;
}

export async function queryForegroundWindow(): Promise<ForegroundInfo> {
  if (process.platform !== 'win32') {
    return { rect: null, isFullscreen: false };
  }

  const stdout = await runWorkerLine();
  if (!stdout || stdout === 'NONE') {
    return { rect: null, isFullscreen: false };
  }

  const parts = stdout.trim().split('|');
  if (parts.length < 6) {
    return { rect: null, isFullscreen: false };
  }

  const pid = Number(parts[0]);
  if (pid === process.pid) {
    return { rect: null, isFullscreen: false };
  }

  const quns = parts.length >= 7 ? Number(parts[6]) : 0;
  // 3 = QUNS_RUNNING_D3D_FULL_SCREEN, 4 = QUNS_PRESENTATION_MODE
  const shellReportsFullscreen = quns === 3 || quns === 4;

  const rawRect = {
    x: Number(parts[1]),
    y: Number(parts[2]),
    width: Number(parts[3]),
    height: Number(parts[4]),
  };
  const isMaximized = parts[5].toLowerCase() === 'true';

  if (!Number.isFinite(rawRect.width) || !Number.isFinite(rawRect.height) || rawRect.width <= 0 || rawRect.height <= 0) {
    return { rect: null, isFullscreen: shellReportsFullscreen };
  }

  let dipRect: { x: number; y: number; width: number; height: number };
  try {
    dipRect = screen.screenToDipRect(null, rawRect);
  } catch {
    const scale = screen.getPrimaryDisplay().scaleFactor || 1;
    dipRect = {
      x: Math.round(rawRect.x / scale),
      y: Math.round(rawRect.y / scale),
      width: Math.round(rawRect.width / scale),
      height: Math.round(rawRect.height / scale),
    };
  }

  const display = screen.getDisplayMatching(dipRect);
  const bounds = display.bounds;
  const workArea = display.workArea;
  const coversBounds =
    dipRect.x <= bounds.x + 2 &&
    dipRect.y <= bounds.y + 2 &&
    dipRect.x + dipRect.width >= bounds.x + bounds.width - 4 &&
    dipRect.y + dipRect.height >= bounds.y + bounds.height - 4;
  const hasTaskbarInset =
    workArea.width < bounds.width || workArea.height < bounds.height;

  const isFullscreen =
    shellReportsFullscreen ||
    (coversBounds && (hasTaskbarInset || !isMaximized));

  return {
    rect: { ...dipRect, isMaximized },
    isFullscreen,
  };
}
