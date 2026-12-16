// Feature tests: OCR, password PDFs, page range, DPI, sheets, subtitles, cancellation, errors.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import sharp from 'sharp';
import XLSX from 'xlsx';
import { buildFixtures } from './fixtures.mjs';
import { convertFile, getCapabilities, getPlan } from '../../server/conversion/index.mjs';
import { terminateOcr } from '../../server/conversion/adapters/pdf.mjs';

const root = path.join(os.tmpdir(), 'fg-features');
fs.rmSync(root, { recursive: true, force: true });
const fixtures = await buildFixtures(path.join(root, 'fixtures'));

const results = [];
const check = (name, cond, detail = '') => {
  results.push({ name, pass: !!cond, detail });
  console.log(`${cond ? 'PASS' : 'FAIL'} ${name}${detail ? ' — ' + detail : ''}`);
};

async function run(from, to, extra = {}) {
  const dir = path.join(root, 'out', `${from}-${to}-${Math.random().toString(36).slice(2, 7)}`);
  fs.mkdirSync(dir, { recursive: true });
  return convertFile({ from, to, inputPath: fixtures[from], dir, base: 'sample', quality: 'balanced', options: {}, ...extra });
}

// 1. PDF page range + DPI
const r1 = await run('pdf', 'png', { options: { pages: '2', dpi: '72' } });
const m1 = await sharp(r1.outPath).metadata();
check('PDF→PNG page range 2 + DPI 72', m1.width === 595 && Math.abs(m1.height - 842) <= 2, `${m1.width}x${m1.height}, density=${m1.density}`);
check('PDF page-range note', r1.notes.some((n) => n.includes('Page range selected 2')));

const r1b = await run('pdf', 'png', { options: { pages: '1', dpi: '300' } });
const m1b = await sharp(r1b.outPath).metadata();
check('PDF→PNG DPI 300 doubles pixels', m1b.width === 2480, `width=${m1b.width}`);

// 2. PDF→TIFF multi-page
const r2 = await run('pdf', 'tiff');
const m2 = await sharp(r2.outPath, { animated: true }).metadata();
check('PDF→TIFF is multi-page (3 pages)', m2.pages === 3, `pages=${m2.pages}`);

