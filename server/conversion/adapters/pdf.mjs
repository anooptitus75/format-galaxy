// PDF adapter: render pages, extract text/tables/images, detect scanned PDFs,
// OCR with Tesseract.js, page ranges, DPI, password errors, and conversions to
// documents, spreadsheets, presentations and structured data.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import sharp from 'sharp';
import XLSX from 'xlsx';
import { createRequire } from 'node:module';
import { pathToFileURL } from 'node:url';
import {
  blocksToDocx,
  blocksToOdt,
  blocksToRtf,
  blocksToEpub,
  blocksToHtml,
  blocksToMarkdown,
  blocksToText,
} from '../docmodel.mjs';
import { throwIfAborted } from '../util/exec.mjs';

// Use the same pdf.js build that pdf-to-img renders with (nested copy), so text
// extraction and rendering never load two conflicting pdf.js versions.
let pdfjsLibPromise = null;
async function loadPdfjs() {
  if (!pdfjsLibPromise) {
    pdfjsLibPromise = (async () => {
      const req = createRequire(import.meta.url);
      const pdfToImgDir = path.resolve(path.dirname(req.resolve('pdf-to-img')), '..');
      const pdfjsDir = path.join(pdfToImgDir, 'node_modules', 'pdfjs-dist');
      const lib = await import(pathToFileURL(path.join(pdfjsDir, 'legacy', 'build', 'pdf.mjs')).href);
      const fonts = path.join(pdfjsDir, 'standard_fonts').split(path.sep).join('/') + '/';
      return { lib, fonts };
    })();
  }
  return pdfjsLibPromise;
}

function friendlyPdfError(e) {
  const name = e?.name || '';
  const msg = String(e?.message || e);
  if (name === 'PasswordException' || /password/i.test(msg)) {
    return new Error('This PDF is password protected. Enter the password in the options, or remove the password first.');
  }
  if (name === 'InvalidPDFException' || /invalid pdf/i.test(msg)) {
    return new Error('The file is not a valid PDF document.');
  }
  return new Error(msg || 'PDF processing failed');
}

export function parsePageRange(spec, total) {
  if (spec === undefined || spec === null || String(spec).trim() === '' || String(spec).trim() === 'all') return null;
  const set = new Set();
  for (const part of String(spec).split(/[,\s]+/)) {
    const p = part.trim();
    if (!p) continue;
    const m = /^(\d+)\s*-\s*(\d+)$/.exec(p);
    if (m) {
      for (let i = Number(m[1]); i <= Number(m[2]); i++) if (i >= 1 && i <= total) set.add(i);
    } else if (/^\d+$/.test(p)) {
      const n = Number(p);
      if (n >= 1 && n <= total) set.add(n);
    } else {
      throw new Error(`Invalid page range "${spec}". Use numbers like 1,3-5.`);
    }
  }
  if (!set.size) throw new Error(`Page range "${spec}" selects no page. The PDF has ${total} pages.`);
  return set;
}

function dpiToScale(options) {
  const dpi = Number(options.dpi) || 150;
  if (!Number.isFinite(dpi) || dpi < 36 || dpi > 600) throw new Error('DPI must be between 36 and 600.');
  return dpi / 72;
}

async function renderPages(ctx, { scale, format = 'png' } = {}) {
  const { pdf } = await import('pdf-to-img');
  let doc;
  try {
    doc = await pdf(fs.readFileSync(ctx.inputPath), { scale, format, password: ctx.options.password ? String(ctx.options.password) : undefined });
  } catch (e) {
    throw friendlyPdfError(e);
  }
  try {
    const total = doc.length;
    const selected = parsePageRange(ctx.options.pages, total);
    const pages = [];
    for (let i = 1; i <= total; i++) {
      throwIfAborted(ctx.signal);
      if (selected && !selected.has(i)) continue;
      let buf;
      try {
        buf = await doc.getPage(i);
      } catch (e) {
        throw friendlyPdfError(e);
      }
      pages.push({ page: i, buf: Buffer.from(buf) });
      ctx.onProgress((i / total) * 100);
    }
    if (!pages.length) throw new Error('No pages were selected for rendering.');
    return { pages, total };
  } finally {
    await doc.destroy?.().catch(() => {});
  }
}

