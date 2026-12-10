'use strict';

const { net, app } = require('electron');
const { semverGt } = require('./util');

/**
 * TikTok ships new frontend bundles constantly. The shell loads the live site,
 * so upstream changes arrive on reload. This remote manifest is the lever that
 * forces that reload across installs, purges stale caches, and can flag a
 * minimum shell version when the site changes in a breaking way.
 *
 * compat.json:
 * {
 *   "epoch": 4,
 *   "reload": true,
 *   "purgeServiceWorkers": false,
 *   "message": "TikTok shipped a new player",
 *   "minShell": "1.2.0"
 * }
 */
class Sync {
  constructor({ settings, ses, tabs, notify }) {
    this.settings = settings;
    this.ses = ses;
    this.tabs = tabs;
    this.notify = notify;
    this.timer = null;
    this.initialTimer = null;
    this.etag = null;
    this.busy = false;
  }

  start() {
    this.schedule();
    if (!this.settings.get().sync.enabled) return;
    this.initialTimer = setTimeout(() => {
      this.initialTimer = null;
      this.check().catch(() => {});
    }, 8000);
  }

  reconfigure() {
    this.schedule();
  }

  schedule() {
    if (this.timer) clearInterval(this.timer);
    this.timer = null;
    if (!this.settings.get().sync.enabled) return;
    const minutes = Math.max(5, Number(this.settings.get().sync.intervalMinutes) || 30);
    this.timer = setInterval(() => this.check().catch(() => {}), minutes * 60 * 1000);
    if (this.timer.unref) this.timer.unref();
  }

  async check({ manual = false } = {}) {
    const config = this.settings.get().sync;
    if (!config.enabled && !manual) return { state: 'disabled' };
    if (!config.manifestUrl) return { state: 'error', message: 'No manifest URL configured.' };
    if (this.busy) return { state: 'busy', message: 'Sync already running.' };

    this.busy = true;
    try {
      const headers = { 'Cache-Control': 'no-cache' };
      if (this.etag) headers['If-None-Match'] = this.etag;

      const response = await net.fetch(config.manifestUrl, {
        headers,
        cache: 'no-store',
        signal: AbortSignal.timeout(8000),
      });

      if (response.status === 304) {
        return { state: 'current', message: 'Sync manifest unchanged.' };
      }
      if (!response.ok) {
        return { state: 'error', message: `Manifest HTTP ${response.status}` };
      }

      this.etag = response.headers.get('etag') || this.etag;
      const manifest = await response.json();
      return await this.#apply(manifest, { manual });
    } catch (error) {
      const result = { state: 'error', message: error?.name === 'TimeoutError' ? 'Sync timed out.' : error?.message || 'Sync failed.' };
      if (manual) this.notify(result.message);
      return result;
    } finally {
      this.busy = false;
    }
  }

  async #apply(manifest, { manual }) {
    const previous = Number(this.settings.get().sync.epoch) || 0;
    const epoch = Number(manifest?.epoch) || 0;
    const minShell = manifest?.minShell;

    if (minShell && semverGt(minShell, app.getVersion())) {
      this.notify(`TikTok Desktop ${minShell}+ required by the current site build. Update the app.`);
      return { state: 'outdated', message: `Shell ${minShell}+ required.` };
    }

    if (epoch <= previous) {
      return { state: 'current', message: 'Already synced with the latest manifest.' };
    }

    this.settings.setQuiet({ sync: { epoch } });

    if (manifest.purgeServiceWorkers) {
      try {
        await this.ses.clearStorageData({ storages: ['serviceworkers', 'cachestorage'] });
      } catch {
        /* best effort */
      }
    }

    if (manifest.reload !== false) {
      try {
        await this.ses.clearCache();
      } catch {
        /* best effort */
      }
      this.tabs.reloadAll({ hard: true });
    }

    const message = manifest.message || `Synced TikTok build ${epoch}.`;
    this.notify(message);
    return { state: 'updated', message, epoch };
  }

  stop() {
    if (this.timer) clearInterval(this.timer);
    if (this.initialTimer) clearTimeout(this.initialTimer);
    this.timer = null;
    this.initialTimer = null;
  }
}

module.exports = Sync;
