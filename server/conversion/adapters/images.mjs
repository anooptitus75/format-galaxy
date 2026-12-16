// Image adapter: format conversion, resize, DPI, transparency/animation aware,
// multi-page TIFF, BMP/ICO/SVG output, image → PDF.
import fs from 'node:fs';
import sharp from 'sharp';
import PDFDocument from 'pdfkit';
import { IMAGE_SOURCES, IMAGE_TARGETS } from '../registry/formats.mjs';
import { throwIfAborted } from '../util/exec.mjs';

function decodeBmpToPng(buf) {
  if (buf.toString('ascii', 0, 2) !== 'BM') throw new Error('Not a valid BMP file.');
  const pixelOffset = buf.readUInt32LE(10);
  const headerSize = buf.readUInt32LE(14);
  if (headerSize < 40) throw new Error('Unsupported BMP header (OS/2 BMP is not supported).');
  const width = buf.readInt32LE(18);
  const heightRaw = buf.readInt32LE(22);
  const topDown = heightRaw < 0;
  const height = Math.abs(heightRaw);
  const bpp = buf.readUInt16LE(28);
  const compression = buf.readUInt32LE(30);
  if (width <= 0 || height <= 0 || width > 20000 || height > 20000) throw new Error('Unsupported BMP dimensions.');
  if (![24, 32].includes(bpp) || ![0, 3].includes(compression)) {
    throw new Error('Unsupported BMP variant. Only 24-bit and 32-bit uncompressed BMP files are supported.');
  }
  const bytesPerPx = bpp / 8;
  const rowSize = Math.ceil((width * bytesPerPx) / 4) * 4;
  if (pixelOffset + rowSize * height > buf.length) throw new Error('The BMP file is truncated.');
  const rgba = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const srcY = topDown ? y : height - 1 - y;
    const srcRow = pixelOffset + srcY * rowSize;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * bytesPerPx;
      const d = (y * width + x) * 4;
      rgba[d] = buf[s + 2];
      rgba[d + 1] = buf[s + 1];
      rgba[d + 2] = buf[s];
      const a = bpp === 32 ? buf[s + 3] : 255;
      if (bpp === 32 && a > 0) anyAlpha = true;
      rgba[d + 3] = a;
    }
  }
  if (bpp === 32 && !anyAlpha) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

async function decodeIcoToPng(buf) {
  if (buf.length < 6 || buf.readUInt16LE(0) !== 0 || buf.readUInt16LE(2) !== 1) throw new Error('Not a valid ICO file.');
  const count = buf.readUInt16LE(4);
  let best = null;
  for (let i = 0; i < count; i++) {
    const e = 6 + i * 16;
    if (e + 16 > buf.length) break;
    const w = buf[e] || 256;
    const h = buf[e + 1] || 256;
    const size = buf.readUInt32LE(e + 8);
    const offset = buf.readUInt32LE(e + 12);
    if (!size || offset + size > buf.length) continue;
    const data = buf.subarray(offset, offset + size);
    const isPng = data[0] === 0x89 && data[1] === 0x50;
    if (isPng) {
      if (!best || w * h > best.w * best.h || !best.png) best = { w, h, data, png: true };
    } else if (!best) best = { w, h, data, png: false };
  }
  if (!best) throw new Error('The ICO file has no images.');
  if (best.png) return Buffer.from(best.data);
  // BMP DIB inside ICO: BITMAPINFOHEADER, height is 2x image height, BGRA + AND mask.
  const dib = best.data;
  const headerSize = dib.readUInt32LE(0);
  if (headerSize < 40) throw new Error('Unsupported ICO image format.');
  const width = dib.readInt32LE(4);
  const height = Math.abs(dib.readInt32LE(8)) / 2;
  const bpp = dib.readUInt16LE(14);
  if (![24, 32].includes(bpp)) throw new Error('Unsupported ICO bitmap depth.');
  const bytesPerPx = bpp / 8;
  const rowSize = Math.ceil((width * bytesPerPx) / 4) * 4;
  const xorOffset = headerSize;
  if (width <= 0 || height <= 0 || xorOffset + rowSize * height > dib.length) throw new Error('Truncated ICO bitmap.');
  const rgba = Buffer.alloc(width * height * 4);
  let anyAlpha = false;
  for (let y = 0; y < height; y++) {
    const srcRow = xorOffset + (height - 1 - y) * rowSize;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * bytesPerPx;
      const d = (y * width + x) * 4;
      rgba[d] = dib[s + 2];
      rgba[d + 1] = dib[s + 1];
      rgba[d + 2] = dib[s];
      const a = bpp === 32 ? dib[s + 3] : 255;
      if (bpp === 32 && a > 0) anyAlpha = true;
      rgba[d + 3] = a;
    }
  }
  if (bpp === 32 && !anyAlpha) for (let i = 3; i < rgba.length; i += 4) rgba[i] = 255;
  return sharp(rgba, { raw: { width, height, channels: 4 } }).png().toBuffer();
}