// ───────────────────────────── PDF text/table/image extraction ─────────────────────────────
function median(nums) {
  if (!nums.length) return 0;
  const s = [...nums].sort((a, b) => a - b);
  return s[Math.floor(s.length / 2)];
}

function itemsToLines(items, pageHeight) {
  const clean = items
    .filter((it) => it.str && it.str.trim())
    .map((it) => ({
      str: it.str.replace(/\s+/g, ' '),
      x: it.transform[4],
      y: pageHeight - it.transform[5], // top-down distance
      w: it.width || 0,
      h: it.height || 10,
    }));
  clean.sort((a, b) => a.y - b.y || a.x - b.x);
  const lines = [];
  for (const it of clean) {
    const tol = Math.max(2, it.h * 0.45);
    let line = lines.find((l) => Math.abs(l.y - it.y) <= tol);
    if (!line) {
      line = { y: it.y, h: it.h, items: [] };
      lines.push(line);
    }
    line.items.push(it);
    line.h = Math.max(line.h, it.h);
  }
  lines.sort((a, b) => a.y - b.y);
  for (const line of lines) {
    line.items.sort((a, b) => a.x - b.x);
    line.text = line.items.map((i) => i.str).join(' ').replace(/\s+/g, ' ').trim();
    // Split the line into cell segments on large horizontal gaps.
    const segments = [];
    let cur = null;
    for (const it of line.items) {
      const gapThresh = Math.max(7, line.h * 0.9);
      if (!cur || it.x - (cur.x + cur.w) > gapThresh) {
        cur = { text: it.str.trim(), x: it.x, w: it.w };
        segments.push(cur);
      } else {
        cur.text += (cur.text ? ' ' : '') + it.str.trim();
        cur.w = it.x + it.w - cur.x;
      }
    }
    line.segments = segments.map((s) => ({ text: s.text.replace(/\s+/g, ' ').trim(), x: s.x })).filter((s) => s.text);
  }
  return lines;
}

function detectTables(lines) {
  // A table is a run of >=2 lines with >=2 aligned cell segments.
  const tables = [];
  let i = 0;
  const isTableLine = (l) => l.segments.length >= 2;
  while (i < lines.length) {
    if (!isTableLine(lines[i])) {
      i++;
      continue;
    }
    const start = i;
    const base = lines[i];
    let j = i + 1;
    const colCount = base.segments.length;
    while (j < lines.length && isTableLine(lines[j]) && lines[j].segments.length === colCount) {
      const ok = lines[j].segments.every((s, k) => Math.abs(s.x - base.segments[k].x) <= 28);
      if (!ok) break;
      j++;
    }
    const run = lines.slice(start, j);
    if (run.length >= 2) {
      tables.push({
        startLine: start,
        endLine: j - 1,
        rows: run.map((l) => l.segments.map((s) => s.text)),
      });
      i = j;
    } else i++;
  }
  return tables;
}

function linesToBlocks(lines) {
  const tables = detectTables(lines);
  const inTable = new Set();
  for (const t of tables) for (let k = t.startLine; k <= t.endLine; k++) inTable.add(k);

  const bodyHeights = lines.filter((_, idx) => !inTable.has(idx)).map((l) => l.h);
  const medH = median(bodyHeights) || 10;
  const blocks = [];
  let tableIdx = 0;
  let paraText = null;
  let paraLastY = null;
  let paraH = medH;

  const flushPara = () => {
    if (paraText && paraText.trim()) blocks.push({ type: 'paragraph', text: paraText.trim() });
    paraText = null;
    paraLastY = null;
  };

  for (let i = 0; i < lines.length; i++) {
    const t = tables[tableIdx];
    if (t && i === t.startLine) {
      flushPara();
      blocks.push({ type: 'table', rows: t.rows, header: true });
      tableIdx++;
      i = t.endLine;
      continue;
    }
    if (inTable.has(i)) continue;
    const line = lines[i];
    if (!line.text) continue;
    const isHeading = line.h >= medH * 1.28 && line.text.length <= 140;
    if (isHeading) {
      flushPara();
      const level = line.h >= medH * 1.9 ? 1 : line.h >= medH * 1.5 ? 2 : 3;
      blocks.push({ type: 'heading', level, text: line.text });
      continue;
    }
    // merge wrapped paragraph lines
    if (paraText && paraLastY !== null && line.y - paraLastY <= Math.max(paraH, line.h) * 1.7 && Math.abs(line.h - paraH) <= 2.5) {
      paraText += (paraText.endsWith('-') ? '' : ' ') + line.text;
    } else {
      flushPara();
      paraText = line.text;
      paraH = line.h;
    }
    paraLastY = line.y;
  }
  flushPara();
  return blocks;
}

