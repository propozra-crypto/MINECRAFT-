#!/usr/bin/env node
/**
 * PocketCraft 3D – app icon generator.
 *
 * Renders a pixel-art isometric grass block on a rounded sky gradient with pure Node.js
 * (no native deps): the design is drawn at 64×64 and upscaled with nearest-neighbour so
 * every output stays crisp. Writes:
 *   resources/icon.png                      1024×1024 (store / splash source)
 *   resources/android/mipmap-{density}/ic_launcher{,_round,_foreground}.png  legacy + adaptive launcher icons
 *   public/icon-512.png, public/icon-192.png, public/favicon.png
 */
import { deflateSync } from 'node:zlib';
import { mkdirSync, writeFileSync } from 'node:fs';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';

const ROOT = join(dirname(fileURLToPath(import.meta.url)), '..');
const BASE = 64;

/* ---------------- Minimal PNG encoder ---------------- */
const CRC_TABLE = new Uint32Array(256).map((_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});
function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const td = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(td));
  return Buffer.concat([len, td, crc]);
}
function encodePNG(width, height, rgba) {
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // RGBA
  ihdr[10] = 0;
  ihdr[11] = 0;
  ihdr[12] = 0;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

/* ---------------- Pixel art ---------------- */
function hash(x, y, s = 0) {
  let h = (x * 374761393 + y * 668265263 + s * 1442695041) | 0;
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  return ((h ^ (h >>> 16)) >>> 0) / 4294967296;
}
const clamp = (v) => Math.max(0, Math.min(255, Math.round(v)));

/**
 * Draw the icon into a BASE×BASE RGBA buffer.
 * @param {boolean} withBackground  false → transparent background (adaptive foreground)
 * @param {number} scale            cube scale relative to the canvas
 */
function draw(withBackground, scale = 1) {
  const img = Buffer.alloc(BASE * BASE * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= BASE || y >= BASE) return;
    const i = (y * BASE + x) * 4;
    img[i] = clamp(r);
    img[i + 1] = clamp(g);
    img[i + 2] = clamp(b);
    img[i + 3] = a;
  };

  // Background: rounded square with a sky gradient and subtle pixel clouds
  if (withBackground) {
    const R = 14;
    for (let y = 0; y < BASE; y++) {
      for (let x = 0; x < BASE; x++) {
        const cx = Math.max(R - x, 0, x - (BASE - 1 - R));
        const cy = Math.max(R - y, 0, y - (BASE - 1 - R));
        if (cx * cx + cy * cy > R * R) continue;
        const t = y / BASE;
        let r = 120 - t * 60;
        let g = 190 - t * 70;
        let b = 255 - t * 40;
        const n = hash(x, y, 7);
        if (y < 26 && n > 0.985) {
          r = g = b = 250; // tiny clouds/stars
        }
        set(x, y, r, g, b);
      }
    }
  }

  // Isometric cube: half-width S, face height H
  const S = 24 * scale;
  const H = 24 * scale;
  const ox = 32;
  const oy = 34 + 2 * scale;
  const GRASS = [94, 170, 58];
  const DIRT = [132, 92, 58];
  for (let y = 0; y < BASE; y++) {
    for (let x = 0; x < BASE; x++) {
      const px = x + 0.5 - ox;
      const py = y + 0.5 - oy;
      // Top face: rhombus centred at (0, -H/2)
      const ty = py + H / 2;
      if (Math.abs(px) / S + Math.abs(ty) / (S / 2) <= 1) {
        const a = (px / S + (ty + S / 2) / (S / 2)) / 2;
        const b = ((ty + S / 2) / (S / 2) - px / S) / 2;
        const u = Math.floor(a * 16);
        const v = Math.floor(b * 16);
        const n = (hash(u, v, 1) - 0.5) * 36;
        set(x, y, GRASS[0] + n + 10, GRASS[1] + n + 14, GRASS[2] + n);
        continue;
      }
      // Left face
      if (px >= -S && px < 0) {
        // Left edge of the top rhombus runs from (-S, -H/2) to (0, 0)
        const yTop = (px + S) * 0.5 - H / 2;
        if (py >= yTop && py < yTop + H) {
          const u = Math.floor(((px + S) / S) * 16);
          const v = Math.floor(((py - yTop) / H) * 16);
          const n = (hash(u, v, 2) - 0.5) * 30;
          const grassDepth = 2 + (u % 3 === 0 ? 1 : 0) + (u % 5 === 0 ? 1 : 0);
          if (v < grassDepth) set(x, y, GRASS[0] * 0.8 + n, GRASS[1] * 0.8 + n, GRASS[2] * 0.8 + n);
          else set(x, y, DIRT[0] * 0.82 + n, DIRT[1] * 0.82 + n, DIRT[2] * 0.82 + n);
          continue;
        }
      }
      // Right face
      if (px >= 0 && px < S) {
        const yTop = -px * 0.5;
        if (py >= yTop && py < yTop + H) {
          const u = Math.floor((px / S) * 16);
          const v = Math.floor(((py - yTop) / H) * 16);
          const n = (hash(u, v, 3) - 0.5) * 30;
          const grassDepth = 2 + (u % 4 === 0 ? 1 : 0) + (u % 7 === 0 ? 1 : 0);
          if (v < grassDepth) set(x, y, GRASS[0] * 0.62 + n, GRASS[1] * 0.62 + n, GRASS[2] * 0.62 + n);
          else set(x, y, DIRT[0] * 0.6 + n, DIRT[1] * 0.6 + n, DIRT[2] * 0.6 + n);
          continue;
        }
      }
    }
  }
  // Diamond sparkle in the top-right corner (brand accent)
  if (withBackground) {
    const dx = 50;
    const dy = 13;
    const D = [
      [0, 0, 110, 235, 235],
      [-1, 0, 110, 235, 235],
      [1, 0, 110, 235, 235],
      [0, -1, 170, 255, 255],
      [0, 1, 60, 190, 190],
      [-2, 0, 255, 255, 255],
      [2, 0, 60, 190, 190],
      [0, -2, 255, 255, 255],
      [0, 2, 60, 190, 190],
    ];
    for (const [x, y, r, g, b] of D) set(dx + x, dy + y, r, g, b);
  }
  return img;
}

