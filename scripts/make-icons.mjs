/**
 * Draws the ShotCoach app icons as PNG files (no extra packages needed).
 *
 *   public/icons/icon-192.png           rounded square  (Android, browsers)
 *   public/icons/icon-512.png           rounded square  (Android splash, stores)
 *   public/icons/icon-maskable-512.png  full square     (Android adaptive icons)
 *   public/icons/apple-touch-icon.png   full square 180 (iPhone home screen)
 *
 * Same design as public/icon.svg: black tile, white ring, orange dot.
 * Run: node scripts/make-icons.mjs
 */

import fs from "node:fs";
import path from "node:path";
import zlib from "node:zlib";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const outDir = path.join(root, "public", "icons");
fs.mkdirSync(outDir, { recursive: true });

const BLACK = [0, 0, 0];
const WHITE = [255, 255, 255];
const ORANGE = [0xff, 0x8a, 0x1f];
const SAMPLES = 4; // 4×4 supersampling for smooth edges

/** Colour of one point in the 64×64 design, or null if transparent. */
function designColor(x, y, rounded) {
  // Tile (rounded corners: rx = 14)
  if (rounded) {
    const r = 14;
    const cx = Math.min(Math.max(x, r), 64 - r);
    const cy = Math.min(Math.max(y, r), 64 - r);
    if ((x - cx) ** 2 + (y - cy) ** 2 > r * r) return null;
  }
  const d = Math.hypot(x - 32, y - 32);
  if (d <= 8.5) return ORANGE; // dot
  if (Math.abs(d - 20) <= 2.25) return WHITE; // ring, stroke-width 4.5
  return BLACK;
}

function render(size, rounded) {
  const px = Buffer.alloc(size * size * 4);
  for (let y = 0; y < size; y++) {
    for (let x = 0; x < size; x++) {
      let r = 0, g = 0, b = 0, a = 0;
      for (let sy = 0; sy < SAMPLES; sy++) {
        for (let sx = 0; sx < SAMPLES; sx++) {
          const dx = ((x + (sx + 0.5) / SAMPLES) / size) * 64;
          const dy = ((y + (sy + 0.5) / SAMPLES) / size) * 64;
          const c = designColor(dx, dy, rounded);
          if (c) {
            r += c[0];
            g += c[1];
            b += c[2];
            a += 1;
          }
        }
      }
      const i = (y * size + x) * 4;
      const n = SAMPLES * SAMPLES;
      px[i] = a ? Math.round(r / a) : 0;
      px[i + 1] = a ? Math.round(g / a) : 0;
      px[i + 2] = a ? Math.round(b / a) : 0;
      px[i + 3] = Math.round((a / n) * 255);
    }
  }
  return encodePng(size, size, px);
}

// --- Minimal PNG encoder (RGBA, 8-bit) --------------------------------------

const CRC_TABLE = Array.from({ length: 256 }, (_, n) => {
  let c = n;
  for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  return c >>> 0;
});

function crc32(buf) {
  let c = 0xffffffff;
  for (const byte of buf) c = CRC_TABLE[(c ^ byte) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, "ascii"), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(width, height, rgba) {
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0);
  ihdr.writeUInt32BE(height, 4);
  ihdr[8] = 8; // bit depth
  ihdr[9] = 6; // colour type RGBA
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0; // filter: none
    rgba.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk("IHDR", ihdr),
    chunk("IDAT", zlib.deflateSync(raw, { level: 9 })),
    chunk("IEND", Buffer.alloc(0)),
  ]);
}

const icons = [
  ["icon-192.png", 192, true],
  ["icon-512.png", 512, true],
  ["icon-maskable-512.png", 512, false],
  ["apple-touch-icon.png", 180, false],
];

for (const [name, size, rounded] of icons) {
  fs.writeFileSync(path.join(outDir, name), render(size, rounded));
  console.log(`wrote public/icons/${name} (${size}×${size})`);
}
