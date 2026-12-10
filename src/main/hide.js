'use strict';

/**
 * Persistent element hiding for the live site.
 *
 * TikTok's DOM is a moving target, so a rule is stored as a plain CSS selector
 * scoped to the origin and re-injected into every new document. The selector
 * picker prefers stable hooks (data-e2e, id, data-testid, aria-label) before
 * falling back to a tag:nth-of-type chain.
 */

const MAX_RULES = 300;
const MAX_SELECTOR = 500;

/**
 * Built-in cleanup for TikTok's "Get App" / "Open app" / "Download app"
 * buttons. They carry no stable id or data-e2e, so the sweep matches the
 * visible label inside the top bar and hides the tooltip wrapper. A short
 * MutationObserver catches React re-renders without scanning the whole feed.
 */
const APP_BUTTON_SCRIPT = `(() => {
  const label = /^(get|open|download)\\s+(the\\s+)?(tiktok\\s+)?app$|^get\\s+tiktok$/i;
  const sweep = () => {
    for (const button of document.querySelectorAll('#top-right-action-bar button, #app-header button')) {
      if (!label.test((button.innerText || '').trim())) continue;
      const holder = button.closest('.TUXTooltip-reference') || button;
      if (holder.style.display !== 'none') holder.style.setProperty('display', 'none', 'important');
    }
  };
  sweep();
  if (window.__ttdAppSweep) return;
  window.__ttdAppSweep = true;
  const observer = new MutationObserver(sweep);
  observer.observe(document.documentElement, { childList: true, subtree: true });
  setTimeout(() => observer.disconnect(), 20000);
})()`;

function originOf(url) {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin;
  } catch {
    return null;
  }
}

function isHttpOrigin(origin) {
  return typeof origin === 'string' && /^https?:\/\/[^/]+$/i.test(origin);
}

function cleanLabel(value) {
  return String(value || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 60);
}

class ElementHider {
  constructor({ settings, targets }) {
    this.settings = settings;
    this.targets = targets;
    this.keys = new WeakMap();
  }

  /** Valid rules, in storage order. Malformed entries are ignored. */
  entries() {
    const list = this.settings.get().hiddenElements;
    if (!Array.isArray(list)) return [];
    return list.filter(
      (entry) =>
        entry &&
        typeof entry.selector === 'string' &&
        entry.selector.length > 0 &&
        entry.selector.length <= MAX_SELECTOR &&
        isHttpOrigin(entry.origin),
    );
  }

  rulesFor(origin) {
    const seen = new Set();
    return this.entries().filter((entry) => {
      if (entry.origin !== origin || seen.has(entry.selector)) return false;
      seen.add(entry.selector);
      return true;
    });
  }

  cssFor(origin) {
    return this.rulesFor(origin)
      .map((entry) => `${entry.selector} { display: none !important; }`)
      .join('\n');
  }

  /** Replace the stylesheet for this document's origin, if any. */
  async apply(webContents) {
    if (!webContents || webContents.isDestroyed()) return;
    const previous = this.keys.get(webContents);
    if (previous) {
      this.keys.delete(webContents);
      try {
        await webContents.removeInsertedCSS(previous);
      } catch {
        /* navigation already dropped it */
      }
    }

    let origin = null;
    try {
      origin = originOf(webContents.getURL());
    } catch {
      return;
    }
    if (!origin) return;

    try {
      await webContents.executeJavaScript(APP_BUTTON_SCRIPT, true);
    } catch (error) {
      console.warn('[hide] app-button sweep failed:', error.message);
    }

    const css = this.cssFor(origin);
    if (!css) return;

    try {
      const key = await webContents.insertCSS(css, { cssOrigin: 'user' });
      this.keys.set(webContents, key);
    } catch (error) {
      console.warn('[hide] inject failed:', error.message);
    }
  }

  async reapply() {
    const targets = this.targets ? this.targets() : [];
    for (const wc of targets) await this.apply(wc);
  }

