import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const rootDir = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const buildDir = path.join(rootDir, 'build');

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c ^= buf[i];
    for (let k = 0; k < 8; k++) {
      c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    }
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length, 0);
  const typeBuf = Buffer.from(type, 'ascii');
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(Buffer.concat([typeBuf, data])), 0);
  return Buffer.concat([len, typeBuf, data, crc]);
}

function renderBrandPng(size) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(stride * size);
  const half = (size - 1) / 2;
  const radius = size * 0.44;
  const corner = size * 0.22;

  for (let y = 0; y < size; y++) {
    const rowOff = y * stride;
    raw[rowOff] = 0;
    for (let x = 0; x < size; x++) {
      // Rounded-square sky badge
      const dx = Math.abs(x - half) - (radius - corner);
      const dy = Math.abs(y - half) - (radius - corner);
      const outDist = Math.hypot(Math.max(dx, 0), Math.max(dy, 0)) + Math.min(Math.max(dx, dy), 0) - corner;
      const badgeAlpha = Math.max(0, Math.min(1, 0.5 - outDist));
      if (badgeAlpha <= 0) continue;

      const t = (x + y) / (2 * size);
      let r = 2 + t * 12;
      let g = 132 + t * 50;
      let b = 199 + t * 35;

      // Crisp white water droplet inside badge
      const cx = half;
      const bulbY = size * 0.58;
      const dropR = size * 0.23;
      const topY = size * 0.19;
      let dropInside;
      if (y >= bulbY) {
        dropInside = 1 - Math.hypot((x - cx) / dropR, (y - bulbY) / dropR);
      } else {
        const taper = Math.max(0.001, (y - topY) / Math.max(1, bulbY - topY));
        const halfW = taper * dropR;
        const ddx = Math.abs(x - cx) / halfW;
        dropInside = (1 - ddx) * Math.min(1, (y - topY) / (size * 0.1));
      }

      if (dropInside > 0) {
        const dropCoverage = Math.min(1, dropInside * (size * 0.22));
        const hlDist = Math.hypot((x - (cx - size * 0.06)) / (size * 0.07), (y - (bulbY - size * 0.04)) / (size * 0.10));
        const hl = Math.max(0, 1 - hlDist);
        const dr = 224 + hl * 31;
        const dg = 247 + hl * 8;
        const db = 255;
        r = r * (1 - dropCoverage) + dr * dropCoverage;
        g = g * (1 - dropCoverage) + dg * dropCoverage;
        b = b * (1 - dropCoverage) + db * dropCoverage;
      }

      const off = rowOff + 1 + x * 4;
      raw[off] = Math.round(r);
      raw[off + 1] = Math.round(g);
      raw[off + 2] = Math.round(b);
      raw[off + 3] = Math.round(badgeAlpha * 255);
    }
  }

  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  const idat = zlib.deflateSync(raw);

  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    pngChunk('IHDR', ihdr),
    pngChunk('IDAT', idat),
    pngChunk('IEND', Buffer.alloc(0)),
  ]);
}

function buildIco(sizes) {
  const images = sizes.map((s) => ({ size: s, data: renderBrandPng(s) }));
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(images.length, 4);

  const dirEntries = [];
  let offset = 6 + images.length * 16;

  for (const img of images) {
    const entry = Buffer.alloc(16);
    entry[0] = img.size >= 256 ? 0 : img.size;
    entry[1] = img.size >= 256 ? 0 : img.size;
    entry[2] = 0;
    entry[3] = 0;
    entry.writeUInt16LE(1, 4);
    entry.writeUInt16LE(32, 6);
    entry.writeUInt32LE(img.data.length, 8);
    entry.writeUInt32LE(offset, 12);
    dirEntries.push(entry);
    offset += img.data.length;
  }

  return Buffer.concat([header, ...dirEntries, ...images.map((i) => i.data)]);
}

fs.mkdirSync(buildDir, { recursive: true });
fs.writeFileSync(path.join(buildDir, 'icon.ico'), buildIco([16, 24, 32, 48, 64, 128, 256]));
fs.writeFileSync(path.join(buildDir, 'icon.png'), renderBrandPng(256));
console.log('Generated build/icon.ico and build/icon.png');