async function extractImagesFromPage(page, pdfjsLib) {
  const out = [];
  try {
    const ops = await page.getOperatorList();
    const OPS = pdfjsLib.OPS;
    const names = [];
    const inline = [];
    for (let i = 0; i < ops.fnArray.length; i++) {
      const fn = ops.fnArray[i];
      if (fn === OPS.paintImageXObject || fn === OPS.paintImageXObjectRepeat) {
        names.push(ops.argsArray[i][0]);
      } else if (fn === OPS.paintInlineImageXObject) {
        inline.push(ops.argsArray[i][0]);
      }
    }
    let canvasMod = null;
    try {
      canvasMod = await import('@napi-rs/canvas');
    } catch {
      return out;
    }
    const convert = (img) => {
      if (!img || !img.width || !img.height) return null;
      if (img.width < 16 || img.height < 16) return null;
      if (img.width * img.height > 25_000_000) return null;
      const { width, height, kind, data } = img;
      if (kind !== 2 && kind !== 3) return null;
      try {
        const rgba = new Uint8ClampedArray(width * height * 4);
        if (kind === 3) {
          rgba.set(data.subarray(0, Math.min(data.length, rgba.length)));
        } else {
          for (let p = 0, j = 0; p < width * height; p++) {
            rgba[j++] = data[p * 3];
            rgba[j++] = data[p * 3 + 1];
            rgba[j++] = data[p * 3 + 2];
            rgba[j++] = 255;
          }
        }
        const canvas = canvasMod.createCanvas(width, height);
        const c2d = canvas.getContext('2d');
        c2d.putImageData(new canvasMod.ImageData(rgba, width, height), 0, 0);
        return { data: canvas.toBuffer('image/png'), mime: 'image/png' };
      } catch {
        return null;
      }
    };
    const seen = new Set();
    for (const name of names) {
      if (seen.has(name)) continue;
      seen.add(name);
      let img;
      try {
        img = page.objs.has?.(name) ? page.objs.get(name) : await new Promise((res) => page.objs.get(name, res));
      } catch {
        img = null;
      }
      const conv = convert(img);
      if (conv) out.push(conv);
      if (out.length >= 12) break;
    }
    for (const img of inline) {
      const conv = convert(img);
      if (conv) out.push(conv);
      if (out.length >= 12) break;
    }
  } catch {
    /* image extraction is best effort */
  }
  return out;
}

let ocrWorkerPromise = null;
async function getOcrWorker() {
  if (!ocrWorkerPromise) {
    const cachePath = path.join(os.tmpdir(), 'format-galaxy-ocr');
    fs.mkdirSync(cachePath, { recursive: true });
    ocrWorkerPromise = import('tesseract.js').then(async ({ createWorker }) => createWorker('eng', 1, { cachePath, logger: () => {} }));
  }
  return ocrWorkerPromise;
}

async function ocrBuffer(pngBuf) {
  const worker = await getOcrWorker();
  const { data } = await worker.recognize(pngBuf);
  return String(data?.text || '').replace(/\n{3,}/g, '\n\n').trim();
}

export async function terminateOcr() {
  if (!ocrWorkerPromise) return;
  try {
    const w = await ocrWorkerPromise;
    await w.terminate();
  } catch {
    /* ignore */
  }
  ocrWorkerPromise = null;
}

