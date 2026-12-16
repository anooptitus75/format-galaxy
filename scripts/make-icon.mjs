// Build PNG and ICO icon files from build/icon.svg.
import sharp from 'sharp';
import fs from 'node:fs';
import path from 'node:path';

const root = path.resolve(import.meta.dirname, '..');
const buildDir = path.join(root, 'build');
const svg = path.join(buildDir, 'icon.svg');
const sizes = [16, 24, 32, 48, 64, 128, 256];

const pngs = [];
for (const size of sizes) {
  const buf = await sharp(svg, { density: Math.max(72, Math.round((72 * size) / 96)) })
    .resize(size, size)
    .png()
    .toBuffer();
  pngs.push({ size, buf });
}

// Large PNG for previews and other platforms.
const big = await sharp(svg).resize(512, 512).png().toBuffer();
fs.writeFileSync(path.join(buildDir, 'icon.png'), big);

// ICO container with PNG-compressed entries (Windows Vista and newer).
const header = Buffer.alloc(6);
header.writeUInt16LE(0, 0);
header.writeUInt16LE(1, 2);
header.writeUInt16LE(pngs.length, 4);
const entries = [];
let offset = 6 + pngs.length * 16;
for (const { size, buf } of pngs) {
  const e = Buffer.alloc(16);
  e.writeUInt8(size >= 256 ? 0 : size, 0);
  e.writeUInt8(size >= 256 ? 0 : size, 1);
  e.writeUInt8(0, 2);
  e.writeUInt8(0, 3);
  e.writeUInt16LE(1, 4);
  e.writeUInt16LE(32, 6);
  e.writeUInt32LE(buf.length, 8);
  e.writeUInt32LE(offset, 12);
  entries.push(e);
  offset += buf.length;
}
const ico = Buffer.concat([header, ...entries, ...pngs.map((p) => p.buf)]);
fs.writeFileSync(path.join(buildDir, 'icon.ico'), ico);

// Copy the vector for the web favicon.
fs.mkdirSync(path.join(root, 'public'), { recursive: true });
fs.copyFileSync(svg, path.join(root, 'public', 'icon.svg'));

console.log('icon.ico', ico.length, 'bytes; icon.png', big.length, 'bytes');
