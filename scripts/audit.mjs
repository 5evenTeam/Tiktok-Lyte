import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const require = createRequire(import.meta.url);
const skip = new Set(['.git', 'node_modules', 'release', 'dist', 'scratch']);
const textExtensions = new Set(['.js', '.mjs', '.cjs', '.json', '.md', '.yml', '.yaml', '.html', '.css', '.txt']);
const failures = [];

function read(relative) {
  return fs.readFileSync(path.join(root, relative), 'utf8');
}

function walk(directory) {
  const entries = fs.readdirSync(directory, { withFileTypes: true });
  for (const entry of entries) {
    if (skip.has(entry.name)) continue;
    const full = path.join(directory, entry.name);
    if (entry.isDirectory()) {
      walk(full);
      continue;
    }
    if (!entry.isFile() || !textExtensions.has(path.extname(entry.name))) continue;
    const relative = path.relative(root, full);
    const text = fs.readFileSync(full, 'utf8');
    for (const needle of forbidden) {
      if (text.toLowerCase().includes(needle)) {
        failures.push(`${relative} contains retired workspace branding`);
      }
    }
    if (relative !== path.join('scripts', 'audit.mjs') && /\b(?:TODO|FIXME)\b/.test(text)) {
      failures.push(`${relative} contains an unfinished marker`);
    }
  }
}

function check(condition, message) {
  if (!condition) failures.push(message);
}

const retiredName = ['maney', 'hack'].join('');
const forbidden = [retiredName, `updates.${retiredName}.dev`, `dev.${retiredName}.`];

walk(root);

const pkg = JSON.parse(read('package.json'));
const lock = JSON.parse(read('package-lock.json'));
const constants = read('src/main/constants.js');
const index = read('src/main/index.js');
const builder = read('electron-builder.yml');
const site = read('docs/site.js');
const manifest = JSON.parse(read('docs/compat.json'));
const tabSource = read('src/main/tabs.js');
const adblockPreload = read('src/preload/adblock.js');
const adblockModule = require(path.join(root, 'src', 'main', 'adblock.js'));

check(pkg.version === '1.0.3', 'package.json is not at 1.0.3');
check(lock.version === pkg.version, 'package-lock.json version is out of sync');
check(pkg.author?.name === '5evenTeam', 'package.json author is not 5evenTeam');
check(!pkg.author?.email, 'package.json still carries a personal email');
check(pkg.repository?.url === 'git+https://github.com/5evenTeam/tiktok-desktop.git', 'package.json repository is wrong');
check(pkg.homepage === 'https://github.com/5evenTeam/tiktok-desktop', 'package.json homepage is wrong');

check(constants.includes("const APP_ID = 'io.github.5eventeam.tiktoklyte';"), 'app id is not the 5evenTeam id');
check(constants.includes("feedUrl: 'https://github.com/5evenTeam/tiktok-desktop/releases/latest/download/'"), 'update feed is not GitHub Releases');
check(constants.includes("manifestUrl: 'https://5eventeam.github.io/tiktok-desktop/compat.json'"), 'manifest URL is not the Pages host');
check(/clipboard: 'ask'/.test(constants), 'clipboard default is not ask');
check(/adblock: true/.test(constants), 'ad blocking default is not enabled');
check(index.includes("require('./adblock')"), 'ad blocker is not wired into the main process');
check(index.includes('registerAdblockIpc()'), 'ad block IPC is not registered');
check(tabSource.includes('preload: ADBLOCK_PRELOAD'), 'tab preload does not install the ad block hook');
check(adblockPreload.includes('__ttAdblockReport'), 'ad block preload is missing its report bridge');
check(/adblock: \{/.test(read('src/preload/bridge.js')), 'ad block settings bridge is missing');

try {
  adblockModule.selftest();
} catch (error) {
  failures.push(`adblock selftest failed: ${error.message}`);
}

const allowedBlock = index.match(/const ALLOWED_PERMISSIONS = new Set\(\[([\s\S]*?)\]\);/)?.[1] || '';
check(!allowedBlock.includes("'clipboard-read'"), 'clipboard-read is still automatically allowlisted');
check(index.includes("permission === 'clipboard-read'"), 'clipboard permission branch is missing');
check(index.includes('Allow once'), 'clipboard prompt is missing');
check(index.includes('migrateSettings()'), 'legacy update host migration is missing');

check(builder.includes('appId: io.github.5eventeam.tiktoklyte'), 'builder app id is wrong');
check(builder.includes('url: https://github.com/5evenTeam/tiktok-desktop/releases/latest/download/'), 'builder publish URL is wrong');
check(builder.includes('artifactName: TikTok.Lyte-${version}-${arch}.${ext}'), 'installer artifact naming is not stable');
check(
  /appImage:\r?\n(?:[ \t]+#.*\r?\n)*[ \t]+compression:\s*gzip\r?\n/.test(builder),
  'AppImage compression is not gzip for the catalog runtime',
);

check(site.includes("fallbackTag = 'v1.0.3'"), 'Pages fallback tag is stale');
check(manifest.minShell === pkg.version, 'compat.json minShell does not match the package version');
check(Number.isInteger(manifest.epoch) && manifest.epoch >= 0, 'compat.json epoch is invalid');

for (const file of [
  '.github/workflows/ci.yml',
  '.github/workflows/release.yml',
  'SECURITY.md',
  'docs/compat.json',
  'docs/compat.example.json',
  'scripts/check-appimage.mjs',
]) {
  check(fs.existsSync(path.join(root, file)), `${file} is missing`);
}

if (failures.length) {
  for (const failure of failures) console.error(`FAIL ${failure}`);
  process.exit(1);
}

console.log('audit: identity, update feed, manifest, permissions, ad blocking and release files are consistent');