/** Extract structured PDF content: per-page text, lines, tables, images and OCR. */
async function extractPdf(ctx, { needImages = false } = {}) {
  const options = ctx.options || {};
  const { lib: pdfjs, fonts } = await loadPdfjs();
  let loadingTask;
  let doc;
  try {
    loadingTask = pdfjs.getDocument({
      data: new Uint8Array(fs.readFileSync(ctx.inputPath)),
      password: options.password ? String(options.password) : undefined,
      disableFontFace: true,
      useSystemFonts: false,
      standardFontDataUrl: fonts,
      verbosity: 0,
    });
    doc = await loadingTask.promise;
  } catch (e) {
    throw friendlyPdfError(e);
  }
  try {
    const total = doc.numPages;
    const selected = parsePageRange(options.pages, total);
    const ocrMode = options.ocr === 'off' ? 'off' : options.ocr === 'on' ? 'on' : 'auto';
    const pages = [];
    let ocrUsed = false;
    let scannedPages = 0;
    let scanned = false;
    let renderDoc = null;
    const ensureRenderer = async () => {
      if (renderDoc) return renderDoc;
      const { pdf } = await import('pdf-to-img');
      renderDoc = await pdf(fs.readFileSync(ctx.inputPath), { scale: dpiToScale({ dpi: options.dpi || 150 }), password: options.password ? String(options.password) : undefined });
      return renderDoc;
    };

    for (let p = 1; p <= total; p++) {
      throwIfAborted(ctx.signal);
      if (selected && !selected.has(p)) continue;
      const page = await doc.getPage(p);
      const viewport = page.getViewport({ scale: 1 });
      const tc = await page.getTextContent();
      const lines = itemsToLines(tc.items, viewport.height);
      const pageText = lines.map((l) => l.text).join('\n').trim();
      const tables = detectTables(lines).map((t) => t.rows);
      let text = pageText;
      let pageScanned = pageText.replace(/\s/g, '').length < 20;
      if (ocrMode === 'on' || (ocrMode === 'auto' && pageScanned)) {
        try {
          const renderer = await ensureRenderer();
          const png = Buffer.from(await renderer.getPage(p));
          const ocrText = await ocrBuffer(png);
          if (ocrText.trim()) {
            if (pageScanned || ocrMode === 'on') {
              text = pageText ? `${pageText}\n\n${ocrText}` : ocrText;
              ocrUsed = true;
              scannedPages++;
              ctx.notes.push(`Page ${p} was scanned or image-based; text was read with OCR (Tesseract).`);
            }
          } else if (ocrMode === 'on') {
            ctx.notes.push(`OCR found no text on page ${p}.`);
          }
        } catch (e) {
          if (ocrMode === 'on') throw new Error(`OCR failed on page ${p}: ${e.message}`);
          ctx.notes.push(`OCR was not applied on page ${p}: ${e.message}`);
        }
      }
      if (pageScanned) scanned = true;
      const images = needImages ? await extractImagesFromPage(page, pdfjs) : [];
      pages.push({
        page: p,
        width: Math.round(viewport.width),
        height: Math.round(viewport.height),
        text,
        lines,
        tables,
        images,
      });
      ctx.onProgress((p / total) * 90);
      page.cleanup?.();
    }
    if (renderDoc) await renderDoc.destroy?.().catch(() => {});
    if (!pages.length) throw new Error('No pages were selected.');
    if (scanned && ocrMode === 'off') ctx.notes.push('This PDF looks scanned (image-based). Enable OCR to read its text.');
    else if (scanned && !ocrUsed && ocrMode === 'auto') ctx.notes.push('This PDF looks scanned (image-based), but OCR returned no text.');
    const meta = await doc.getMetadata().catch(() => null);
    return { total, pages, scanned, ocrUsed, scannedPages, metadata: meta?.info || {} };
  } finally {
    try {
      await loadingTask?.destroy?.();
    } catch {
      /* ignore */
    }
  }
}

