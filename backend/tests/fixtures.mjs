// Test fixture factory: builds one real sample file for every supported source format.
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import sharp from 'sharp';
import PDFDocument from 'pdfkit';
import XLSX from 'xlsx';
import { zipSync, strToU8, gzipSync } from 'fflate';
import {
  blocksToDocx,
  blocksToOdt,
  blocksToRtf,
  blocksToEpub,
  blocksToHtml,
  blocksToMarkdown,
  blocksToText,
  blocksToPdf,
  slidesToPptxBuffer,
  slidesToOdpBuffer,
} from '../../server/conversion/docmodel.mjs';

function ffmpeg(args) {
  const r = spawnSync('ffmpeg', ['-y', '-hide_banner', '-loglevel', 'error', ...args], { encoding: 'utf8' });
  if (r.status !== 0) throw new Error('fixture ffmpeg failed: ' + (r.stderr || '').slice(-400));
}

function pngBuffer(w, h, color) {
  // simple 2-colour image with alpha
  return sharp({ create: { width: w, height: h, channels: 4, background: color } }).png().toBuffer();
}

function encodeBmp(width, height, rgb) {
  const rowSize = Math.ceil((width * 3) / 4) * 4;
  const buf = Buffer.alloc(54 + rowSize * height);
  buf.write('BM', 0);
  buf.writeUInt32LE(buf.length, 2);
  buf.writeUInt32LE(54, 10);
  buf.writeUInt32LE(40, 14);
  buf.writeInt32LE(width, 18);
  buf.writeInt32LE(height, 22);
  buf.writeUInt16LE(1, 26);
  buf.writeUInt16LE(24, 28);
  buf.writeUInt32LE(rowSize * height, 34);
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      const s = ((height - 1 - y) * width + x) * 3;
      const d = 54 + y * rowSize + x * 3;
      buf[d] = rgb[s + 2];
      buf[d + 1] = rgb[s + 1];
      buf[d + 2] = rgb[s];
    }
  }
  return buf;
}

function icoFromPng(png) {
  const header = Buffer.alloc(6);
  header.writeUInt16LE(1, 2);
  header.writeUInt16LE(1, 4);
  const dir = Buffer.alloc(16);
  dir.writeUInt16LE(1, 4);
  dir.writeUInt16LE(32, 6);
  dir.writeUInt32LE(png.length, 8);
  dir.writeUInt32LE(22, 12);
  return Buffer.concat([header, dir, png]);
}

function pdfBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

async function makeRichPdf() {
  const doc = new PDFDocument({ size: 'A4', margin: 50, info: { Title: 'Quarterly Report', Author: 'Format Galaxy Tests' } });
  const done = pdfBuffer(doc);
  doc.font('Helvetica-Bold').fontSize(24).fillColor('#1f3a5f').text('Quarterly Report');
  doc.moveDown(0.6);
  doc.font('Helvetica').fontSize(11).fillColor('#111111').text('This report covers the first quarter. It has two sections and a data table.');
  doc.moveDown(0.8);
  doc.font('Helvetica-Bold').fontSize(16).fillColor('#1f3a5f').text('Sales by Region');
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(11).fillColor('#111111').text('The table below lists sales for each region.');
  doc.moveDown(0.8);
  const rows = [
    ['Region', 'Units', 'Revenue'],
    ['North', '120', '4800'],
    ['South', '95', '3800'],
    ['East', '140', '5600'],
    ['West', '110', '4400'],
  ];
  for (const r of rows) {
    doc.text(r[0].padEnd(20) + r[1].padEnd(12) + r[2]);
  }
  doc.moveDown(0.8);
  const img = await pngBuffer(160, 100, '#3b82f6');
  doc.image(img, 50, doc.y, { width: 160, height: 100 });
  doc.moveDown(7);
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#1f3a5f').text('Second Page');
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(11).fillColor('#111111').text('Page two has more details about the quarter.');
  doc.addPage();
  doc.font('Helvetica-Bold').fontSize(18).fillColor('#1f3a5f').text('Appendix');
  doc.moveDown(0.5);
  doc.font('Helvetica').fontSize(11).fillColor('#111111').text('Appendix content lives on page three.');
  doc.end();
  return done;
}

async function makeScannedPdf() {
  // image-only PDF: a white page with black text drawn into a PNG
  const svg = `<svg width="600" height="160" xmlns="http://www.w3.org/2000/svg"><rect width="600" height="160" fill="#ffffff"/><text x="20" y="90" font-family="Arial, Helvetica, sans-serif" font-size="44" fill="#000000">SCANNED PAGE HELLO 2026</text></svg>`;
  const png = await sharp(Buffer.from(svg)).png().toBuffer();
  const doc = new PDFDocument({ size: [612, 792], margin: 0 });
  const done = pdfBuffer(doc);
  doc.image(png, 0, 60, { width: 612 });
  doc.end();
  return done;
}

