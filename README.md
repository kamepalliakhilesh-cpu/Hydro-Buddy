<div align="center">

<img src="build/icon.png" alt="Hydro-Buddy Icon" width="92" height="92" />

# Hydro-Buddy

**A silent-first Windows desktop hydration companion with a real-time 3D crystal water glass overlay, midnight-centered sleep protection, and 100% offline storage.**

[![Windows](https://img.shields.io/badge/Platform-Windows%2010%20%2F%2011-0284C7?style=for-the-badge&logo=windows&logoColor=white)](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest)
[![Electron](https://img.shields.io/badge/Electron-45.6.0-47848F?style=for-the-badge&logo=electron&logoColor=white)](https://www.electronjs.org/)
[![Three.js](https://img.shields.io/badge/Three.js-3D%20Glass-0EA5E9?style=for-the-badge&logo=threedotjs&logoColor=white)](https://threejs.org/)
[![Offline](https://img.shields.io/badge/Network-100%25%20Offline-10B981?style=for-the-badge)](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy#-100-offline--privacy-architecture)
[![CI](https://img.shields.io/github/actions/workflow/status/kamepalliakhilesh-cpu/Hydro-Buddy/ci.yml?branch=main&style=for-the-badge&label=CI)](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/actions)
[![License: MIT](https://img.shields.io/badge/License-MIT-6366F1?style=for-the-badge)](LICENSE)

<br />

<p>
  <a href="https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Setup-1.0.2.exe">
    <img src="https://img.shields.io/badge/Download%20for%20Windows-Setup%20Installer%20(v1.0.2)-0284C7?style=for-the-badge&logo=windows&logoColor=white" alt="Download Hydro-Buddy Setup Installer for Windows" height="38" />
  </a>
  &nbsp;
  <a href="https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Portable-1.0.2.exe">
    <img src="https://img.shields.io/badge/Download%20Portable-.exe%20(No%20Install)-0EA5E9?style=for-the-badge" alt="Download Hydro-Buddy Portable Executable" height="38" />
  </a>
</p>

<p>
  <a href="https://alternativeto.net/software/hydro-buddy/about/?utm_source=badge&utm_medium=referral" target="_blank">
    <img src="https://alternativeto.net/static/badges/badge-compact-color.svg"
         alt="Hydro-Buddy | AlternativeTo"
         width="244" height="79"
         style="width: 244px; height: 79px;" />
  </a>
</p>

<p>
  <a href="#-live-demos">Live Demos</a> •
  <a href="#-theme--view-gallery">Screenshots</a> •
  <a href="#-why-hydro-buddy">Features</a> •
  <a href="#-100-offline--privacy-architecture">Privacy & Offline</a> •
  <a href="#-download--install">Download</a> •
  <a href="#-build-from-source">Build</a>
</p>

</div>

---

<div align="center">
  <table>
    <tr>
      <td align="center" width="58%">
        <img src="docs/assets/hydration-flow.gif" alt="Hydro-Buddy Dashboard Hydration Flow and Confetti Celebration" width="100%" />
        <br />
        <sub><b>Interactive Bento Dashboard</b> — dual-wave hydration tank, quick logging, goal confetti, and instant Light/Dark themes</sub>
      </td>
      <td align="center" width="42%">
        <img src="docs/assets/overlay-3d-glass.gif" alt="Hydro-Buddy 3D Crystal Water Glass Reminder Overlay" width="100%" />
        <br />
        <sub><b>3D Crystal Water Glass Overlay</b> — drops over your workspace, pours ice-cold water, and lets you log, snooze, or dismiss in one click</sub>
      </td>
    </tr>
  </table>
</div>

---

## ✨ Why Hydro-Buddy?

Most desktop reminder apps blast jarring notification sounds, pull remote fonts/telemetry, or pop banners right over full-screen games and presentations. **Hydro-Buddy** stays calm, tactile, and completely self-contained on your PC:

- **Silent Visual 3D Reminder Overlay:** A transparent Three.js glass (`water_glass.glb`) drops onto the bottom-right corner of your active monitor with an optional gentle Web Audio chime.
- **Fullscreen-Aware Deferral:** Detects Win32 foreground fullscreen apps (including borderless maximized games/video players) via [`electron/win32.ts`](electron/win32.ts), pauses reminders cleanly, and resumes right when you exit fullscreen.
- **Midnight-Centered Sleep Protection:** Drag Moon/Sun handles across a `6 PM → 12 AM → 6 AM → 12 PM → 6 PM` timeline, tap `-15m`/`+15m` nudges, or use the Sleep Schedule Editor modal so nights stay undisturbed.
- **Zero Account, Zero Telemetry, Zero Internet:** Runs 100% locally with strict CSP + Chromium request blocking and atomic JSON persistence (`hydro-buddy.json` + automatic `.bak` recovery).
- **Featherweight Tray & GPU Footprint:** Renders the 3D overlay in a compact right-edge strip window (`low-power` WebGL + `setViewOffset`), sleeps on coarse idle timers, frees dashboard renderer RAM when closed to tray, and reuses a cached Win32 helper for fullscreen checks.

---

## 🎬 Live Demos

<table>
  <tr>
    <td width="50%" valign="top">
      <h4 align="center">🌙 Sleep Hours Adjuster & Editor Modal</h4>
      <img src="docs/assets/sleep-adjuster.gif" alt="Interactive Sleep Hours Adjuster and Modal Editor Demo" width="100%" />
      <p>
        <sub>Switch between <b>Early Bird</b>, <b>Standard</b>, and <b>Night Owl</b> presets, drag handles directly on the midnight-centered timeline, nudge by <code>±15m</code>, or fine-tune hour/minute/AM-PM steppers inside the editor modal.</sub>
      </p>
    </td>
    <td width="50%" valign="top">
      <h4 align="center">👋 First-Install Welcome Experience</h4>
      <img src="docs/assets/onboarding-demo.gif" alt="First-Run 4-Step Welcome Onboarding Flow" width="100%" />
      <p>
        <sub>Shown <b>only once right after installation</b> to personalize your name, daily goal (with an interactive kg/lb body-weight calculator), wake/sleep window, and nudge interval — then saves directly to local storage.</sub>
      </p>
    </td>
  </tr>
</table>

---

## 🖼️ Theme & View Gallery

<div align="center">
  <table>
    <tr>
      <th width="50%">Porcelain Light Mode</th>
      <th width="50%">Onyx Dark Mode</th>
    </tr>
    <tr>
      <td><img src="docs/assets/dashboard-light.png" alt="Hydro-Buddy Today Dashboard in Porcelain Light Mode" width="100%" /></td>
      <td><img src="docs/assets/dashboard-dark.png" alt="Hydro-Buddy Today Dashboard in Onyx Dark Mode" width="100%" /></td>
    </tr>
  </table>
</div>

<details>
<summary><b>📊 Click to inspect Reminders Studio &amp; 7-Day Insights Views</b></summary>
<br />
<table>
  <tr>
    <th width="50%">Reminders Studio (Interval, Sleep Timeline, Schedule Slots)</th>
    <th width="50%">7-Day Insights &amp; Daily Goal Configuration</th>
  </tr>
  <tr>
    <td><img src="docs/assets/reminders-studio.png" alt="Hydro-Buddy Reminders Studio View" width="100%" /></td>
    <td><img src="docs/assets/insights-dark.png" alt="Hydro-Buddy Insights and Profile Settings in Dark Mode" width="100%" /></td>
  </tr>
</table>
</details>

---

## 🔒 100% Offline & Privacy Architecture

<details>
<summary><b>Click to expand how Hydro-Buddy enforces strict offline isolation &amp; data safety</b></summary>

1. **No External Assets or CDNs:** All fonts/styles (`src/utilities.css`, `src/dashboard.css`, `src/overlay.css`), inline SVG iconography, WebGL shaders, and [`public/models/water_glass.glb`](public/models/water_glass.glb) are bundled offline inside `app.asar`.
2. **Engine-Level Offline Request Guard & Startup Version Check ([`electron/main.ts`](electron/main.ts), [`electron/updater.ts`](electron/updater.ts)):**
   - `session.defaultSession.setPermissionRequestHandler` denies all permission requests.
   - `session.defaultSession.webRequest.onBeforeRequest` cancels every outbound request from renderer windows that is not local `file://`, `data:`, `blob:`, or `devtools://` in packaged builds.
   - `hardenWebContents` blocks `window.open()` popups and external `will-navigate` transitions while keeping `contextIsolation: true` and `nodeIntegration: false`.
   - On startup, the main process performs a single read-only check against the public GitHub Releases API (`api.github.com`) to show a compact header badge when a newer stable release is published (zero cookies, zero telemetry, and completely silent when offline).
3. **Resilient Atomic Persistence ([`electron/persistence.ts`](electron/persistence.ts)):**
   - Saves write atomically to a `.tmp` file (`fsync`) and rename over `hydro-buddy.json` while keeping a verified `.bak` snapshot.
   - Corrupted files are preserved alongside `.corrupt-*` forensic copies rather than silently wiped, and users can export/import full JSON backups anytime from **Insights → Backup & Restore**.

</details>

---

## ⚡ Resource & Battery Efficiency

<details>
<summary><b>Click to inspect how Hydro-Buddy stays lightweight in the background</b></summary>

1. **Right-Edge Strip Overlay ([`electron/main.ts`](electron/main.ts), [`src/mascot3d.ts`](src/mascot3d.ts), [`src/overlay.ts`](src/overlay.ts)):** Sizes `overlayWin` to a compact right-edge strip instead of spanning the whole monitor, and applies `camera.setViewOffset(...)` to preserve identical 3D perspective, lighting, and shadow projection while shrinking transparent compositor and WebGL framebuffer area.
2. **Laptop-Friendly GPU & Zero Idle Renders ([`src/mascot3d.ts`](src/mascot3d.ts)):** Requests `powerPreference: 'low-power'` so laptops don't wake discrete GPUs, skips redundant `'idle'` IPC updates, and suppresses repeated hidden WebGL draws.
3. **Coarse Idle Scheduler & Close-to-Tray Teardown ([`electron/main.ts`](electron/main.ts)):** Uses coarse (`<= 60s`) sleep deadlines while idle in the tray instead of waking every second, and destroys `dashboardWin` on close so dashboard Chromium memory is released until reopened from the tray.
4. **Cached Win32 Fullscreen Helper ([`electron/win32.ts`](electron/win32.ts)):** Reuses one headless PowerShell Win32 worker across fullscreen checks instead of spawning and compiling C# every 2.5 seconds, then auto-terminates after 30 seconds of inactivity.

</details>

---

## ⌨️ Controls, Tray & Smart Scheduling

<details>
<summary><b>Click to explore system tray controls, keyboard shortcuts, and scheduling rules</b></summary>

- **System Tray Controls:** Double-click the tray icon to bring up the dashboard, or right-click for **Trigger Reminder Now**, Snooze presets (`5m`, `10m`, `15m`, `30m`), and **Quit**.
- **Reminder Interval Engine:** Choose presets (`15m`, `30m`, `45m`, `60m`, `90m`) or dial any value between `1` and `240` minutes using the press-and-hold steppers, slider, or numeric box.
- **Day & Slot Control:** Toggle active days of the week (`M`–`S`), mute individual upcoming time slots in one click, or add custom reminders via the 12-hour picker.
- **Sleep / Wake Recovery:** Uses `powerMonitor` (`resume` / `unlock-screen`) plus wall-clock drift checks so waking your PC surfaces due slots safely.
- **Keyboard Shortcuts:**
  - <kbd>Enter</kbd> submits a custom intake volume when the custom box is open.
  - <kbd>Esc</kbd> closes the Sleep Schedule Editor modal, custom intake box, custom reminder time popover, or inline reset confirmation.

</details>

---

## 📥 Download & Install

Click either button below to download **Hydro-Buddy v1.0.2** for **Windows 10 / Windows 11 (x64)** directly, or browse the [**Latest GitHub Release**](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest):

<p>
  <a href="https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Setup-1.0.2.exe">
    <img src="https://img.shields.io/badge/Download%20Setup%20Installer-Hydro--Buddy--Setup--1.0.2.exe-0284C7?style=for-the-badge&logo=windows&logoColor=white" alt="Download Windows Installer" />
  </a>
  &nbsp;
  <a href="https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Portable-1.0.2.exe">
    <img src="https://img.shields.io/badge/Download%20Portable-Hydro--Buddy--Portable--1.0.2.exe-0EA5E9?style=for-the-badge" alt="Download Portable Executable" />
  </a>
</p>

| Package | File | Best For | Direct Download |
|---|---|---|---|
| **Windows Installer (NSIS)** | `Hydro-Buddy-Setup-1.0.2.exe` | Standard installation with Desktop & Start Menu shortcuts and Windows startup toggle | [**Download Setup** (`v1.0.2`)](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Setup-1.0.2.exe) |
| **Portable Executable** | `Hydro-Buddy-Portable-1.0.2.exe` | Running directly without installing | [**Download Portable** (`v1.0.2`)](https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy/releases/latest/download/Hydro-Buddy-Portable-1.0.2.exe) |

> [!NOTE]
> Community-built releases are currently **unsigned** (`NotSigned`). Windows Defender SmartScreen may show a **"Windows protected your PC"** prompt on first launch — click **More info → Run anyway**, or build directly from source below. If you fork this repo for public release with a code-signing certificate, configure `CSC_LINK` and `CSC_KEY_PASSWORD` for `electron-builder`.

---

## 🛠️ Build from Source

Requires **Node.js 20+** and **npm** on Windows 10/11 (unit tests and TypeScript checks also run cleanly on non-Windows environments).

```bash
# 1. Clone the repository
git clone https://github.com/kamepalliakhilesh-cpu/Hydro-Buddy.git
cd Hydro-Buddy

# 2. Install dependencies
npm ci

# 3. Verify TypeScript, tests, and production bundle
npm run typecheck
npm test
npm run build
```

### Available Commands

| Command | Purpose |
|---|---|
| `npm run dev` | Start the Vite renderer dev server on `http://localhost:5173` |
| `npm run dev:electron` | Run Vite + Electron TypeScript watch + desktop app locally |
| `npm run typecheck` | Type-check renderer, Electron main/preload, and test configs |
| `npm test` | Compile and run unit tests via Node's built-in test runner (`node:test`) |
| `npm run build` | Build production renderer (`dist/`) and Electron (`dist-electron/`) |
| `npm start` | Build and launch Electron locally |
| `npm run package:win` | Package Windows NSIS installer + Portable `.exe` into `release/` |

<details>
<summary><b>📁 Project Structure</b></summary>

```text
Hydro-Buddy/
├── build/                 # App icon sources (icon.svg, icon.png, icon.ico)
├── docs/assets/           # README demo GIFs & screenshots
├── electron/              # Main process, preload bridge, persistence, scheduling, Win32 fullscreen detection
├── public/models/         # Local Three.js crystal glass model (water_glass.glb)
├── scripts/               # Dev launcher & icon generation scripts
├── src/                   # Bento dashboard UI, Three.js overlay scene, utility/theme CSS
├── tests/                 # Persistence, scheduling, and IPC validation unit tests
├── index.html             # Main dashboard entry
├── overlay.html           # Transparent multi-display reminder overlay entry
├── package.json           # App config, scripts, and electron-builder settings
└── vite.config.ts         # Multi-entry production bundle configuration
```

</details>

---

## 📄 License

Released under the [MIT License](LICENSE).
