import * as THREE from 'three';
import { CATEGORY_MAP, FORMATS, type CategoryDef, type CategoryId } from '../data/formats';

type Ctx = CanvasRenderingContext2D;

interface Glyph {
  paths: string[];
  fills?: string[];
  dots?: [number, number, number][];
}

const PAGE: Glyph = {
  paths: ['M18 8 H38 L48 18 V56 H18 Z', 'M38 8 V18 H48', 'M24 31 H42', 'M24 40 H42', 'M24 49 H34'],
};

const GLYPHS: Record<CategoryId, Glyph> = {
  documents: PAGE,
  pdf: {
    paths: ['M18 8 H38 L48 18 V56 H18 Z', 'M38 8 V18 H48', 'M23 34 H43', 'M23 43 H37'],
    dots: [
      [26, 50, 2.2],
      [34, 50, 2.2],
      [42, 50, 2.2],
    ],
  },
  images: { paths: ['M10 14 H54 V50 H10 Z', 'M13 47 L26 32 L36 42 L43 35 L52 47'], dots: [[21, 24, 3.5]] },
  audio: { paths: ['M13 27 V37', 'M22 20 V44', 'M32 12 V52', 'M42 19 V45', 'M51 27 V37'] },
  video: { paths: ['M8 17 H56 V47 H8 Z', 'M27 24 L41 32 L27 40 Z'], fills: ['M27 24 L41 32 L27 40 Z'] },
  spreadsheets: { paths: ['M10 12 H54 V52 H10 Z', 'M10 26 H54', 'M10 39 H54', 'M25 12 V52', 'M39 12 V52'] },
  presentations: { paths: ['M8 10 H56 V40 H8 Z', 'M32 40 V49', 'M22 50 H42', 'M19 34 V27', 'M27 34 V21', 'M35 34 V29', 'M43 34 V18'] },
  archives: { paths: ['M12 24 H52 V54 H12 Z', 'M9 14 H55 V24 H9 Z', 'M32 14 V24', 'M25 39 H39'] },
  developer: { paths: ['M24 20 L10 32 L24 44', 'M40 20 L54 32 L40 44', 'M36 16 L28 48'] },
};