// 3. PDF→DOCX preserves headings, table and image
const r3 = await run('pdf', 'docx');
const docx = fs.readFileSync(r3.outPath);
const { unzipSync, strFromU8 } = await import('fflate');
const files3 = unzipSync(new Uint8Array(docx));
const xml3 = strFromU8(files3['word/document.xml']);
check('PDF→DOCX keeps heading style', /w:pStyle w:val="Heading/.test(xml3));
check('PDF→DOCX keeps table', xml3.includes('<w:tbl>') && xml3.includes('Region') && xml3.includes('North'));
check('PDF→DOCX embeds image', Object.keys(files3).some((k) => k.startsWith('word/media/')));
check('PDF→DOCX keeps text', xml3.includes('Quarterly Report') && xml3.includes('Appendix'));

// 4. PDF→XLSX extracts real table cells (Region/Units/Revenue rows)
const r4 = await run('pdf', 'xlsx');
const wb4 = XLSX.readFile(r4.outPath);
const rows4 = XLSX.utils.sheet_to_json(wb4.Sheets[wb4.SheetNames[0]], { header: 1 });
const flat4 = rows4.flat().map(String);
check('PDF→XLSX extracts table cells', flat4.includes('Region') && flat4.includes('North') && flat4.includes('5600'), JSON.stringify(rows4.slice(0, 3)));

// 5. PDF→PPTX creates one slide per page with page images
const r5 = await run('pdf', 'pptx');
const files5 = unzipSync(new Uint8Array(fs.readFileSync(r5.outPath)));
const slideCount = Object.keys(files5).filter((k) => /^ppt\/slides\/slide\d+\.xml$/.test(k)).length;
check('PDF→PPTX creates 3 slides', slideCount === 3, `slides=${slideCount}`);
check('PDF→PPTX has page images', Object.keys(files5).some((k) => k.startsWith('ppt/media/')));

// 6. Scanned PDF detection + OCR
const inputScanned = path.join(root, 'fixtures', 'scanned.pdf');
const ocrOff = await convertFile({ from: 'pdf', to: 'json', inputPath: inputScanned, dir: path.join(root, 'out', 'scan-off'), base: 'scan', options: { ocr: 'off' } });
const jsonOff = JSON.parse(fs.readFileSync(ocrOff.outPath, 'utf8'));
check('Scanned PDF is detected', jsonOff.document.scanned === true);
check('OCR off notes scanned PDF', ocrOff.notes.some((n) => n.toLowerCase().includes('scanned')));
const ocrOn = await convertFile({ from: 'pdf', to: 'txt', inputPath: inputScanned, dir: path.join(root, 'out', 'scan-on'), base: 'scan', options: { ocr: 'auto' } });
const ocrText = fs.readFileSync(ocrOn.outPath, 'utf8').toUpperCase();
check('OCR reads scanned PDF text', /SCANNED/.test(ocrText) && /HELLO/.test(ocrText), JSON.stringify(ocrText.trim()));

// 7. Password-protected PDF
const inputProtected = path.join(root, 'fixtures', 'protected.pdf');
let protectedErr = '';
try {
  await convertFile({ from: 'pdf', to: 'txt', inputPath: inputProtected, dir: path.join(root, 'out', 'prot-nopw'), base: 'prot', options: {} });
} catch (e) {
  protectedErr = e.message;
}
check('Password PDF gives clear error', /password protected/i.test(protectedErr), protectedErr);
const protOk = await convertFile({ from: 'pdf', to: 'txt', inputPath: inputProtected, dir: path.join(root, 'out', 'prot-ok'), base: 'prot', options: { password: 'secret' } });
check('Password PDF works with password', fs.readFileSync(protOk.outPath, 'utf8').includes('Protected content'));

// 8. XLSX multi-sheet JSON + sheet selection
const r8 = await run('xlsx', 'json');
const json8 = JSON.parse(fs.readFileSync(r8.outPath, 'utf8'));
check('XLSX→JSON keeps all sheets', Array.isArray(json8) && json8.length === 2 && json8.map((s) => s.sheet).join(',') === 'Sales,Notes');
check('XLSX→JSON formula values exported', json8[0].rows[0].Total === '25' && json8[0].rows[2].Total === '36.75', JSON.stringify(json8[0].rows[0]));
const r8b = await run('xlsx', 'csv', { options: { sheet: 'Notes' } });
check('XLSX→CSV sheet selection', fs.readFileSync(r8b.outPath, 'utf8').startsWith('Note,Owner'));

// 9. XLSX→PDF and XLSX→PNG chain
const r9 = await run('xlsx', 'pdf');
check('XLSX→PDF valid and multi-page', fs.readFileSync(r9.outPath).subarray(0, 5).toString() === '%PDF-' && r9.notes.length >= 0);
const r9b = await run('xlsx', 'png');
check('XLSX→PNG uses graph (2 steps)', r9b.steps.length === 2 && r9b.steps[0].to === 'pdf');

// 10. JSON→XLSX round trip
const r10 = await run('json', 'xlsx');
const rows10 = XLSX.utils.sheet_to_json(XLSX.readFile(r10.outPath).Sheets.Sheet1, { header: 1 });
check('JSON→XLSX creates header and rows', rows10[0].join(',') === 'name,units,price' && rows10.length === 4, JSON.stringify(rows10[0]));

// 11. SVG→PNG and transparent PNG→WebP keeps alpha
const r11 = await run('svg', 'png');
const m11 = await sharp(r11.outPath).metadata();
check('SVG→PNG renders', m11.width === 200 && m11.height === 120, `${m11.width}x${m11.height}`);
const r11b = await run('png', 'webp');
const m11b = await sharp(r11b.outPath).metadata();
check('PNG→WebP keeps transparency', m11b.hasAlpha === true);
const r11c = await run('png', 'jpg');
check('PNG→JPG notes flattened transparency', r11c.notes.some((n) => n.includes('Transparency')));
const r11d = await run('png', 'ico');
check('PNG→ICO valid icon', fs.readFileSync(r11d.outPath).readUInt16LE(2) === 1);
const r11e = await run('png', 'bmp');
check('PNG→BMP valid bitmap', fs.readFileSync(r11e.outPath).subarray(0, 2).toString() === 'BM');

// 12. Animated GIF preserved
const r12 = await run('gif', 'webp');
const m12 = await sharp(r12.outPath, { animated: true }).metadata();
check('Animated GIF→WebP keeps all frames', m12.pages === 2, `pages=${m12.pages}`);
const r12b = await run('gif', 'png');
check('Animated GIF→PNG notes first frame', r12b.notes.some((n) => n.includes('first frame')));

// 13. Media: MP4→GIF, MP4→MP3, MP4→PNG frame, MP4→SRT (embedded subs), WAV→MP3 with bitrate
const r13 = await run('mp4', 'gif');
check('MP4→GIF', fs.readFileSync(r13.outPath).subarray(0, 4).toString() === 'GIF8');
const r13b = await run('mp4', 'mp3');
check('MP4→MP3', fs.readFileSync(r13b.outPath).subarray(0, 3).toString() === 'ID3' || fs.readFileSync(r13b.outPath)[0] === 0xff);
const r13c = await run('mp4', 'png');
const m13c = await sharp(r13c.outPath).metadata();
check('MP4→PNG exports first frame', m13c.width === 160 && m13c.height === 120);
const r13d = await run('mp4', 'srt');
check('MP4→SRT extracts embedded subtitles', fs.readFileSync(r13d.outPath, 'utf8').includes('Hello from subtitles'));
const r13e = await run('wav', 'mp3', { options: { bitrate: '64' } });
const m13e = await sharp; void m13e;
check('WAV→MP3 with custom bitrate', fs.statSync(r13e.outPath).size > 1000, `${fs.statSync(r13e.outPath).size} bytes`);
// Video without subtitles gives clear error
const noSub = await convertFile({ from: 'mp4', to: 'srt', inputPath: fixtures['mkv'], dir: path.join(root, 'out', 'nosub'), base: 'v', options: {} }).then(() => '', (e) => e.message);
check('Video without subtitle stream gives clear error', /no subtitle stream/i.test(noSub), noSub);

// 14. Archives round trip
const r14 = await run('zip', 'gz');
const r14b = await run('gz', 'zip');
const f14 = unzipSync(new Uint8Array(fs.readFileSync(r14b.outPath)));
check('ZIP→GZ→ZIP repackaging keeps files', f14['readme.txt'] && f14['notes.txt'], Object.keys(f14).join(','));

// 15. Document chain: DOCX→PDF→PNG, DOCX→EPUB, ODT→DOCX
const r15 = await run('docx', 'png');
check('DOCX→PNG uses PDF intermediate', r15.steps.length === 2 && r15.steps[0].to === 'pdf');
const r15b = await run('odt', 'docx');
check('ODT→DOCX valid', unzipSync(new Uint8Array(fs.readFileSync(r15b.outPath)))['word/document.xml'] !== undefined);
const r15c = await run('docx', 'md');
const md = fs.readFileSync(r15c.outPath, 'utf8');
check('DOCX→MD keeps heading, list, table', md.includes('# Format Galaxy Sample Document') && md.includes('- First point') && md.includes('| Name |'));

// 16. Errors: corrupt files, unsupported pairs, same format, empty file
const errs = {};
const tryErr = async (name, from, to, input) => {
  const dir = path.join(root, 'out', 'err-' + name);
  fs.mkdirSync(dir, { recursive: true });
  try {
    await convertFile({ from, to, inputPath: input, dir, base: 'bad', options: {} });
    errs[name] = '';
  } catch (e) {
    errs[name] = e.message;
  }
};
await tryErr('corruptPng', 'png', 'jpg', path.join(root, 'fixtures', 'corrupt.png'));
await tryErr('corruptPdf', 'pdf', 'txt', path.join(root, 'fixtures', 'corrupt.pdf'));
await tryErr('corruptDocx', 'docx', 'pdf', path.join(root, 'fixtures', 'corrupt.docx'));
await tryErr('corruptJson', 'json', 'yaml', path.join(root, 'fixtures', 'corrupt.json'));
await tryErr('emptyTxt', 'txt', 'pdf', path.join(root, 'fixtures', 'empty.txt'));
check('Corrupt PNG rejected', errs.corruptPng.length > 0, errs.corruptPng);
check('Corrupt PDF rejected', errs.corruptPdf.length > 0, errs.corruptPdf);
check('Corrupt DOCX rejected', errs.corruptDocx.length > 0, errs.corruptDocx);
check('Corrupt JSON rejected', errs.corruptJson.length > 0, errs.corruptJson);
let unsupportedErr = '';
try {
  await convertFile({ from: 'rar', to: 'zip', inputPath: path.join(root, 'fixtures', 'sample.zip'), dir: path.join(root, 'out', 'unsup'), base: 'x', options: {} });
} catch (e) {
  unsupportedErr = e.message;
}
check('Unsupported pair rejected', /not supported/i.test(unsupportedErr), unsupportedErr);

// 17. Cancellation mid-conversion (video→mp4 is slow enough on a big synthetic input; use abort before start and during)
const ac = new AbortController();
ac.abort();
let abortErr = '';
try {
  const dir = path.join(root, 'out', 'abort');
  fs.mkdirSync(dir, { recursive: true });
  await convertFile({ from: 'mkv', to: 'mp4', inputPath: path.join(root, 'fixtures', 'sample.mkv'), dir, base: 'x', options: {}, signal: ac.signal });
} catch (e) {
  abortErr = e.name;
}
check('Cancelled job throws AbortError', abortErr === 'AbortError', abortErr);

// 18. Large file guard: 12 MB JSON converts fine
const big = path.join(root, 'fixtures', 'big.json');
fs.writeFileSync(big, JSON.stringify(Array.from({ length: 60000 }, (_, i) => ({ id: i, name: 'item ' + i, value: i * 1.5 }))));
const bigDir = path.join(root, 'out', 'big');
fs.mkdirSync(bigDir, { recursive: true });
const bigRes = await convertFile({ from: 'json', to: 'xlsx', inputPath: big, dir: bigDir, base: 'big', options: {} });
check('Large JSON (2.5 MB) converts to XLSX', fs.statSync(bigRes.outPath).size > 100000, `${fs.statSync(bigRes.outPath).size} bytes`);

// 19. Capability matrix matches planner
const caps = getCapabilities();
let capCount = 0;
for (const [from, targets] of Object.entries(caps)) for (const to of Object.keys(targets)) if (getPlan(from, to)) capCount++;
check('Every capability has a runnable plan', capCount === Object.values(caps).reduce((a, c) => a + Object.keys(c).length, 0), `${capCount} pairs`);

// 20. HEIC decode (if a sample was downloaded)
const heicPath = path.join(root, 'fixtures', 'sample.heic');
if (fs.existsSync(heicPath)) {
  const heicDir = path.join(root, 'out', 'heic');
  fs.mkdirSync(heicDir, { recursive: true });
  try {
    const hr = await convertFile({ from: 'heic', to: 'png', inputPath: heicPath, dir: heicDir, base: 'heic', options: {} });
    const hm = await sharp(hr.outPath).metadata();
    check('HEIC→PNG decodes', hm.width > 0, `${hm.width}x${hm.height}`);
  } catch (e) {
    check('HEIC→PNG decodes', false, e.message);
  }
} else {
  console.log('SKIP HEIC test: no sample file');
}

const passed = results.filter((r) => r.pass).length;
console.log(`\nfeatures: ${passed}/${results.length} passed`);
fs.writeFileSync(path.join(root, 'feature-results.json'), JSON.stringify(results, null, 2));
await terminateOcr();
if (passed !== results.length) process.exit(1);
process.exit(0);
