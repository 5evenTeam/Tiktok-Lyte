'use strict';

const { app } = require('electron');
const { autoUpdater } = require('electron-updater');

class Updater {
  constructor({ settings, onStatus }) {
    this.settings = settings;
    this.onStatus = onStatus;
    this.timer = null;
    this.readyVersion = null;
    this.busy = false;
    this.lastResult = null;
    this.initialized = false;
    this.portable = Boolean(process.env.PORTABLE_EXECUTABLE_DIR || process.env.PORTABLE_EXECUTABLE_FILE);
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;

    if (!app.isPackaged) {
      this.lastResult = { state: 'dev', message: 'Updates are disabled in a development build.' };
      return;
    }

    if (this.portable) {
      this.lastResult = {
        state: 'manual',
        message: 'Portable build: download the current portable exe to update.',
      };
      return;
    }

    autoUpdater.autoDownload = true;
    autoUpdater.autoInstallOnAppQuit = true;
    autoUpdater.allowPrerelease = false;
    autoUpdater.logger = {
      info: (...args) => console.log('[updater]', ...args),
      warn: (...args) => console.warn('[updater]', ...args),
      error: (...args) => console.error('[updater]', ...args),
      debug: () => {},
    };

    autoUpdater.on('checking-for-update', () => this.#emit({ state: 'checking', message: 'Checking for updates\u2026' }));
    autoUpdater.on('update-available', (info) => {
      this.#emit({ state: 'available', message: `Downloading v${info.version}\u2026`, version: info.version });
    });
    autoUpdater.on('update-not-available', (info) => {
      this.#emit({ state: 'latest', message: `Up to date (v${info.version || app.getVersion()}).` });
    });
    autoUpdater.on('download-progress', (progress) => {
      this.#emit({
        state: 'downloading',
        message: `Downloading update ${Math.round(progress.percent)}%`,
        percent: progress.percent,
      });
    });
    autoUpdater.on('update-downloaded', (info) => {
      this.readyVersion = info.version;
      this.#emit({
        state: 'ready',
        message: `v${info.version} ready. Restart to install.`,
        version: info.version,
        action: 'install',
      });
    });
    autoUpdater.on('error', (error) => {
      this.#emit({ state: 'error', message: error?.message || 'Update check failed.' });
    });

    this.configure();
    this.schedule();
    if (this.settings.get().update.auto) {
      setTimeout(() => this.check().catch(() => {}), 12000);
    }
  }

  configure() {
    if (!app.isPackaged) return;
    const url = this.settings.get().update.feedUrl;
    if (!url) return;
    try {
      autoUpdater.setFeedURL({ provider: 'generic', url });
    } catch (error) {
      console.warn('[updater] feed', error.message);
    }
    this.schedule();
  }

  schedule() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!app.isPackaged || !this.settings.get().update.auto) return;
    const hours = Math.max(1, Number(this.settings.get().update.intervalHours) || 4);
    this.timer = setInterval(() => this.check().catch(() => {}), hours * 3600 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  async check({ manual = false } = {}) {
    if (!app.isPackaged) {
      const result = { state: 'dev', message: 'Updates are disabled in a development build.' };
      this.lastResult = result;
      return result;
    }
    if (this.portable) {
      const result = {
        state: 'manual',
        message: 'Portable build: download the current portable exe to update.',
      };
      this.lastResult = result;
      return result;
    }
    if (this.busy) return this.lastResult || { state: 'checking', message: 'Check already running.' };

    this.busy = true;
    try {
      await autoUpdater.checkForUpdates();
      const result = { state: 'started', message: 'Checking for updates\u2026' };
      this.lastResult = result;
      if (manual) return result;
      return result;
    } catch (error) {
      const result = { state: 'error', message: error?.message || 'Update check failed.' };
      this.lastResult = result;
      this.#emit(result);
      return result;
    } finally {
      setTimeout(() => {
        this.busy = false;
      }, 1500);
    }
  }

  install() {
    if (!this.readyVersion) return false;
    setImmediate(() => autoUpdater.quitAndInstall(false, true));
    return true;
  }

  #emit(payload) {
    this.lastResult = payload;
    try {
      this.onStatus(payload);
    } catch {}
  }
}

module.exports = Updater;