function upscale(src, size) {
  const out = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    const sy = Math.floor((y * BASE) / size);
    for (let x = 0; x < size; x++) {
      const sx = Math.floor((x * BASE) / size);
      src.copy(out, (y * size + x) * 4, (sy * BASE + sx) * 4, (sy * BASE + sx) * 4 + 4);
    }
  }
  return out;
}

function write(rel, buf) {
  const file = join(ROOT, rel);
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, buf);
  console.log('wrote', rel);
}

const full = draw(true, 1);
const foreground = draw(false, 0.62);

write('resources/icon.png', encodePNG(1024, 1024, upscale(full, 1024)));
write('public/icon-512.png', encodePNG(512, 512, upscale(full, 512)));
write('public/icon-192.png', encodePNG(192, 192, upscale(full, 192)));
write('public/favicon.png', encodePNG(64, 64, full));

const DENSITIES = { mdpi: 48, hdpi: 72, xhdpi: 96, xxhdpi: 144, xxxhdpi: 192 };
for (const [density, size] of Object.entries(DENSITIES)) {
  const png = encodePNG(size, size, upscale(full, size));
  write(`resources/android/mipmap-${density}/ic_launcher.png`, png);
  write(`resources/android/mipmap-${density}/ic_launcher_round.png`, png);
  const fgSize = Math.round(size * 2.25); // 108dp adaptive canvas vs 48dp legacy
  write(`resources/android/mipmap-${density}/ic_launcher_foreground.png`, encodePNG(fgSize, fgSize, upscale(foreground, fgSize)));
}
write(
  'resources/android/values/ic_launcher_background.xml',
  Buffer.from('<?xml version="1.0" encoding="utf-8"?>\n<resources>\n    <color name="ic_launcher_background">#5AA0E6</color>\n</resources>\n'),
);
