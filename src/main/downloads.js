'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { app, net, shell: electronShell } = require('electron');
const { uniquePath, formatBytes, stamp } = require('./util');

/**
 * Two download paths:
 *  1. Native `will-download` (file anchors, blob exports).
 *  2. Streamed fetch through the session (direct MP4 URLs that need referer).
 */
class Downloader {
  constructor({ ses, settings, notify }) {
    this.ses = ses;
    this.settings = settings;
    this.notify = notify;
    this.items = new Map();
    this.attached = false;
  }

  attach() {
    if (this.attached) return;
    this.attached = true;
    this.ses.on('will-download', (_event, item) => {
      const dir = this.dir();
      const target = uniquePath(dir, item.getFilename() || `tiktok-${stamp()}.mp4`);
      item.setSavePath(target);
      const key = `${Date.now()}-${Math.random()}`;
      this.items.set(key, item);

      let last = 0;
      this.notify(`Saving ${path.basename(target)}`, { progress: 0 });
      item.on('updated', (event, state) => {
        if (state !== 'progressing') return;
        const now = Date.now();
        if (now - last < 400) return;
        last = now;
        const total = item.getTotalBytes();
        const received = item.getReceivedBytes();
        this.notify(`Saving ${path.basename(target)}`, {
          progress: total ? received / total : null,
          detail: `${formatBytes(received)}${total ? ` / ${formatBytes(total)}` : ''}`,
        });
      });
      item.once('done', (event, state) => {
        this.items.delete(key);
        if (state === 'completed') {
          this.notify(`Saved ${path.basename(target)}`, { action: { label: 'Open folder', path: dir }, timeout: 8000 });
        } else {
          this.notify(`Download ${state}`);
        }
      });
    });
  }

  dir() {
    const configured = this.settings.get().downloadDir;
    const dir = configured || path.join(app.getPath('downloads'), 'TikTok Desktop');
    fs.mkdirSync(dir, { recursive: true });
    return dir;
  }

  openFolder() {
    return electronShell.openPath(this.dir());
  }

  /**
   * Stream a direct media URL to disk with the session cookie jar and a TikTok
   * referer. Needed for CDN URLs that 403 without context headers.
   */
  saveUrl(url, { referer = 'https://www.tiktok.com/', filename = null } = {}) {
    if (!/^https?:/i.test(url)) {
      this.notify('This video is streamed from a blob and cannot be saved directly.');
      return;
    }

    const dir = this.dir();
    const guessed = filename || `tiktok-${stamp()}.mp4`;
    const target = uniquePath(dir, guessed);
    this.notify(`Saving ${path.basename(target)}`, { progress: 0 });

    let request;
    try {
      request = net.request({
        url,
        method: 'GET',
        session: this.ses,
        useSessionCookies: true,
        redirect: 'follow',
      });
    } catch (error) {
      this.notify(`Download failed: ${error.message}`);
      return;
    }

    request.setHeader('Referer', referer);
    request.setHeader('Origin', 'https://www.tiktok.com');
    const agent = this.ses.getUserAgent();
    if (agent) request.setHeader('User-Agent', agent);
    request.setHeader('Accept', '*/*');

    request.on('response', (response) => {
      if (response.statusCode >= 400) {
        this.notify(`Download failed (HTTP ${response.statusCode})`);
        response.resume();
        return;
      }

      const total = Number(response.headers['content-length'] || 0);
      const out = fs.createWriteStream(target);
      let received = 0;
      let last = 0;
      let failed = false;

      const fail = (message) => {
        if (failed) return;
        failed = true;
        out.destroy();
        fs.rm(target, { force: true }, () => {});
        this.notify(message);
      };

      response.on('data', (chunk) => {
        if (failed) return;
        received += chunk.length;
        if (!out.write(chunk)) {
          response.pause();
          out.once('drain', () => response.resume());
        }
        const now = Date.now();
        if (now - last > 400) {
          last = now;
          this.notify(`Saving ${path.basename(target)}`, {
            progress: total ? received / total : null,
            detail: `${formatBytes(received)}${total ? ` / ${formatBytes(total)}` : ''}`,
          });
        }
      });

      response.on('end', () => {
        if (failed) return;
        out.end(() => {
          this.notify(`Saved ${path.basename(target)}`, {
            action: { label: 'Open folder', path: dir },
            timeout: 8000,
          });
        });
      });

      response.on('error', (error) => fail(`Download failed: ${error.message}`));
      out.on('error', (error) => fail(`Could not write file: ${error.message}`));
    });

    request.on('error', (error) => this.notify(`Download failed: ${error.message}`));
    request.end();
  }
}

module.exports = Downloader;