/** Build document blocks from extracted pages. */
function pagesToBlocks(extracted, { withTables = true, withImages = false } = {}) {
  const blocks = [];
  extracted.pages.forEach((p, idx) => {
    if (idx > 0) blocks.push({ type: 'pagebreak' });
    // Rebuild blocks from lines (tables included), fall back to OCR text when there are no lines.
    let pageBlocks = linesToBlocks(p.lines);
    const lineTextLen = p.lines.map((l) => l.text).join('').replace(/\s/g, '').length;
    if (lineTextLen < 20 && p.text.trim()) {
      // OCR text: split into paragraphs
      const paras = p.text.split(/\n{2,}/).map((t) => t.trim()).filter(Boolean);
      pageBlocks = paras.map((t) => ({ type: 'paragraph', text: t.replace(/\n/g, ' ') }));
    } else if (p.text.trim() && lineTextLen < 20) {
      pageBlocks = [{ type: 'paragraph', text: p.text }];
    }
    if (!withTables) pageBlocks = pageBlocks.filter((b) => b.type !== 'table');
    blocks.push(...pageBlocks);
    if (withImages && p.images?.length) for (const img of p.images) blocks.push({ type: 'image', data: img.data, mime: img.mime });
  });
  return blocks;
}

function tablesFromPages(extracted) {
  const tables = [];
  for (const p of extracted.pages) {
    for (const rows of p.tables) tables.push({ page: p.page, rows });
  }
  return tables;
}

function fallbackRowsFromPages(extracted) {
  // No table structure found: use lines, split on runs of 2+ spaces or tabs.
  const rows = [];
  for (const p of extracted.pages) {
    const text = p.lines.length ? p.lines.map((l) => l.text).join('\n') : p.text;
    for (const line of text.split(/\r?\n/)) {
      const t = line.trim();
      if (!t) continue;
      const cells = t.includes('\t') ? t.split('\t') : t.split(/\s{2,}/);
      rows.push(cells.length > 1 ? cells : [t]);
    }
  }
  return rows;
}

function buildWorkbook(rowsBySheet) {
  const wb = XLSX.utils.book_new();
  for (const { name, rows } of rowsBySheet) {
    const ws = XLSX.utils.aoa_to_sheet(rows.length ? rows : [['']]);
    XLSX.utils.book_append_sheet(wb, ws, String(name).slice(0, 31));
  }
  return wb;
}

async function extractTablesForSheets(ctx) {
  const extracted = await extractPdf(ctx);
  const tables = tablesFromPages(extracted);
  if (tables.length) {
    const sheets = tables.map((t, i) => ({ name: `Table ${i + 1}`, rows: t.rows }));
    if (tables.length > 1) ctx.notes.push(`Extracted ${tables.length} tables from ${new Set(tables.map((t) => t.page)).size} page(s).`);
    return { extracted, sheets, usedFallback: false };
  }
  ctx.notes.push('No table structure was detected. Text lines were extracted into one column. Enable OCR for scanned pages.');
  return { extracted, sheets: [{ name: 'Page text', rows: fallbackRowsFromPages(extracted) }], usedFallback: true };
}

