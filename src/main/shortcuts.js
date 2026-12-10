'use strict';

/**
 * Keyboard map shared by every webContents in the app. Returns true when the
 * chord was consumed. `before-input-event` catches keys inside TikTok itself,
 * so shortcuts work while the feed has focus.
 */
function createShortcutHandler(ctx) {
  const modKey = process.platform === 'darwin' ? 'meta' : 'control';

  return (input) => {
    if (!input || input.type !== 'keyDown') return false;

    const mod = modKey === 'meta' ? input.meta : input.control;
    const key = input.key;
    const lower = key.length === 1 ? key.toLowerCase() : key;
    const shift = input.shift;
    const alt = input.alt;

    if (mod && shift && !alt && lower === 't') {
      ctx.reopenClosed();
      return true;
    }
    if (mod && !shift && !alt && lower === 't') {
      ctx.newTabMenu();
      return true;
    }
    if (mod && !shift && !alt && lower === 'w') {
      ctx.closeTab();
      return true;
    }
    if (mod && !shift && !alt && lower === 'l') {
      ctx.focusAddress();
      return true;
    }
    if (mod && !shift && !alt && lower === 'r') {
      ctx.reload(false);
      return true;
    }
    if (mod && shift && !alt && lower === 'r') {
      ctx.reload(true);
      return true;
    }
    if (mod && !shift && !alt && lower === 'f') {
      ctx.find();
      return true;
    }
    if (mod && !shift && !alt && lower === 'm') {
      ctx.mini();
      return true;
    }
    if (mod && !shift && !alt && lower === ',') {
      ctx.settings();
      return true;
    }
    if (mod && !shift && !alt && (lower === '0')) {
      ctx.setZoom(0);
      return true;
    }
    if (mod && !shift && !alt && (lower === '=' || lower === '+')) {
      ctx.zoomBy(1);
      return true;
    }
    if (mod && !shift && !alt && (lower === '-' || lower === '_')) {
      ctx.zoomBy(-1);
      return true;
    }
    if (mod && shift && !alt && lower === 'd') {
      ctx.downloadVideo();
      return true;
    }
    if (mod && !shift && !alt && /^[1-9]$/.test(lower)) {
      ctx.activateIndex(Number(lower) - 1);
      return true;
    }
    if (mod && key === 'Tab') {
      ctx.cycle(shift ? -1 : 1);
      return true;
    }
    if (mod && (key === 'PageDown' || key === 'PageUp')) {
      ctx.cycle(key === 'PageDown' ? 1 : -1);
      return true;
    }
    if (alt && key === 'ArrowLeft') {
      ctx.back();
      return true;
    }
    if (alt && key === 'ArrowRight') {
      ctx.forward();
      return true;
    }
    if (key === 'F5' || (mod && shift && key === 'F5')) {
      ctx.reload(shift);
      return true;
    }
    if (key === 'F11') {
      ctx.fullscreen();
      return true;
    }
    if (key === 'F12' || (mod && shift && lower === 'i')) {
      ctx.devtools();
      return true;
    }
    if (key === 'Escape' && ctx.isFindOpen()) {
      ctx.closeFind();
      return true;
    }
    if (mod && shift && !alt && lower === 'm') {
      ctx.mini();
      return true;
    }

    return false;
  };
}

module.exports = { createShortcutHandler };