async function makePasswordPdf() {
  const doc = new PDFDocument({ size: 'A4', margin: 50, userPassword: 'secret' });
  const done = pdfBuffer(doc);
  doc.font('Helvetica').fontSize(12).text('Protected content.');
  doc.end();
  return done;
}

export async function buildFixtures(dir) {
  fs.mkdirSync(dir, { recursive: true });
  const files = {};
  const put = (ext, buf) => {
    const p = path.join(dir, `sample.${ext}`);
    fs.writeFileSync(p, buf);
    files[ext] = p;
    return p;
  };

  // ── Images ──
  const png = await sharp({ create: { width: 240, height: 150, channels: 4, background: { r: 40, g: 120, b: 200, alpha: 0.85 } } })
    .composite([{ input: Buffer.from('<svg width="240" height="150"><circle cx="120" cy="75" r="45" fill="#f59e0b"/></svg>'), top: 0, left: 0 }])
    .png()
    .toBuffer();
  put('png', png);
  put('jpg', await sharp(png).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer());
  put('jpeg', await sharp(png).flatten({ background: '#ffffff' }).jpeg({ quality: 85 }).toBuffer());
  put('webp', await sharp(png).webp({ quality: 85 }).toBuffer());
  put('avif', await sharp(png).avif({ quality: 50 }).toBuffer());
  put('gif', await sharp([await pngBuffer(60, 40, '#ff0000'), await pngBuffer(60, 40, '#00ff00')], { join: { animated: true } }).gif().toBuffer());
  put('tiff', await sharp([png, await pngBuffer(120, 80, '#00aa88')], { join: { animated: true } }).tiff().toBuffer());
  const raw = await sharp(png).flatten({ background: '#ffffff' }).removeAlpha().raw().toBuffer({ resolveWithObject: true });
  put('bmp', encodeBmp(raw.info.width, raw.info.height, raw.data));
  put('ico', icoFromPng(await sharp(png).resize(64, 64).png().toBuffer()));
  put(
    'svg',
    Buffer.from(
      '<svg xmlns="http://www.w3.org/2000/svg" width="200" height="120" viewBox="0 0 200 120"><rect width="200" height="120" fill="#0b1a2a"/><circle cx="100" cy="60" r="40" fill="#38bdf8"/><text x="100" y="110" font-size="16" text-anchor="middle" fill="#e2e8f0">SVG SAMPLE</text></svg>',
    ),
  );
  // Optional HEIC sample (from a local copy, or downloaded when the network allows it).
  const heicSrc = path.join(dir, 'sample.heic');
  const localHeic = path.resolve('backend/tests/sample.heic');
  if (!fs.existsSync(heicSrc) && fs.existsSync(localHeic)) fs.copyFileSync(localHeic, heicSrc);
  if (!fs.existsSync(heicSrc)) {
    for (const url of HEIC_URLS) {
      try {
        const res = await fetch(url, { signal: AbortSignal.timeout(15000) });
        if (res.ok) {
          const buf = Buffer.from(await res.arrayBuffer());
          if (buf.length > 1000) {
            fs.writeFileSync(heicSrc, buf);
            break;
          }
        }
      } catch {
        /* offline: skip HEIC fixture */
      }
    }
  }
  if (fs.existsSync(heicSrc)) files.heic = heicSrc;

  // ── PDFs ──
  put('pdf', await makeRichPdf());
  fs.writeFileSync(path.join(dir, 'scanned.pdf'), await makeScannedPdf());
  fs.writeFileSync(path.join(dir, 'protected.pdf'), await makePasswordPdf());

  // ── Documents ──
  const img = { type: 'image', data: png, mime: 'image/png' };
  const blocks = [
    { type: 'heading', level: 1, text: 'Format Galaxy Sample Document' },
    { type: 'paragraph', text: 'This is a sample paragraph with enough text to test extraction and re-layout across document formats. It has two sentences.' },
    { type: 'heading', level: 2, text: 'Key Points' },
    { type: 'list', ordered: false, items: ['First point about documents', 'Second point about tables', 'Third point about images'] },
    { type: 'table', rows: [['Name', 'Value', 'Status'], ['Alpha', '100', 'Done'], ['Beta', '250', 'Open'], ['Gamma', '375', 'Open']], header: true },
    img,
  ];
  put('docx', blocksToDocx(blocks, 'Sample Document'));
  put('odt', blocksToOdt(blocks));
  put('rtf', blocksToRtf(blocks));
  put('epub', blocksToEpub(blocks, 'Sample eBook'));
  put('html', Buffer.from(blocksToHtml(blocks, 'Sample HTML'), 'utf8'));
  put('md', Buffer.from(blocksToMarkdown(blocks), 'utf8'));
  put('txt', Buffer.from(blocksToText(blocks) + '\n', 'utf8'));
  const pdfDoc = await blocksToPdf(blocks, 'Sample PDF');
  fs.writeFileSync(path.join(dir, 'doc-sample.pdf'), pdfDoc);

  // ── Spreadsheets ──
  const wb = XLSX.utils.book_new();
  const ws1 = XLSX.utils.aoa_to_sheet([
    ['Product', 'Units', 'Price', 'Total'],
    ['Widget', 10, 2.5, null],
    ['Gadget', 4, 12, null],
    ['Doohickey', 7, 5.25, null],
  ]);
  ws1.D2 = { t: 'n', f: 'B2*C2', v: 25 };
  ws1.D3 = { t: 'n', f: 'B3*C3', v: 48 };
  ws1.D4 = { t: 'n', f: 'B4*C4', v: 36.75 };
  ws1['!ref'] = 'A1:D4';
  XLSX.utils.book_append_sheet(wb, ws1, 'Sales');
  const ws2 = XLSX.utils.aoa_to_sheet([
    ['Note', 'Owner'],
    ['Q1 numbers', 'Finance'],
    ['Reviewed', 'Ops'],
  ]);
  XLSX.utils.book_append_sheet(wb, ws2, 'Notes');
  put('xlsx', XLSX.write(wb, { bookType: 'xlsx', type: 'buffer' }));
  put('xls', XLSX.write(wb, { bookType: 'xls', type: 'buffer' }));
  put('ods', XLSX.write(wb, { bookType: 'ods', type: 'buffer' }));
  put('csv', Buffer.from('Name,Qty,Price\nAlpha,2,10.5\nBeta,5,3.25\nGamma,1,99\n', 'utf8'));
  put('tsv', Buffer.from('Name\tQty\tPrice\nAlpha\t2\t10.5\nBeta\t5\t3.25\n', 'utf8'));

  // ── Presentations ──
  const slides = [
    ['Format Galaxy Deck', 'First bullet about conversions', 'Second bullet about formats'],
    ['Second Slide', 'More details here', 'And one more line'],
  ];
  put('pptx', await slidesToPptxBuffer(slides, 'Sample Deck'));
  put('odp', slidesToOdpBuffer(slides));

  // ── Audio & video (FFmpeg) ──
  const wavPath = path.join(dir, 'sample.wav');
  ffmpeg(['-f', 'lavfi', '-i', 'sine=frequency=440:duration=1.2', '-ar', '22050', '-ac', '1', wavPath]);
  files.wav = wavPath;
  const audioTargets = ['mp3', 'flac', 'aac', 'm4a', 'ogg', 'opus'];
  for (const ext of audioTargets) {
    const out = path.join(dir, `sample.${ext}`);
    const codec =
      ext === 'mp3' ? ['-c:a', 'libmp3lame', '-b:a', '128k']
      : ext === 'flac' ? ['-c:a', 'flac']
      : ext === 'aac' ? ['-c:a', 'aac', '-b:a', '128k', '-f', 'adts']
      : ext === 'm4a' ? ['-c:a', 'aac', '-b:a', '128k']
      : ext === 'ogg' ? ['-c:a', 'libvorbis', '-q:a', '3']
      : ['-c:a', 'libopus', '-b:a', '64k'];
    ffmpeg(['-i', wavPath, ...codec, out]);
    files[ext] = out;
  }
  const mp4Path = path.join(dir, 'sample-video-src.mp4');
  ffmpeg(['-f', 'lavfi', '-i', 'testsrc=size=160x120:rate=12:duration=1.2', '-f', 'lavfi', '-i', 'sine=frequency=330:duration=1.2', '-c:v', 'libx264', '-pix_fmt', 'yuv420p', '-preset', 'ultrafast', '-c:a', 'aac', '-b:a', '64k', '-shortest', mp4Path]);
  // MP4 with an embedded subtitle stream (for subtitle extraction tests)
  const srtSub = path.join(dir, 'embed.srt');
  fs.writeFileSync(srtSub, '1\n00:00:00,000 --> 00:00:01,000\nHello from subtitles\n', 'utf8');
  put('mp4', (() => {
    const out = path.join(dir, 'sample.mp4');
    ffmpeg(['-i', mp4Path, '-i', srtSub, '-c:v', 'copy', '-c:a', 'copy', '-c:s', 'mov_text', '-shortest', out]);
    return fs.readFileSync(out);
  })());
  const videoTargets = {
    mkv: ['-c:v', 'libx264', '-preset', 'ultrafast', '-c:a', 'aac'],
    mov: ['-c:v', 'libx264', '-preset', 'ultrafast', '-pix_fmt', 'yuv420p', '-c:a', 'aac'],
    avi: ['-c:v', 'mpeg4', '-q:v', '8', '-c:a', 'libmp3lame'],
    webm: ['-c:v', 'libvpx-vp9', '-deadline', 'realtime', '-cpu-used', '8', '-c:a', 'libopus'],
    wmv: ['-c:v', 'wmv2', '-q:v', '8', '-c:a', 'wmav2'],
    flv: ['-c:v', 'flv', '-q:v', '8', '-c:a', 'libmp3lame'],
  };
  for (const [ext, args] of Object.entries(videoTargets)) {
    const out = path.join(dir, `sample.${ext}`);
    ffmpeg(['-i', mp4Path, ...args, out]);
    files[ext] = out;
  }

  // ── Archives ──
  const zipBuf = zipSync({
    'readme.txt': strToU8('Archive readme file.\n'),
    'data/notes.txt': strToU8('Nested file inside the archive.\n'),
  });
  put('zip', Buffer.from(zipBuf));
  const tarPath = path.join(dir, 'sample.tar');
  // build tar using the archive engine through a tiny tar writer
  {
    const chunks = [];
    const entries = { 'readme.txt': Buffer.from('Archive readme file.\n'), 'notes.txt': Buffer.from('Second file.\n') };
    for (const [name, data] of Object.entries(entries)) {
      const header = Buffer.alloc(512);
      header.write(name, 0, 'utf8');
      header.write('0000644\0', 100, 'ascii');
      header.write('0000000\0', 108, 'ascii');
      header.write('0000000\0', 116, 'ascii');
      header.write(data.length.toString(8).padStart(11, '0') + '\0', 124, 'ascii');
      header.write(Math.floor(Date.now() / 1000).toString(8).padStart(11, '0') + '\0', 136, 'ascii');
      header.write('        ', 148, 'ascii');
      header.write('0', 156, 'ascii');
      header.write('ustar\0', 257, 'ascii');
      header.write('00', 263, 'ascii');
      let sum = 0;
      for (let i = 0; i < 512; i++) sum += header[i];
      header.write(sum.toString(8).padStart(6, '0') + '\0 ', 148, 'ascii');
      chunks.push(header, data, Buffer.alloc((512 - (data.length % 512)) % 512));
    }
    chunks.push(Buffer.alloc(1024));
    fs.writeFileSync(tarPath, Buffer.concat(chunks));
    files.tar = tarPath;
  }
  put('gz', gzipSync(fs.readFileSync(tarPath)));

  // ── Data ──
  put(
    'json',
    Buffer.from(
      JSON.stringify(
        [
          { name: 'Alpha', units: 10, price: 2.5 },
          { name: 'Beta', units: 4, price: 12 },
          { name: 'Gamma', units: 7, price: 5.25 },
        ],
        null,
        2,
      ) + '\n',
      'utf8',
    ),
  );
  put('yaml', Buffer.from('project: Format Galaxy\nversion: 1\nfeatures:\n  - images\n  - documents\n  - data\n', 'utf8'));
  put(
    'xml',
    Buffer.from('<?xml version="1.0" encoding="UTF-8"?>\n<catalog><book id="1"><title>Alpha</title><price>10</price></book><book id="2"><title>Beta</title><price>20</price></book></catalog>\n', 'utf8'),
  );

  // ── Subtitles ──
  put('srt', Buffer.from('1\n00:00:00,000 --> 00:00:01,500\nHello from SRT\n\n2\n00:00:02,000 --> 00:00:03,250\nSecond cue\n', 'utf8'));
  put('vtt', Buffer.from('WEBVTT\n\n00:00:00.000 --> 00:00:01.500\nHello from VTT\n\n00:00:02.000 --> 00:00:03.250\nSecond cue\n', 'utf8'));

  // ── Corrupt samples for negative tests ──
  fs.writeFileSync(path.join(dir, 'corrupt.png'), Buffer.from('this is not a png'));
  fs.writeFileSync(path.join(dir, 'corrupt.pdf'), Buffer.from('%PDF-1.4 broken content'));
  fs.writeFileSync(path.join(dir, 'corrupt.docx'), Buffer.from('not a zip file'));
  fs.writeFileSync(path.join(dir, 'corrupt.json'), Buffer.from('{not json'));
  fs.writeFileSync(path.join(dir, 'empty.txt'), Buffer.alloc(0));

  fs.writeFileSync(path.join(dir, 'fixtures.json'), JSON.stringify(files, null, 2));
  return files;
}

export const HEIC_URLS = [
  'https://raw.githubusercontent.com/alexcorvi/heic2any/master/demo/1.heic',
  'https://raw.githubusercontent.com/catdad-experiments/heic-convert/master/test/fixtures/1.heic',
];
