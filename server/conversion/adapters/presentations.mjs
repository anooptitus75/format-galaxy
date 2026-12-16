// Presentation adapter: PPTX, ODP ↔ each other, PDF, HTML, TXT.
// PPT/PPTX/ODP → images and PPTX → PDF → images run through the conversion graph.
import fs from 'node:fs';
import {
  parseSlidesPptx,
  parseSlidesOdp,
  slidesToPptxBuffer,
  slidesToOdpBuffer,
  slidesToPdfBuffer,
  slidesToHtml,
} from '../docmodel.mjs';

async function slidesConvert(ctx) {
  const { from, to } = ctx;
  ctx.onProgress(10);
  const slides = from === 'pptx' ? parseSlidesPptx(fs.readFileSync(ctx.inputPath)) : parseSlidesOdp(fs.readFileSync(ctx.inputPath));
  ctx.onProgress(45);
  if (to !== 'txt') ctx.notes.push('Slide layout, themes, notes and images are not kept. Slide text is kept.');
  if (to === 'pptx') fs.writeFileSync(ctx.outputPath, await slidesToPptxBuffer(slides, ctx.base));
  else if (to === 'odp') fs.writeFileSync(ctx.outputPath, slidesToOdpBuffer(slides));
  else if (to === 'pdf') fs.writeFileSync(ctx.outputPath, await slidesToPdfBuffer(slides, ctx.base));
  else if (to === 'html') fs.writeFileSync(ctx.outputPath, slidesToHtml(slides, ctx.base), 'utf8');
  else if (to === 'txt') fs.writeFileSync(ctx.outputPath, slides.map((lines, i) => `--- Slide ${i + 1} ---\n${lines.join('\n')}`).join('\n\n'), 'utf8');
  else throw new Error(`Unsupported presentation target ${to}`);
  ctx.onProgress(100);
}

const adapter = {
  id: 'presentations',
  register(reg) {
    for (const from of ['pptx', 'odp']) {
      for (const to of ['pptx', 'odp', 'pdf', 'html', 'txt']) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'slides engine',
          adapter: 'presentations',
          loss: 1,
          handler: slidesConvert,
          handlerName: 'slidesConvert',
          limitations: ['Text-only conversion: slide design and media are not kept'],
        });
      }
    }
  },
};

export default adapter;
