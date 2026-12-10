// Node ESM · generates the app, tray and badge icons. No dependencies.
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/* ------------------------------------------------------------------ png */

const CRC_TABLE = (() => {
  const table = new Uint32Array(256);
  for (let n = 0; n < 256; n += 1) {
    let c = n;
    for (let k = 0; k < 8; k += 1) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    table[n] = c >>> 0;
  }
  return table;
})();

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) crc = CRC_TABLE[(crc ^ byte) & 0xff] ^ (crc >>> 8);
  return (crc ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const length = Buffer.alloc(4);
  length.writeUInt32BE(data.length, 0);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body), 0);
  return Buffer.concat([length, body, crc]);
}

function encodePng(width, height, rgba) {
  const stride = width * 4;
  const raw = Buffer.alloc((stride + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (stride + 1)] = 0;
    rgba.copy(raw, y * (stride + 1) + 1, y * stride, (y + 1) * stride);
  }

  const header = Buffer.alloc(13);
  header.writeUInt32BE(width, 0);
  header.writeUInt32BE(height, 4);
  header[8] = 8;
  header[9] = 6;
  header[10] = 0;
  header[11] = 0;
  header[12] = 0;

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', header),
    chunk('IDAT', zlib.deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* --------------------------------------------------------------- shapes */

function inRoundRect(x, y, x0, y0, x1, y1, r) {
  const dx = Math.max(x0 + r - x, 0, x - (x1 - r));
  const dy = Math.max(y0 + r - y, 0, y - (y1 - r));
  return dx * dx + dy * dy <= r * r;
}

function inTriangle(px, py, ax, ay, bx, by, cx, cy) {
  const d1 = (px - bx) * (ay - by) - (ax - bx) * (py - by);
  const d2 = (px - cx) * (by - cy) - (bx - cx) * (py - cy);
  const d3 = (px - ax) * (cy - ay) - (cx - ax) * (py - ay);
  const hasNeg = d1 < 0 || d2 < 0 || d3 < 0;
  const hasPos = d1 > 0 || d2 > 0 || d3 > 0;
  return !(hasNeg && hasPos);
}

const BG = [11, 11, 14];
const RING = [44, 44, 54];
const CYAN = [37, 244, 238];
const RED = [254, 44, 85];
const WHITE = [255, 255, 255];

const LAYERS = [
  { color: RING, test: (x, y) => inRoundRect(x, y, 0.012, 0.012, 0.988, 0.988, 0.215) },
  { color: BG, test: (x, y) => inRoundRect(x, y, 0.022, 0.022, 0.978, 0.978, 0.207) },
  { color: CYAN, test: (x, y) => inRoundRect(x, y, 0.196, 0.212, 0.748, 0.744, 0.105) },
  { color: RED, test: (x, y) => inRoundRect(x, y, 0.252, 0.256, 0.804, 0.788, 0.105) },
  { color: WHITE, test: (x, y) => inRoundRect(x, y, 0.224, 0.234, 0.776, 0.766, 0.105) },
  { color: BG, test: (x, y) => inTriangle(x, y, 0.452, 0.386, 0.452, 0.614, 0.638, 0.5) },
];

const BADGE_LAYERS = [
  { color: [255, 255, 255], test: (x, y) => (x - 0.5) ** 2 + (y - 0.5) ** 2 <= 0.48 ** 2 },
  { color: RED, test: (x, y) => (x - 0.5) ** 2 + (y - 0.5) ** 2 <= 0.4 ** 2 },
];

function sample(layers, x, y) {
  for (let i = layers.length - 1; i >= 0; i -= 1) {
    if (layers[i].test(x, y)) return layers[i].color;
  }
  return null;
}

function render(size, layers, samples = 3) {
  const out = Buffer.alloc(size * size * 4);
  const step = 1 / (size * samples);

  for (let py = 0; py < size; py += 1) {
    for (let px = 0; px < size; px += 1) {
      let rs = 0;
      let gs = 0;
      let bs = 0;
      let hits = 0;

      for (let sy = 0; sy < samples; sy += 1) {
        for (let sx = 0; sx < samples; sx += 1) {
          const u = px / size + (sx + 0.5) * step;
          const v = py / size + (sy + 0.5) * step;
          const color = sample(layers, u, v);
          if (!color) continue;
          rs += color[0];
          gs += color[1];
          bs += color[2];
          hits += 1;
        }
      }

      const index = (py * size + px) * 4;
      if (hits > 0) {
        out[index] = Math.round(rs / hits);
        out[index + 1] = Math.round(gs / hits);
        out[index + 2] = Math.round(bs / hits);
        out[index + 3] = Math.round((hits / (samples * samples)) * 255);
      }
    }
  }

  return out;
}

/* ------------------------------------------------------------------ ico */

function encodeIco(entries) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(entries.length, 4);

  let offset = 6 + entries.length * 16;
  const directory = [];
  for (const { size, png } of entries) {
    const entry = Buffer.alloc(16);
    entry[0] = size >= 256 ? 0 : size;
    entry[1] = size >= 256 ? 0 : size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(png.length, 8);
    entry.writeUInt32LE(offset, 12);
    directory.push(entry);
    offset += png.length;
  }

  return Buffer.concat([header, ...directory, ...entries.map((entry) => entry.png)]);
}

/* ----------------------------------------------------------------- main */

function save(relative, buffer) {
  const target = path.join(ROOT, relative);
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.writeFileSync(target, buffer);
  console.log(`${relative.padEnd(30)} ${(buffer.length / 1024).toFixed(1)} KB`);
}

const icon512 = encodePng(512, 512, render(512, LAYERS, 3));
save('build/icon.png', icon512);
save('src/assets/icon.png', icon512);

const icoSizes = [16, 24, 32, 48, 64, 128, 256];
const icoEntries = icoSizes.map((size) => ({
  size,
  png: encodePng(size, size, render(size, LAYERS, 4)),
}));
save('build/icon.ico', encodeIco(icoEntries));

save('src/assets/tray.png', encodePng(32, 32, render(32, LAYERS, 5)));
save('src/assets/tray@2x.png', encodePng(64, 64, render(64, LAYERS, 4)));
save('src/assets/badge.png', encodePng(32, 32, render(32, BADGE_LAYERS, 5)));

console.log('icons done');
