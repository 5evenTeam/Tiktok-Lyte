'use strict';

const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { HOME_URL } = require('./constants');

const DEBUG = process.argv.includes('--diag');
const DEBUG_FILE = path.join(os.tmpdir(), 'tiktok-desktop-debug.log');

/** Opt-in file log: run with --diag and read %TEMP%\\tiktok-desktop-debug.log */
function debug(...args) {
  if (!DEBUG) return;
  try {
    fs.appendFileSync(DEBUG_FILE, `${new Date().toISOString()} ${args.map((arg) => String(arg)).join(' ')}\n`);
  } catch {
    /* diagnostics never break the app */
  }
}

function debounce(fn, ms) {
  let timer = null;
  const wrapped = (...args) => {
    if (timer) clearTimeout(timer);
    timer = setTimeout(() => {
      timer = null;
      fn(...args);
    }, ms);
  };
  wrapped.cancel = () => {
    if (timer) clearTimeout(timer);
    timer = null;
  };
  wrapped.flush = (...args) => {
    if (timer) clearTimeout(timer);
    timer = null;
    fn(...args);
  };
  return wrapped;
}

function clamp(value, min, max) {
  return Math.min(Math.max(value, min), max);
}

const TIKTOK_HOSTS = [
  'tiktok.com',
  'tiktokv.com',
  'tiktokcdn.com',
  'tiktokcdn-us.com',
  'ttwstatic.com',
  'byteoversea.com',
  'ibytedtos.com',
  'muscdn.com',
];

const AUTH_HOSTS = [
  'accounts.google.com',
  'appleid.apple.com',
  'www.facebook.com',
  'm.facebook.com',
  'www.instagram.com',
  'twitter.com',
  'x.com',
];

function hostOf(url) {
  try {
    return new URL(url).hostname.toLowerCase();
  } catch {
    return '';
  }
}

function hostMatches(host, list) {
  return list.some((entry) => host === entry || host.endsWith(`.${entry}`));
}

function isTikTokUrl(url) {
  return hostMatches(hostOf(url), TIKTOK_HOSTS);
}

function isTikTokSiteUrl(url) {
  return hostMatches(hostOf(url), ['tiktok.com']);
}

function isAuthUrl(url) {
  return hostMatches(hostOf(url), AUTH_HOSTS);
}

/** Turn whatever the user typed into a URL. Plain words become a TikTok search. */
function normalizeUrl(input) {
  const raw = String(input || '').trim();
  if (!raw) return HOME_URL;

  if (/^https?:\/\//i.test(raw)) {
    try {
      const parsed = new URL(raw);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') return parsed.href;
    } catch {
      /* malformed URL falls through to search */
    }
  }

  if (/^(localhost|127\.0\.0\.1)(:\d+)?(\/|$)/i.test(raw)) return `http://${raw}`;

  // Any other scheme (file:, javascript:, data:) is not a navigation target.
  if (/^[a-z][a-z0-9+.-]*:/i.test(raw)) {
    return `https://www.tiktok.com/search?q=${encodeURIComponent(raw)}`;
  }

  if (/^[\w-]+(\.[\w-]+)+(\/.*)?$/i.test(raw)) return `https://${raw}`;
  return `https://www.tiktok.com/search?q=${encodeURIComponent(raw)}`;
}

/** a > b for dotted versions. Non-numeric parts compare as strings. */
function semverGt(a, b) {
  const pa = String(a || '0').split(/[.+-]/);
  const pb = String(b || '0').split(/[.+-]/);
  for (let i = 0; i < Math.max(pa.length, pb.length); i += 1) {
    const x = pa[i] === undefined ? 0 : Number(pa[i]);
    const y = pb[i] === undefined ? 0 : Number(pb[i]);
    if (Number.isNaN(x) || Number.isNaN(y)) {
      const sx = String(pa[i] || '');
      const sy = String(pb[i] || '');
      if (sx === sy) continue;
      return sx > sy;
    }
    if (x !== y) return x > y;
  }
  return false;
}

function formatBytes(bytes) {
  if (!bytes) return '0 B';
  const units = ['B', 'KB', 'MB', 'GB'];
  const i = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** i).toFixed(i === 0 ? 0 : 1)} ${units[i]}`;
}

function uniquePath(dir, filename) {
  fs.mkdirSync(dir, { recursive: true });
  const ext = path.extname(filename);
  const base = path.basename(filename, ext) || 'download';
  let candidate = path.join(dir, `${base}${ext}`);
  let i = 1;
  while (fs.existsSync(candidate)) {
    candidate = path.join(dir, `${base} (${i})${ext}`);
    i += 1;
  }
  return candidate;
}

function stamp() {
  const d = new Date();
  const pad = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}${pad(d.getMonth() + 1)}${pad(d.getDate())}-${pad(d.getHours())}${pad(d.getMinutes())}${pad(d.getSeconds())}`;
}

/** Cheap host check used by deep links and window-open handling. */
function safeExternal(url) {
  try {
    const u = new URL(url);
    return u.protocol === 'https:' || u.protocol === 'http:' || u.protocol === 'mailto:';
  } catch {
    return false;
  }
}

module.exports = {
  debug,
  debounce,
  clamp,
  isTikTokUrl,
  isTikTokSiteUrl,
  isAuthUrl,
  normalizeUrl,
  semverGt,
  formatBytes,
  uniquePath,
  stamp,
  safeExternal,
};
