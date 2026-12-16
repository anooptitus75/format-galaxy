// Quick smoke test on a focused set of key conversions.
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { buildFixtures } from './fixtures.mjs';
import { convertFile, getCapabilities, getPlan } from '../../server/conversion/index.mjs';

const root = path.join(os.tmpdir(), 'fg-smoke');
fs.rmSync(root, { recursive: true, force: true });
const fixtures = await buildFixtures(path.join(root, 'fixtures'));
console.log('fixtures built:', Object.keys(fixtures).length);

const cases = [
  ['pdf', 'jpg'],
  ['pdf', 'png'],
  ['pdf', 'tiff'],
  ['pdf', 'docx'],
  ['pdf', 'xlsx'],
  ['pdf', 'pptx'],
  ['pdf', 'md'],
  ['pdf', 'html'],
  ['pdf', 'json'],
  ['docx', 'pdf'],
  ['docx', 'jpg'],
  ['docx', 'html'],
  ['docx', 'docx'],
  ['xlsx', 'pdf'],
  ['xlsx', 'json'],
  ['xlsx', 'csv'],
  ['xlsx', 'ods'],
  ['csv', 'xlsx'],
  ['json', 'xlsx'],
  ['png', 'pdf'],
  ['svg', 'png'],
  ['gif', 'webp'],
  ['tiff', 'jpg'],
  ['bmp', 'png'],
  ['ico', 'png'],
  ['heic', 'png'],
  ['pptx', 'pdf'],
  ['pptx', 'jpg'],
  ['odp', 'pptx'],
  ['mp4', 'gif'],
  ['mp4', 'mp3'],
  ['wav', 'flac'],
  ['zip', 'tar'],
  ['zip', 'gz'],
  ['tar', 'zip'],
  ['json', 'xml'],
  ['xml', 'yaml'],
  ['json', 'sql'],
  ['srt', 'vtt'],
  ['vtt', 'srt'],
];

let pass = 0;
let fail = 0;
for (const [from, to] of cases) {
  const input = fixtures[from];
  if (!input) {
    console.log(`SKIP ${from}->${to}: no fixture`);
    continue;
  }
  const dir = path.join(root, 'out', `${from}-${to}`);
  fs.mkdirSync(dir, { recursive: true });
  const t0 = Date.now();
  try {
    const res = await convertFile({
      from,
      to,
      inputPath: input,
      dir,
      base: 'sample',
      quality: 'balanced',
      options: {},
      onProgress: () => {},
    });
    console.log(`PASS ${from}->${to} [${res.steps.length} step(s)] ${res.sizeOut}B ${Date.now() - t0}ms ${res.notes.length ? '| ' + res.notes[0] : ''}`);
    pass++;
  } catch (e) {
    console.log(`FAIL ${from}->${to}: ${e.message}`);
    fail++;
  }
}
console.log(`\nsmoke: ${pass} passed, ${fail} failed`);
console.log('root', root);
