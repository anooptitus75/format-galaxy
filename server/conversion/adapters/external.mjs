// External adapter: LibreOffice (soffice) and Pandoc, used only when installed.
// Edges are registered only when the tool is actually present, so the graph
// never claims a conversion that cannot run on this machine.
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import { commandExists, runProcess } from '../util/exec.mjs';

async function findSoffice() {
  const candidates = [
    process.env.FG_SOFFICE,
    process.platform === 'win32' ? 'C:\\Program Files\\LibreOffice\\program\\soffice.exe' : null,
    process.platform === 'win32' ? 'C:\\Program Files (x86)\\LibreOffice\\program\\soffice.exe' : null,
    process.platform === 'darwin' ? '/Applications/LibreOffice.app/Contents/MacOS/soffice' : null,
  ].filter(Boolean);
  for (const c of candidates) if (fs.existsSync(c)) return c;
  if (await commandExists('soffice')) return 'soffice';
  if (await commandExists('libreoffice')) return 'libreoffice';
  return null;
}

async function findPandoc() {
  if (process.env.FG_PANDOC && fs.existsSync(process.env.FG_PANDOC)) return process.env.FG_PANDOC;
  if (await commandExists('pandoc')) return 'pandoc';
  return null;
}

const OFFICE_DOCS = ['doc', 'docx', 'odt', 'rtf', 'txt', 'html', 'epub'];
const OFFICE_SHEETS = ['xls', 'xlsx', 'ods', 'csv'];
const OFFICE_SLIDES = ['ppt', 'pptx', 'odp'];

const SOFFICE_TARGET = {
  doc: 'doc:MS Word 97',
  docx: 'docx:MS Word 2007 XML',
  odt: 'odt:writer8',
  rtf: 'rtf:Rich Text Format',
  txt: 'txt:Text',
  html: 'html:HTML (StarWriter)',
  epub: 'epub:EPUB',
  pdf: 'pdf',
  xls: 'xls:MS Excel 97',
  xlsx: 'xlsx:Calc MS Excel 2007 XML',
  ods: 'ods:calc8',
  csv: 'csv:Text - txt - csv (StarCalc):44,34,76',
  ppt: 'ppt:MS PowerPoint 97',
  pptx: 'pptx:Impress MS PowerPoint 2007 XML',
  odp: 'odp:impress8',
};

function sofficeHandler(bin) {
  return async (ctx) => {
    const outDir = path.join(ctx.workDir, 'office-out');
    fs.mkdirSync(outDir, { recursive: true });
    const profile = path.join(os.tmpdir(), 'format-galaxy-lo-profile');
    const filter = SOFFICE_TARGET[ctx.to] || ctx.to;
    // For Calc documents, "pdf" needs the calc filter; Writer uses the default.
    const target = ctx.to === 'pdf' && OFFICE_SHEETS.includes(ctx.from) ? 'pdf:calc_pdf_Export' : ctx.to === 'pdf' && OFFICE_SLIDES.includes(ctx.from) ? 'pdf:impress_pdf_Export' : filter;
    ctx.onProgress(10);
    await runProcess(bin, ['--headless', '--norestore', `-env:UserInstallation=file:///${profile.replace(/\\/g, '/')}`, '--convert-to', target, '--outdir', outDir, ctx.inputPath], { signal: ctx.signal });
    ctx.onProgress(85);
    const produced = fs.readdirSync(outDir).filter((f) => !f.startsWith('.'));
    const wantExt = ctx.to === 'csv' ? 'csv' : ctx.to;
    const match = produced.find((f) => path.extname(f).slice(1).toLowerCase() === wantExt) || produced[0];
    if (!match) throw new Error('LibreOffice produced no output file.');
    fs.copyFileSync(path.join(outDir, match), ctx.outputPath);
    ctx.onProgress(100);
  };
}

function pandocHandler(bin) {
  return async (ctx) => {
    const reader = { docx: 'docx', md: 'markdown', html: 'html', odt: 'odt', rtf: 'rtf', epub: 'epub', txt: 'markdown' }[ctx.from];
    const writer = { docx: 'docx', md: 'gfm', html: 'html', odt: 'odt', rtf: 'rtf', epub: 'epub', txt: 'plain' }[ctx.to];
    if (!reader || !writer) throw new Error('Pandoc cannot convert this pair.');
    ctx.onProgress(10);
    await runProcess(bin, [ctx.inputPath, '-f', reader, '-t', writer, '-o', ctx.outputPath], { signal: ctx.signal });
    ctx.onProgress(100);
  };
}

export async function registerExternal(reg) {
  const info = { soffice: false, pandoc: false };

  const soffice = await findSoffice();
  if (soffice) {
    info.soffice = true;
    const handler = sofficeHandler(soffice);
    const all = [...OFFICE_DOCS, ...OFFICE_SHEETS, ...OFFICE_SLIDES];
    const targetsFor = (from) => {
      const set = new Set([from === 'doc' || from === 'docx' || from === 'odt' || from === 'rtf' || from === 'txt' || from === 'html' || from === 'epub' ? [...OFFICE_DOCS, 'pdf'] : from === 'xls' || from === 'xlsx' || from === 'ods' || from === 'csv' ? [...OFFICE_SHEETS, 'pdf'] : [...OFFICE_SLIDES, 'pdf']]);
      return [...set];
    };
    for (const from of all) {
      for (const to of targetsFor(from)) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'LibreOffice',
          adapter: 'external',
          loss: 1,
          handler,
          handlerName: 'sofficeConvert',
          limitations: ['Layout is kept by LibreOffice; complex features may change'],
        });
      }
    }
  }

  const pandoc = await findPandoc();
  if (pandoc) {
    info.pandoc = true;
    const handler = pandocHandler(pandoc);
    const docs = ['docx', 'md', 'html', 'odt', 'rtf', 'epub', 'txt'];
    for (const from of docs) {
      for (const to of docs) {
        if (from === to) continue;
        reg.addEdge({ from, to, engine: 'Pandoc', adapter: 'external', loss: 1, handler, handlerName: 'pandocConvert' });
      }
    }
  }

  return info;
}