async function loadInput(ctx) {
  if (ctx.from === 'heic') {
    const mod = await import('heic-convert');
    const convert = mod.default || mod;
    const out = await convert({ buffer: fs.readFileSync(ctx.inputPath), format: 'PNG', quality: 1 });
    ctx.notes.push('HEIC/HEIF decoded with libheif (pure JavaScript).');
    return Buffer.from(out);
  }
  if (ctx.from === 'bmp') return decodeBmpToPng(fs.readFileSync(ctx.inputPath));
  if (ctx.from === 'ico') return decodeIcoToPng(fs.readFileSync(ctx.inputPath));
  return ctx.inputPath;
}

function encodeBmp(width, height, rgb) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const pixelSize = rowSize * height;
  const buf = Buffer.alloc(54 + pixelSize);
  buf.write('BM', 0);
  buf.writeUInt32LE(54 + pixelSize, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(0, 30);
  buf.writeUInt32LE(pixelSize, 34);
  buf.writeInt32LE(2835, 38);
  buf.writeInt32LE(2835, 42);
  for (let y = 0; y < height; y++) {
    const srcRow = (height - 1 - y) * width * 3;
    const dstRow = 54 + y * rowSize;
    for (let x = 0; x < width; x++) {
      const s = srcRow + x * 3;
      const d = dstRow + x * 3;
      buf[d] = rgb[s + 2];
      buf[d + 1] = rgb[s + 1];
      buf[d + 2] = rgb[s];
    }
  }
  return buf;
}

function encodeIcoFromPng(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(0, 0);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const dir = Buffer.alloc(16);
  const meta = sharp(png);
  void meta;
  dir[0] = 0; // 256
  dir[1] = 0;
  dir[2] = 0;
  dir[3] = 0;
  dir.writeUInt16LE(1, 4);
  dir.writeUInt16LE(32, 6);
  dir.writeUInt32LE(png.length, 8);
  dir.writeUInt32LE(22, 12);
  return Buffer.concat([header, dir, png]);
}

function svgWrapperFromPng(png, width, height) {
  const b64 = png.toString('base64');
  return Buffer.from(
    `<?xml version="1.0" encoding="UTF-8"?>\n<svg xmlns="http://www.w3.org/2000/svg" xmlns:xlink="http://www.w3.org/1999/xlink" width="${width}" height="${height}" viewBox="0 0 ${width} ${height}"><image width="${width}" height="${height}" xlink:href="data:image/png;base64,${b64}"/></svg>\n`,
    'utf8',
  );
}

function applyResize(pipeline, options) {
  const w = Number(options.width) || undefined;
  const h = Number(options.height) || undefined;
  if (w || h) return pipeline.resize({ width: w, height: h, fit: options.fit || 'inside', withoutEnlargement: false });
  return pipeline;
}

function withDensity(pipeline, options) {
  const dpi = Number(options.dpi);
  try {
    // withMetadata() keeps EXIF/ICC/XMP where the target format allows it.
    if (Number.isFinite(dpi) && dpi >= 30 && dpi <= 1200) return pipeline.withMetadata({ density: Math.round(dpi) });
    return pipeline.withMetadata();
  } catch {
    return pipeline;
  }
}

async function imageConvert(ctx) {
  const { to, qualityProfile, options } = ctx;
  throwIfAborted(ctx.signal);
  const input = await loadInput(ctx);
  ctx.onProgress(8);

  const isJpeg = to === 'jpg' || to === 'jpeg';
  const metadata = await sharp(input, { animated: true, failOn: 'none' }).metadata();
  const pages = metadata.pages || 1;
  const animatedTarget = to === 'gif' || to === 'webp' || to === 'tiff';
  const keepAnimation = animatedTarget && pages > 1;

  if (pages > 1 && !keepAnimation) ctx.notes.push(`Animated image has ${pages} frames. The output keeps the first frame only.`);
  if (pages > 1 && keepAnimation) ctx.notes.push(`All ${pages} frames are kept (animated ${to.toUpperCase()}).`);
  const hasAlpha = !!metadata.hasAlpha;
  if (isJpeg && hasAlpha) ctx.notes.push('Transparency was flattened to a white background for JPEG.');
  if (to === 'bmp' && hasAlpha) ctx.notes.push('Transparency was flattened to a white background for BMP.');
  if (to === 'gif') ctx.notes.push('GIF uses a 256-colour palette.');
  if (to === 'svg') ctx.notes.push('SVG output embeds a raster PNG image (not vector paths).');
  if (to === 'ico') ctx.notes.push('ICO output holds one 256 px PNG icon.');

  const q = qualityProfile.imageQuality;
  ctx.onProgress(25);

  // Animated output path: read all frames and write an animated image.
  if (keepAnimation) {
    const base = sharp(input, { animated: true, failOn: 'none' });
    const resized = applyResize(base, options);
    let out;
    if (to === 'gif') out = await resized.gif({ effort: 7 }).toBuffer();
    else if (to === 'webp') out = await resized.webp({ quality: q, effort: 4 }).toBuffer();
    else out = await resized.tiff({ quality: q }).toBuffer();
    throwIfAborted(ctx.signal);
    fs.writeFileSync(ctx.outputPath, out);
    ctx.onProgress(100);
    return;
  }

  // Static path: use first frame for multi-frame sources.
  let pipeline = sharp(input, { animated: false, failOn: 'none', page: 0 });
  if (options.width || options.height) pipeline = applyResize(pipeline, options);

  let out;
  switch (to) {
    case 'jpg':
    case 'jpeg': {
      const p = pipeline.flatten({ background: '#ffffff' });
      out = await withDensity(p, options).jpeg({ quality: q, mozjpeg: true }).toBuffer();
      break;
    }
    case 'png':
      out = await withDensity(pipeline, options).png({ compressionLevel: 9 }).toBuffer();
      break;
    case 'webp':
      out = await withDensity(pipeline, options).webp({ quality: q, effort: 4 }).toBuffer();
      break;
    case 'avif':
      out = await withDensity(pipeline, options).avif({ quality: Math.round(q * 0.65), effort: 3 }).toBuffer();
      break;
    case 'tiff':
      out = await withDensity(pipeline, options).tiff({ quality: q }).toBuffer();
      break;
    case 'gif':
      out = await pipeline.gif().toBuffer();
      break;
    case 'bmp': {
      const { data, info } = await pipeline.flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
      out = encodeBmp(info.width, info.height, data);
      break;
    }
    case 'ico': {
      const png = await pipeline.resize({ width: 256, height: 256, fit: 'inside', withoutEnlargement: false }).png().toBuffer();
      out = encodeIcoFromPng(png);
      break;
    }
    case 'svg': {
      const pngRes = await pipeline.png().toBuffer({ resolveWithObject: true });
      out = svgWrapperFromPng(pngRes.data, pngRes.info.width, pngRes.info.height);
      break;
    }
    default:
      throw new Error(`Unsupported image target ${to}`);
  }
  throwIfAborted(ctx.signal);
  ctx.onProgress(85);
  fs.writeFileSync(ctx.outputPath, out);
  ctx.onProgress(100);
}

