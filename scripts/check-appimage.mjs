import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const compressionNames = new Map([
  [1, 'gzip'],
  [2, 'lzma'],
  [3, 'lzo'],
  [4, 'xz'],
  [5, 'lz4'],
  [6, 'zstd'],
]);
const catalogSafe = new Set([1, 6]);

function findSquashfs(buffer) {
  const magic = Buffer.from('hsqs');
  let position = 0;
  while ((position = buffer.indexOf(magic, position)) !== -1) {
    const offset = position;
    position += magic.length;
    if (offset + 96 > buffer.length) continue;
    const blockSize = buffer.readUInt32LE(offset + 12);
    const compression = buffer.readUInt16LE(offset + 20);
    const major = buffer.readUInt16LE(offset + 28);
    const minor = buffer.readUInt16LE(offset + 30);
    const powerOfTwo = blockSize >= 4096 && blockSize <= 1048576 && (blockSize & (blockSize - 1)) === 0;
    if (powerOfTwo && compressionNames.has(compression) && major === 4 && minor === 0) {
      return { offset, blockSize, compression };
    }
  }
  return null;
}

const input = process.argv[2];
if (!input) {
  console.error('usage: node scripts/check-appimage.mjs <AppImage>');
  process.exit(2);
}

const file = path.resolve(root, input);
if (!fs.existsSync(file)) {
  console.error(`[appimage-check] not found: ${file}`);
  process.exit(2);
}

const superblock = findSquashfs(fs.readFileSync(file));
if (!superblock) {
  console.error(`[appimage-check] no SquashFS superblock found in ${path.basename(file)}`);
  process.exit(1);
}

const compression = compressionNames.get(superblock.compression);
console.log(
  `[appimage-check] ${path.basename(file)}: SquashFS at ${superblock.offset}, ` +
    `block size ${superblock.blockSize}, compression ${compression}`,
);

if (!catalogSafe.has(superblock.compression)) {
  console.error(
    `[appimage-check] ${compression} is not readable by the appimage.github.io catalog runtime; use gzip or zstd`,
  );
  process.exit(1);
}

console.log('[appimage-check] compression is catalog-compatible');