// ───────────────────────────── Handlers ─────────────────────────────
async function pdfToImages(ctx) {
  const { to, qualityProfile, options } = ctx;
  const scale = dpiToScale(options);
  const { pages, total } = await renderPages(ctx, { scale });
  if (pages.length < total) ctx.notes.push(`Page range selected ${pages.map((p) => p.page).join(', ')} of ${total} pages.`);
  ctx.onProgress(50);
  const q = qualityProfile.imageQuality;
  const isJpeg = to === 'jpg' || to === 'jpeg';
  const dpi = Number(options.dpi) || 150;

  if (to === 'tiff' && pages.length > 1) {
    const out = await sharp(pages.map((p) => p.buf), { join: { animated: true } }).tiff({ quality: q }).toBuffer();
    fs.writeFileSync(ctx.outputPath, out);
    ctx.notes.push(`All ${pages.length} pages were written as a multi-page TIFF.`);
    ctx.onProgress(100);
    return;
  }
  if (to === 'gif' && pages.length > 1) {
    const out = await sharp(pages.map((p) => p.buf), { join: { animated: true } }).gif().toBuffer();
    fs.writeFileSync(ctx.outputPath, out);
    ctx.notes.push(`All ${pages.length} pages were written as an animated GIF.`);
    ctx.onProgress(100);
    return;
  }
  if (pages.length > 1) ctx.notes.push(`Only page ${pages[0].page} was rendered for ${to.toUpperCase()}. Use TIFF to keep all pages.`);

  let pipeline = sharp(pages[0].buf, { failOn: 'none' });
  if (options.width || options.height) {
    pipeline = pipeline.resize({ width: Number(options.width) || undefined, height: Number(options.height) || undefined, fit: options.fit || 'inside' });
  }
  pipeline = pipeline.withMetadata({ density: Math.round(dpi) });
  let out;
  switch (to) {
    case 'jpg':
    case 'jpeg':
      out = await pipeline.flatten({ background: '#ffffff' }).jpeg({ quality: q, mozjpeg: true }).toBuffer();
      break;
    case 'png':
      out = await pipeline.png({ compressionLevel: 9 }).toBuffer();
      break;
    case 'webp':
      out = await pipeline.webp({ quality: q }).toBuffer();
      break;
    case 'avif':
      out = await pipeline.avif({ quality: Math.round(q * 0.65) }).toBuffer();
      break;
    case 'tiff':
      out = await pipeline.tiff({ quality: q }).toBuffer();
      break;
    case 'gif':
      out = await pipeline.gif().toBuffer();
      break;
    case 'bmp': {
      const { data, info } = await pipeline.flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      const rowSize = Math.ceil((info.width * 3) / 4) * 4;
      const buf = Buffer.alloc(54 + rowSize * info.height);
      buf.write('BM', 0);
      buf.writeUInt32LE(buf.length, 2);
      buf.writeUInt32LE(54, 10);
      buf.writeUInt32LE(40, 14);
      buf.writeInt32LE(info.width, 18);
      buf.writeInt32LE(info.height, 22);
      buf.writeUInt16LE(1, 26);
      buf.writeUInt16LE(24, 28);
      buf.writeUInt32LE(rowSize * info.height, 34);
      buf.writeInt32LE(2835, 38);
      buf.writeInt32LE(2835, 42);
      for (let y = 0; y < info.height; y++) {
        const srcRow = (info.height - 1 - y) * info.width * 3;
        const dstRow = 54 + y * rowSize;
        for (let x = 0; x < info.width; x++) {
          buf[dstRow + x * 3] = data[srcRow + x * 3 + 2];
          buf[dstRow + x * 3 + 1] = data[srcRow + x * 3 + 1];
          buf[dstRow + x * 3 + 2] = data[srcRow + x * 3];
        }
      }
      ctx.notes.push('Transparency was flattened to a white background for BMP.');
      out = buf;
      break;
    }
    case 'ico': {
      const png = await pipeline.resize({ width: 256, height: 256, fit: 'inside' }).png().toBuffer();
      const header = Buffer.alloc(6);
      header.writeUInt16LE(1, 2);
      header.writeUInt16LE(1, 4);
      const dir = Buffer.alloc(16);
      dir.writeUInt16LE(1, 4);
      dir.writeUInt16LE(32, 6);
      dir.writeUInt32LE(png.length, 8);
      dir.writeUInt32LE(22, 12);
      out = Buffer.concat([header, dir, png]);
      break;
    }
    case 'svg': {
      const png = await pipeline.png().toBuffer();
      const meta = await sharp(png).metadata();
      out = Buffer.from(
        `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${meta.width}" height="${meta.height}" viewBox="0 0 ${meta.width} ${meta.height}"><image width="${meta.width}" height="${meta.height}" xlink:href="data:image/png;base64,${png.toString('base64')}"/></svg>\n`,
      );
      ctx.notes.push('SVG output embeds a raster page image (not vector paths).');
      break;
    }
    default:
      throw new Error(`Unsupported image target ${to}`);
  }
  fs.writeFileSync(ctx.outputPath, out);
  ctx.onProgress(100);
}

