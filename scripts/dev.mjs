import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const devUrl = 'http://localhost:5173';
const isWin = process.platform === 'win32';

function npmBin(name) {
  return path.join(rootDir, 'node_modules', '.bin', isWin ? `${name}.cmd` : name);
}

function runSync(cmd, args) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: rootDir,
      stdio: 'inherit',
      shell: isWin,
    });
    child.on('exit', (code) => {
      if (code === 0) resolve();
      else reject(new Error(`${cmd} ${args.join(' ')} exited with code ${code}`));
    });
  });
}

function waitForServer(url, timeoutMs = 20000) {
  const deadline = Date.now() + timeoutMs;
  return new Promise((resolve, reject) => {
    const probe = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() >= deadline) {
          reject(new Error(`Timed out waiting for Vite server at ${url}`));
        } else {
          setTimeout(probe, 250);
        }
      });
    };
    probe();
  });
}

async function main() {
  console.log('[dev:electron] Compiling Electron TypeScript...');
  await runSync(npmBin('tsc'), ['-p', 'tsconfig.electron.json']);

  const tscWatch = spawn(npmBin('tsc'), ['-p', 'tsconfig.electron.json', '--watch', '--preserveWatchOutput'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
  });

  const vite = spawn(npmBin('vite'), ['--port', '5173', '--strictPort'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
  });

  let electronProc = null;
  let shuttingDown = false;

  const shutdown = (code = 0) => {
    if (shuttingDown) return;
    shuttingDown = true;
    for (const proc of [electronProc, vite, tscWatch]) {
      if (proc && !proc.killed) {
        try {
          proc.kill();
        } catch {
          // ignore
        }
      }
    }
    process.exit(code);
  };

  process.on('SIGINT', () => shutdown(0));
  process.on('SIGTERM', () => shutdown(0));

  vite.on('exit', (code) => {
    if (!shuttingDown) shutdown(code ?? 1);
  });

  await waitForServer(devUrl);
  console.log('[dev:electron] Launching Electron...');

  electronProc = spawn(npmBin('electron'), ['.'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: {
      ...process.env,
      VITE_DEV_SERVER_URL: devUrl,
    },
  });

  electronProc.on('exit', (code) => {
    shutdown(code ?? 0);
  });
}

main().catch((err) => {
  console.error('[dev:electron] Failed:', err);
  process.exit(1);
});