async function imageToPdf(ctx) {
  const input = await loadInput(ctx);
  ctx.onProgress(5);
  const metadata = await sharp(input, { animated: true, failOn: 'none' }).metadata();
  const pages = metadata.pages || 1;
  if (pages > 1) ctx.notes.push(`Multi-page image: all ${pages} pages were written to the PDF.`);
  const doc = new PDFDocument({ size: 'A4', margin: 0, autoFirstPage: false, info: { Title: ctx.base, Creator: 'Format Galaxy' } });
  const done = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  for (let i = 0; i < pages; i++) {
    throwIfAborted(ctx.signal);
    const png = await sharp(input, { page: i, failOn: 'none' }).png().toBuffer();
    const meta = await sharp(png).metadata();
    const pageW = 595.28;
    const pageH = 841.89;
    const margin = 24;
    const maxW = pageW - margin * 2;
    const maxH = pageH - margin * 2;
    const ratio = Math.min(maxW / meta.width, maxH / meta.height);
    const w = meta.width * ratio;
    const h = meta.height * ratio;
    doc.addPage({ size: [pageW, pageH], margin: 0 });
    doc.image(png, (pageW - w) / 2, (pageH - h) / 2, { width: w, height: h });
    ctx.onProgress(10 + ((i + 1) / pages) * 80);
  }
  doc.end();
  const buf = await done;
  throwIfAborted(ctx.signal);
  fs.writeFileSync(ctx.outputPath, buf);
  ctx.onProgress(100);
}

const adapter = {
  id: 'images',
  register(reg) {
    const sources = IMAGE_SOURCES.filter((f) => f !== 'heic');
    for (const from of sources) {
      for (const to of IMAGE_TARGETS) {
        if (from === to) continue;
        if ((from === 'jpg' && to === 'jpeg') || (from === 'jpeg' && to === 'jpg')) continue;
        const loss = to === 'svg' ? 2 : to === 'gif' ? 1 : from === to ? 0 : from === 'png' && (to === 'tiff' || to === 'webp' || to === 'avif' || to === 'ico') ? 0 : 1;
        reg.addEdge({
          from,
          to,
          engine: from === 'svg' ? 'sharp + SVG' : 'sharp',
          adapter: 'images',
          loss,
          handler: imageConvert,
          handlerName: 'convert',
          limitations: to === 'svg' ? ['Raster image embedded in SVG; no vector tracing'] : [],
        });
      }
      reg.addEdge({
        from,
        to: 'pdf',
        engine: 'pdfkit',
        adapter: 'images',
        loss: 1,
        handler: imageToPdf,
        handlerName: 'imageToPdf',
        limitations: [],
      });
    }
    // HEIC/HEIF
    for (const to of [...IMAGE_TARGETS, 'pdf']) {
      reg.addEdge({
        from: 'heic',
        to,
        engine: to === 'pdf' ? 'libheif + pdfkit' : 'libheif + sharp',
        adapter: 'images',
        loss: 1,
        handler: to === 'pdf' ? imageToPdf : imageConvert,
        handlerName: to === 'pdf' ? 'imageToPdf' : 'convert',
        limitations: ['HEIC decoding uses the pure JavaScript libheif decoder'],
      });
    }
  },
};

export default adapter;