function hexA(hex: string, alpha: number): string {
  const h = hex.replace('#', '');
  const n = parseInt(h.length === 3 ? h.split('').map((c) => c + c).join('') : h, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

function roundRect(ctx: Ctx, x: number, y: number, w: number, h: number, r: number) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
}

export function drawFormatBadge(ctx: Ctx, id: string, size: number) {
  const fmt = FORMATS[id];
  if (!fmt) return;
  const cat = CATEGORY_MAP[fmt.category];
  const s = size / 256;
  ctx.save();
  ctx.scale(s, s);
  ctx.clearRect(0, 0, 256, 256);

  // outer accent halo ring
  ctx.lineWidth = 10;
  ctx.strokeStyle = hexA(cat.accent, 0.16);
  roundRect(ctx, 6, 6, 244, 244, 62);
  ctx.stroke();

  // glass body
  const grad = ctx.createLinearGradient(0, 14, 0, 242);
  grad.addColorStop(0, 'rgba(44, 52, 64, 0.97)');
  grad.addColorStop(0.5, 'rgba(21, 26, 34, 0.97)');
  grad.addColorStop(1, 'rgba(10, 13, 18, 0.98)');
  ctx.fillStyle = grad;
  roundRect(ctx, 14, 14, 228, 228, 56);
  ctx.fill();

  // accent border
  ctx.lineWidth = 2.5;
  ctx.strokeStyle = hexA(cat.accent, 0.62);
  roundRect(ctx, 14, 14, 228, 228, 56);
  ctx.stroke();

  // silver inner highlight
  ctx.lineWidth = 1.6;
  ctx.strokeStyle = 'rgba(255,255,255,0.10)';
  roundRect(ctx, 16, 16, 224, 224, 54);
  ctx.stroke();

  // glyph
  ctx.save();
  ctx.translate(88, 40);
  ctx.scale(1.25, 1.25);
  ctx.strokeStyle = cat.accent;
  ctx.fillStyle = cat.accent;
  ctx.lineWidth = 4.2;
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  const g = GLYPHS[fmt.category];
  for (const p of g.paths) {
    const path = new Path2D(p);
    if (g.fills?.includes(p)) ctx.fill(path);
    else ctx.stroke(path);
  }
  for (const [x, y, r] of g.dots || []) {
    ctx.beginPath();
    ctx.arc(x, y, r, 0, Math.PI * 2);
    ctx.fill();
  }
  ctx.restore();

  // label
  const label = fmt.label;
  const fontSize = label.length >= 4 ? 48 : 58;
  ctx.font = `700 ${fontSize}px Orbitron, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.6)';
  ctx.shadowBlur = 8;
  ctx.shadowOffsetY = 2;
  ctx.fillStyle = '#f2f7fc';
  ctx.fillText(label, 128, label.length >= 4 ? 200 : 198);
  ctx.restore();
}

function drawCategoryLabel(ctx: Ctx, cat: CategoryDef, w = 640, h = 144) {
  ctx.clearRect(0, 0, w, h);
  const text = cat.name.toUpperCase();
  const fontSize = text.length > 12 ? 38 : 44;
  ctx.font = `600 ${fontSize}px Orbitron, "Segoe UI", sans-serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.shadowColor = 'rgba(0,0,0,0.7)';
  ctx.shadowBlur = 10;
  ctx.fillStyle = '#eef4fa';
  const spaced = text.split('').join(String.fromCharCode(8202));
  ctx.fillText(spaced, w / 2, h / 2 - 6);
  ctx.shadowBlur = 0;
  // accent underline
  const lineW = 150;
  const g = ctx.createLinearGradient(w / 2 - lineW / 2, 0, w / 2 + lineW / 2, 0);
  g.addColorStop(0, hexA(cat.accent, 0));
  g.addColorStop(0.5, hexA(cat.accent, 0.95));
  g.addColorStop(1, hexA(cat.accent, 0));
  ctx.strokeStyle = g;
  ctx.lineWidth = 3;
  ctx.beginPath();
  ctx.moveTo(w / 2 - lineW / 2, h / 2 + 34);
  ctx.lineTo(w / 2 + lineW / 2, h / 2 + 34);
  ctx.stroke();
}

const formatTex = new Map<string, THREE.CanvasTexture>();
export function getFormatTexture(id: string): THREE.CanvasTexture {
  let t = formatTex.get(id);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 256;
  c.height = 256;
  const ctx = c.getContext('2d')!;
  drawFormatBadge(ctx, id, 256);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  formatTex.set(id, t);
  return t;
}

const catTex = new Map<string, THREE.CanvasTexture>();
export function getCategoryTexture(cat: CategoryDef): THREE.CanvasTexture {
  let t = catTex.get(cat.id);
  if (t) return t;
  const c = document.createElement('canvas');
  c.width = 640;
  c.height = 144;
  const ctx = c.getContext('2d')!;
  drawCategoryLabel(ctx, cat);
  t = new THREE.CanvasTexture(c);
  t.colorSpace = THREE.SRGBColorSpace;
  t.anisotropy = 4;
  t.needsUpdate = true;
  catTex.set(cat.id, t);
  return t;
}

let glowTex: THREE.CanvasTexture | null = null;
export function getGlowTexture(): THREE.CanvasTexture {
  if (glowTex) return glowTex;
  const c = document.createElement('canvas');
  c.width = 128;
  c.height = 128;
  const ctx = c.getContext('2d')!;
  const g = ctx.createRadialGradient(64, 64, 0, 64, 64, 64);
  g.addColorStop(0, 'rgba(255,255,255,1)');
  g.addColorStop(0.28, 'rgba(255,255,255,0.55)');
  g.addColorStop(0.6, 'rgba(255,255,255,0.14)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  glowTex = new THREE.CanvasTexture(c);
  glowTex.colorSpace = THREE.SRGBColorSpace;
  glowTex.needsUpdate = true;
  return glowTex;
}

export { hexA };
