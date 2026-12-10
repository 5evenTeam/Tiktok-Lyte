'use strict';

const fs = require('node:fs');
const path = require('node:path');
const { EventEmitter } = require('node:events');
const { DEFAULT_SETTINGS } = require('./constants');
const { debounce } = require('./util');

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** Merge patch into base without letting a patch mutate prototypes. */
function merge(base, patch) {
  const output = Array.isArray(base) ? base.slice() : { ...base };
  if (!isPlainObject(patch)) return output;
  for (const key of Object.keys(patch)) {
    if (key === '__proto__' || key === 'constructor' || key === 'prototype') continue;
    const value = patch[key];
    output[key] = isPlainObject(value) && isPlainObject(output[key]) ? merge(output[key], value) : value;
  }
  return output;
}

class Settings extends EventEmitter {
  constructor(file) {
    super();
    this.file = file;
    this.data = merge(DEFAULT_SETTINGS, this.#read());
    this.saveSoon = debounce(() => this.flush(), 250);
  }

  #read() {
    try {
      return JSON.parse(fs.readFileSync(this.file, 'utf8'));
    } catch {
      return {};
    }
  }

  get() {
    return this.data;
  }

  getFile() {
    return this.file;
  }

  set(patch) {
    this.data = merge(this.data, patch);
    this.saveSoon();
    this.emit('change', patch, this.data);
    return this.data;
  }

  /** Internal bookkeeping that should not trigger side effects. */
  setQuiet(patch) {
    this.data = merge(this.data, patch);
    this.saveSoon();
    return this.data;
  }

  reset() {
    this.data = merge(DEFAULT_SETTINGS, {});
    this.flush();
    this.emit('change', this.data, this.data);
    return this.data;
  }

  flush() {
    this.saveSoon.cancel();
    try {
      fs.mkdirSync(path.dirname(this.file), { recursive: true });
      const tmp = `${this.file}.tmp`;
      fs.writeFileSync(tmp, `${JSON.stringify(this.data, null, 2)}\n`, 'utf8');
      fs.renameSync(tmp, this.file);
    } catch (error) {
      console.error('[settings] save failed', error);
    }
  }
}

module.exports = Settings;
