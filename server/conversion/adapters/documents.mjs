// Document adapter: TXT, MD, HTML, DOCX, ODT, RTF, EPUB ↔ each other and PDF.
// Uses the shared document model (headings, paragraphs, lists, tables, images).
import fs from 'node:fs';
import {
  parseDocx,
  parseOdt,
  parseHtml,
  parseMarkdown,
  parseEpub,
  rtfToText,
  textToBlocks,
  blocksToText,
  blocksToMarkdown,
  blocksToHtml,
  blocksToDocx,
  blocksToOdt,
  blocksToRtf,
  blocksToEpub,
  blocksToPdf,
} from '../docmodel.mjs';

const DOC_SOURCES = ['docx', 'odt', 'rtf', 'txt', 'html', 'md', 'epub'];
const DOC_TARGETS = ['docx', 'odt', 'rtf', 'txt', 'html', 'md', 'epub', 'pdf'];

export function readDocumentBlocks(from, inputPath) {
  switch (from) {
    case 'docx':
      return parseDocx(fs.readFileSync(inputPath));
    case 'odt':
      return parseOdt(fs.readFileSync(inputPath));
    case 'rtf':
      return textToBlocks(rtfToText(fs.readFileSync(inputPath, 'latin1')));
    case 'txt':
      return textToBlocks(fs.readFileSync(inputPath, 'utf8'));
    case 'html':
      return parseHtml(fs.readFileSync(inputPath, 'utf8'));
    case 'md':
      return parseMarkdown(fs.readFileSync(inputPath, 'utf8'));
    case 'epub':
      return parseEpub(fs.readFileSync(inputPath));
    default:
      throw new Error(`Unsupported document source ${from}`);
  }
}

async function docConvert(ctx) {
  const { from, to } = ctx;
  ctx.onProgress(10);
  const blocks = readDocumentBlocks(from, ctx.inputPath);
  ctx.onProgress(45);
  const images = blocks.filter((b) => b.type === 'image').length;
  if (images && ['odt', 'rtf', 'epub', 'md', 'txt'].includes(to)) {
    ctx.notes.push(`${images} embedded image(s) were not kept in ${to.toUpperCase()} (use DOCX or PDF to keep images).`);
  }
  if (to === 'pdf') {
    const buf = await blocksToPdf(blocks, ctx.base);
    fs.writeFileSync(ctx.outputPath, buf);
  } else if (to === 'docx') fs.writeFileSync(ctx.outputPath, blocksToDocx(blocks, ctx.base));
  else if (to === 'odt') fs.writeFileSync(ctx.outputPath, blocksToOdt(blocks));
  else if (to === 'rtf') fs.writeFileSync(ctx.outputPath, blocksToRtf(blocks));
  else if (to === 'epub') fs.writeFileSync(ctx.outputPath, blocksToEpub(blocks, ctx.base));
  else if (to === 'html') fs.writeFileSync(ctx.outputPath, blocksToHtml(blocks, ctx.base), 'utf8');
  else if (to === 'md') fs.writeFileSync(ctx.outputPath, blocksToMarkdown(blocks), 'utf8');
  else if (to === 'txt') fs.writeFileSync(ctx.outputPath, blocksToText(blocks) + '\n', 'utf8');
  else throw new Error(`Unsupported document target ${to}`);
  ctx.onProgress(100);
}

const adapter = {
  id: 'documents',
  register(reg) {
    for (const from of DOC_SOURCES) {
      for (const to of DOC_TARGETS) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: to === 'pdf' ? 'pdfkit layout engine' : 'document engine',
          adapter: 'documents',
          loss: 1,
          handler: docConvert,
          handlerName: 'docConvert',
          limitations: to === 'pdf' ? ['PDF is re-laid out with PDFKit; exact page layout can differ'] : ['Simple formatting (styles, columns, headers) is simplified'],
        });
      }
    }
  },
};

export default adapter;
