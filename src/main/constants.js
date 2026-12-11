'use strict';

const path = require('node:path');

const ROOT = path.join(__dirname, '..', '..');

const APP_ID = 'io.github.5eventeam.tiktoklyte';
const APP_NAME = 'TikTok Lyte';

const PARTITION = 'persist:tiktok';

const TOPBAR_HEIGHT = 46;

const HOME_URL = 'https://www.tiktok.com/foryou';

const ASSETS = {
  icon: path.join(ROOT, 'src', 'assets', 'icon.png'),
  tray: path.join(ROOT, 'src', 'assets', 'tray.png'),
  badge: path.join(ROOT, 'src', 'assets', 'badge.png'),
};

const PRELOAD = path.join(ROOT, 'src', 'preload', 'bridge.js');
const ADBLOCK_PRELOAD = path.join(ROOT, 'src', 'preload', 'adblock.js');
const MINI_PRELOAD = path.join(ROOT, 'src', 'preload', 'mini.js');
const SHELL_HTML = path.join(ROOT, 'src', 'renderer', 'index.html');
const SETTINGS_HTML = path.join(ROOT, 'src', 'renderer', 'settings.html');
const MINI_HTML = path.join(ROOT, 'src', 'renderer', 'mini.html');

const DESTINATIONS = [
  { id: 'foryou', label: 'For You', url: HOME_URL },
  { id: 'following', label: 'Following', url: 'https://www.tiktok.com/following' },
  { id: 'explore', label: 'Explore', url: 'https://www.tiktok.com/explore' },
  { id: 'live', label: 'LIVE', url: 'https://www.tiktok.com/live' },
  { id: 'upload', label: 'Upload', url: 'https://www.tiktok.com/tiktokstudio/upload' },
  { id: 'messages', label: 'Messages', url: 'https://www.tiktok.com/messages' },
  { id: 'profile', label: 'Profile', url: null },
];

const DEFAULT_SETTINGS = {
  schema: 2,
  zoom: 0,
  alwaysOnTop: false,
  closeToTray: true,
  launchAtLogin: false,
  keepAwake: true,
  mediaKeys: true,
  pauseBackgroundTabs: true,
  miniCompactCss: true,
  adblock: true,
  hiddenElements: [],
  summonShortcut: 'Control+Alt+T',
  downloadDir: '',
  clipboard: 'ask',
  update: {
    feedUrl: 'https://github.com/5evenTeam/tiktok-desktop/releases/latest/download/',
    auto: true,
    intervalHours: 4,
  },
  sync: {
    enabled: true,
    manifestUrl: 'https://5eventeam.github.io/tiktok-desktop/compat.json',
    intervalMinutes: 30,
    epoch: 0,
  },
  session: {
    tabs: null,
    activeIndex: 0,
    profileUrl: null,
  },
  window: {
    width: 1440,
    height: 900,
    x: null,
    y: null,
    maximized: false,
  },
};

module.exports = {
  ROOT,
  APP_ID,
  APP_NAME,
  PARTITION,
  TOPBAR_HEIGHT,
  HOME_URL,
  ASSETS,
  PRELOAD,
  ADBLOCK_PRELOAD,
  MINI_PRELOAD,
  SHELL_HTML,
  SETTINGS_HTML,
  MINI_HTML,
  DESTINATIONS,
  DEFAULT_SETTINGS,
};