  /** Turn the element under the context-menu point into a persisted rule. */
  async hideAt(webContents, x, y) {
    if (!webContents || webContents.isDestroyed()) return null;
    const origin = originOf(this.#urlOf(webContents));
    if (!origin) return null;

    let found = null;
    try {
      found = await webContents.executeJavaScript(selectorScript(x, y), true);
    } catch (error) {
      console.warn('[hide] picker failed:', error.message);
      return null;
    }
    if (!found || !found.selector) return null;

    const selector = String(found.selector).slice(0, MAX_SELECTOR);
    if (!selector) return null;

    const label = cleanLabel(found.label);
    const existing = this.entries().find(
      (entry) => entry.origin === origin && entry.selector === selector,
    );
    if (existing) return { ...existing, duplicate: true };

    const next = this.entries().slice();
    next.push({ origin, selector, label });
    while (next.length > MAX_RULES) next.shift();
    this.settings.set({ hiddenElements: next });

    await this.apply(webContents);
    return { origin, selector, label };
  }

  async remove(index) {
    const list = this.entries();
    if (!Number.isInteger(index) || index < 0 || index >= list.length) return null;
    const [removed] = list.splice(index, 1);
    this.settings.set({ hiddenElements: list });
    await this.reapply();
    return removed;
  }

  async clear() {
    this.settings.set({ hiddenElements: [] });
    await this.reapply();
  }

  #urlOf(webContents) {
    try {
      return webContents.getURL();
    } catch {
      return '';
    }
  }
}

/**
 * Runs inside the page. Returns { selector, label } or null when the point is
 * empty, covers most of the viewport, or cannot be addressed unambiguously.
 */
function selectorScript(x, y) {
  return `(() => {
    const attrEscape = (value) => String(value).replace(/["\\\\]/g, (c) => '\\\\' + c);
    const el = document.elementFromPoint(${Number(x) || 0}, ${Number(y) || 0});
    if (!el || el === document.body || el === document.documentElement) return null;

    const rect = el.getBoundingClientRect();
    if (rect.width * rect.height > innerWidth * innerHeight * 0.5) return null;

    let selector = '';
    const unique = (candidate) => {
      try {
        return document.querySelectorAll(candidate).length === 1 ? candidate : '';
      } catch {
        return '';
      }
    };

    const e2e = el.getAttribute('data-e2e');
    const testid = el.getAttribute('data-testid');
    const aria = el.getAttribute('aria-label');

    if (e2e && e2e.length < 80) selector = unique('[data-e2e="' + attrEscape(e2e) + '"]');
    if (!selector && el.id) selector = unique('#' + CSS.escape(el.id));
    if (!selector && testid && testid.length < 80) selector = unique('[data-testid="' + attrEscape(testid) + '"]');
    if (!selector && aria && aria.length < 60) selector = unique('[aria-label="' + attrEscape(aria) + '"]');

    if (!selector) {
      const parts = [];
      let node = el;
      for (let depth = 0; node && node.nodeType === 1 && node !== document.documentElement && depth < 6; depth += 1) {
        let index = 1;
        for (const sibling of node.parentElement ? node.parentElement.children : []) {
          if (sibling === node) break;
          if (sibling.tagName === node.tagName) index += 1;
        }
        parts.unshift(node.tagName.toLowerCase() + ':nth-of-type(' + index + ')');
        node = node.parentElement;
        if (!node || node === document.body) break;
      }
      selector = parts.join(' > ');
      if (!selector) return null;
      if (!unique(selector)) return null;
    }

    const label = (el.getAttribute('aria-label') || el.getAttribute('title') || el.innerText || el.tagName || '')
      .replace(/\\s+/g, ' ')
      .trim()
      .slice(0, 60);
    return { selector, label };
  })()`;
}

module.exports = { ElementHider, originOf, selectorScript, APP_BUTTON_SCRIPT };
