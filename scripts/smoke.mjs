// Node ESM · launches the app with a hidden window, local tab and auto-exit.
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const require = createRequire(import.meta.url);
const electron = require('electron');
const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

const child = spawn(electron, ['.', '--smoke-test'], {
  cwd: root,
  stdio: 'inherit',
  env: { ...process.env, ELECTRON_ENABLE_LOGGING: '1' },
});

const timer = setTimeout(() => {
  console.error('[smoke] timeout after 45s');
  child.kill();
  process.exitCode = 1;
}, 45000);

child.on('error', (error) => {
  clearTimeout(timer);
  console.error('[smoke] spawn failed:', error.message);
  process.exit(1);
});

child.on('exit', (code) => {
  clearTimeout(timer);
  if (code === 0) console.log('[smoke] exit 0');
  else process.exitCode = code ?? 1;
});