async function pdfToText(ctx) {
  const extracted = await extractPdf(ctx);
  const text = extracted.pages
    .map((p, i) => (extracted.pages.length > 1 ? `--- Page ${p.page} ---\n${p.text}` : p.text))
    .join('\n\n')
    .replace(/\n{3,}/g, '\n\n')
    .trim();
  if (!text) {
    ctx.notes.push('No text could be extracted. The PDF may be scanned; enable OCR.');
    fs.writeFileSync(ctx.outputPath, ' ');
  } else fs.writeFileSync(ctx.outputPath, text + '\n', 'utf8');
  ctx.onProgress(100);
}

async function pdfToBlocksTarget(ctx, to) {
  const extracted = await extractPdf(ctx, { needImages: to === 'docx' });
  const withImages = to === 'docx';
  const blocks = pagesToBlocks(extracted, { withImages });
  if (!blocks.some((b) => b.type === 'heading' || b.type === 'paragraph' || b.type === 'list' || b.type === 'table')) {
    ctx.notes.push('No text was found in the PDF. Enable OCR for scanned pages.');
  }
  if (to === 'pdf') throw new Error('unreachable');
  if (to === 'docx') fs.writeFileSync(ctx.outputPath, blocksToDocx(blocks, ctx.base));
  else if (to === 'odt') fs.writeFileSync(ctx.outputPath, blocksToOdt(blocks));
  else if (to === 'rtf') fs.writeFileSync(ctx.outputPath, blocksToRtf(blocks));
  else if (to === 'epub') fs.writeFileSync(ctx.outputPath, blocksToEpub(blocks, ctx.base));
  else if (to === 'html') fs.writeFileSync(ctx.outputPath, blocksToHtml(blocks, ctx.base), 'utf8');
  else if (to === 'md') fs.writeFileSync(ctx.outputPath, blocksToMarkdown(blocks), 'utf8');
  else if (to === 'txt') fs.writeFileSync(ctx.outputPath, blocksToText(blocks) + '\n', 'utf8');
  else throw new Error(`Unsupported PDF document target ${to}`);
  if (withImages) {
    const imgCount = extracted.pages.reduce((a, p) => a + (p.images?.length || 0), 0);
    if (imgCount) ctx.notes.push(`Extracted ${imgCount} embedded image(s) into the DOCX.`);
  }
  ctx.onProgress(100);
}

