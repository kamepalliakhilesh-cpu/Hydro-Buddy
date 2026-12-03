# Hydro-Buddy

Smart **Windows** desktop hydration reminder built with Electron, Vite, TypeScript, and Three.js.

## Platform Support

- **Target OS:** Windows 10 / Windows 11 (`nsis` installer and `portable` builds, Win32 foreground fullscreen detection via `electron/win32.ts`, Windows startup integration).
- Non-Windows platforms can run unit tests and TypeScript checks, while fullscreen window detection defaults to `false` outside Windows.

## Architecture Notes

- **Main process (`electron/`):** Manages the scheduling loop (wall-clock aligned `setTimeout` + `powerMonitor` wake handling), Win32 fullscreen deferral/pausing, atomic JSON persistence with `.bak` recovery and bounded logging (`hydro-buddy.log`), system tray menu/icon, and IPC validation (`electron/validation.ts`).
- **Preload (`electron/preload.ts`):** Exposes a strict `contextBridge` API (`window.hydroApi`) with `contextIsolation: true` and `nodeIntegration: false`.
- **Dashboard & Overlay (`src/`, `index.html`, `overlay.html`):** Offline Bento UI styled with a standalone CSS utility stylesheet (`src/utilities.css` + `src/dashboard.css`, no runtime Tailwind plugin required) and a transparent Three.js glass overlay (`src/mascot3d.ts`).

## Scripts

```bash
npm run dev           # Start Vite renderer dev server only
npm run dev:electron  # Compile Electron TS (watch), start Vite, and launch Electron
npm run typecheck     # Type-check renderer, electron main, and test projects
npm test              # Compile and run unit tests (node:test)
npm run build         # Production build (dist/ and dist-electron/)
npm start             # Build and launch Electron locally
npm run package:win   # Build and package Windows NSIS installer + portable exe into release/
```

## Release Packaging

Run on Windows:

```bash
npm ci
npm run typecheck
npm test
npm run package:win
```

Output installers are written to `release/`.

For public distribution on Windows, configure an Authenticode code-signing certificate (`CSC_LINK` and `CSC_KEY_PASSWORD` environment variables for `electron-builder`) to eliminate Windows SmartScreen warnings. To regenerate the application icon (`build/icon.ico` and `build/icon.png`), run `node scripts/generate-icon.mjs`.
