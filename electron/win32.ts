import { execFile } from 'child_process';
import { screen } from 'electron';
import { AnchorRect } from './shared';

export interface ForegroundInfo {
  rect: AnchorRect | null;
  isFullscreen: boolean;
}

const PS_SCRIPT = `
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
$quns = 0
try { [Win32Helper]::SHQueryUserNotificationState([ref]$quns) | Out-Null } catch { $quns = 0 }
$hwnd = [Win32Helper]::GetForegroundWindow()
if ($hwnd -eq [IntPtr]::Zero) {
  if ($quns -eq 3 -or $quns -eq 4) { Write-Output "0|0|0|0|0|False|$quns" }
  exit 0
}
if ([Win32Helper]::IsIconic($hwnd)) { exit 0 }
$sb = New-Object System.Text.StringBuilder 256
[Win32Helper]::GetClassName($hwnd, $sb, 256) | Out-Null
$cls = $sb.ToString()
if ($cls -eq 'Progman' -or $cls -eq 'WorkerW' -or $cls -eq 'Shell_TrayWnd' -or $cls -eq 'Shell_SecondaryTrayWnd') { exit 0 }
$procId = 0
[Win32Helper]::GetWindowThreadProcessId($hwnd, [ref]$procId) | Out-Null
$r = New-Object RECT
if ([Win32Helper]::GetWindowRect($hwnd, [ref]$r)) {
  $zoomed = [Win32Helper]::IsZoomed($hwnd)
  Write-Output "$procId|$($r.Left)|$($r.Top)|$($r.Right - $r.Left)|$($r.Bottom - $r.Top)|$zoomed|$quns"
}
`;

export function queryForegroundWindow(): Promise<ForegroundInfo> {
  if (process.platform !== 'win32') {
    return Promise.resolve({ rect: null, isFullscreen: false });
  }

  return new Promise((resolve) => {
    execFile(
      'powershell.exe',
      ['-NoProfile', '-NonInteractive', '-ExecutionPolicy', 'Bypass', '-Command', PS_SCRIPT],
      { timeout: 1800, windowsHide: true },
      (err, stdout) => {
        if (err || !stdout) {
          resolve({ rect: null, isFullscreen: false });
          return;
        }
        const parts = stdout.trim().split('|');
        if (parts.length < 6) {
          resolve({ rect: null, isFullscreen: false });
          return;
        }

        const pid = Number(parts[0]);
        if (pid === process.pid) {
          resolve({ rect: null, isFullscreen: false });
          return;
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
          resolve({ rect: null, isFullscreen: shellReportsFullscreen });
          return;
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

        resolve({
          rect: { ...dipRect, isMaximized },
          isFullscreen,
        });
      },
    );
  });
}