async function pdfToSheet(ctx) {
  const { to } = ctx;
  const { sheets, usedFallback } = await extractTablesForSheets(ctx);
  if (!sheets.some((s) => s.rows.length)) ctx.notes.push('No text or table was found in the PDF.');
  if (to === 'csv' || to === 'tsv') {
    const rows = sheets[0].rows;
    const csv = rows.map((r) => r.map((c) => (to === 'tsv' ? String(c).replace(/\t/g, ' ') : /[",\n]/.test(String(c)) ? `"${String(c).replace(/"/g, '""')}"` : String(c))).join(to === 'tsv' ? '\t' : ',')).join('\n');
    fs.writeFileSync(ctx.outputPath, csv + '\n', 'utf8');
    if (sheets.length > 1) ctx.notes.push(`CSV/TSV holds the first table only. XLSX keeps all ${sheets.length} tables.`);
  } else {
    const wb = buildWorkbook(sheets);
    fs.writeFileSync(ctx.outputPath, XLSX.write(wb, { bookType: to, type: 'buffer' }));
  }
  if (usedFallback) ctx.notes.push('Table extraction fell back to text lines (one column).');
  ctx.onProgress(100);
}

async function pdfToJson(ctx) {
  const extracted = await extractPdf(ctx);
  const payload = {
    source: 'pdf',
    document: {
      pages: extracted.total,
      selectedPages: extracted.pages.map((p) => p.page),
      scanned: extracted.scanned,
      ocrUsed: extracted.ocrUsed,
      title: extracted.metadata?.Title || ctx.base,
    },
    pages: extracted.pages.map((p) => ({
      page: p.page,
      width: p.width,
      height: p.height,
      text: p.text,
      tables: p.tables.map((rows) => rows.map((cells) => Object.fromEntries(cells.map((c, i) => [`column_${i + 1}`, c])))),
    })),
  };
  fs.writeFileSync(ctx.outputPath, JSON.stringify(payload, null, 2) + '\n', 'utf8');
  ctx.onProgress(100);
}

async function pdfToPptx(ctx) {
  const scale = Math.max(1.0, Math.min(2.5, dpiToScale({ dpi: ctx.options.dpi || 110 })));
  const { pages } = await renderPages(ctx, { scale });
  const extracted = await extractPdf(ctx).catch(() => null);
  const textByPage = new Map((extracted?.pages || []).map((p) => [p.page, p.text]));
  const { default: PptxGenJS } = await import('pptxgenjs');
  const pptx = new PptxGenJS();
  pptx.layout = 'LAYOUT_WIDE';
  pptx.title = ctx.base;
  const slideW = 13.333;
  const slideH = 7.5;
  for (const p of pages) {
    const slide = pptx.addSlide();
    slide.background = { color: '0B0E13' };
    const meta = await sharp(p.buf).metadata();
    const ratio = Math.min(slideW / meta.width, slideH / meta.height);
    const w = meta.width * ratio;
    const h = meta.height * ratio;
    slide.addImage({ data: `image/png;base64,${p.buf.toString('base64')}`, x: (slideW - w) / 2, y: (slideH - h) / 2, w, h });
    const text = textByPage.get(p.page);
    if (text && slide.addNotes) slide.addNotes(text);
  }
  const data = await pptx.write({ outputType: 'nodebuffer' });
  fs.writeFileSync(ctx.outputPath, Buffer.from(data));
  ctx.notes.push('Each PDF page is one slide, placed as a page image (not editable shapes). Page text is in the speaker notes.');
  ctx.onProgress(100);
}

const adapter = {
  id: 'pdf',
  register(reg) {
    const imageTargets = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'tiff', 'avif', 'bmp', 'ico', 'svg'];
    for (const to of imageTargets) {
      reg.addEdge({
        from: 'pdf',
        to,
        engine: 'pdf.js + sharp',
        adapter: 'pdf',
        loss: to === 'svg' ? 2 : 1,
        handler: pdfToImages,
        handlerName: 'renderPages',
        supports: ['pages', 'dpi', 'password', 'width', 'height'],
        limitations: ['Single-image targets use the first selected page; TIFF/GIF keep all pages'],
      });
    }
    const docTargets = ['docx', 'odt', 'rtf', 'txt', 'html', 'md', 'epub'];
    for (const to of docTargets) {
      reg.addEdge({
        from: 'pdf',
        to,
        engine: 'pdf.js + document engine',
        adapter: 'pdf',
        loss: to === 'txt' ? 1 : 2,
        handler: (ctx) => pdfToBlocksTarget(ctx, to),
        handlerName: 'pdfToDocument',
        supports: ['pages', 'ocr', 'dpi', 'password'],
        limitations: ['Layout is rebuilt from text positions, not copied pixel-for-pixel'],
      });
    }
    for (const to of ['xlsx', 'csv', 'tsv']) {
      reg.addEdge({
        from: 'pdf',
        to,
        engine: 'pdf.js table extractor',
        adapter: 'pdf',
        loss: 2,
        handler: pdfToSheet,
        handlerName: 'extractTables',
        supports: ['pages', 'ocr', 'dpi', 'password'],
        limitations: ['Tables are detected from text alignment; complex layouts may need review'],
      });
    }
    reg.addEdge({
      from: 'pdf',
      to: 'json',
      engine: 'pdf.js',
      adapter: 'pdf',
      loss: 1,
      handler: pdfToJson,
      handlerName: 'pdfToJson',
      supports: ['pages', 'ocr', 'dpi', 'password'],
      limitations: [],
    });
    reg.addEdge({
      from: 'pdf',
      to: 'pptx',
      engine: 'pdf.js + PptxGenJS',
      adapter: 'pdf',
      loss: 2,
      handler: pdfToPptx,
      handlerName: 'pdfToSlides',
      supports: ['pages', 'dpi', 'password'],
      limitations: ['Slides contain page images, not editable shapes'],
    });
  },
};

export default adapter;
export { extractPdf, pagesToBlocks, ocrBuffer };
