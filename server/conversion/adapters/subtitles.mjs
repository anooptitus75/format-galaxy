// Subtitle adapter: SRT ↔ WebVTT.
import fs from 'node:fs';

function srtToVtt(srt) {
  const normalized = srt.replace(/\r\n?/g, '\n').replace(/^\uFEFF/, '');
  const body = normalized.replace(/^\d+\n(?=\d{2}:\d{2}:\d{2},\d{3}\s*-->)/gm, '');
  const timestamps = body.replace(
    /(\d{2}:\d{2}:\d{2}),(\d{3})\s*-->\s*(\d{2}:\d{2}:\d{2}),(\d{3})/g,
    '$1.$2 --> $3.$4',
  );
  return 'WEBVTT\n\n' + timestamps.trim() + '\n';
}

function vttToSrt(vtt) {
  const text = vtt
    .replace(/\r\n?/g, '\n')
    .replace(/^\uFEFF/, '')
    .replace(/^WEBVTT[^\n]*\n+/, '')
    .replace(/^(NOTE|STYLE|REGION)[^\n]*\n[\s\S]*?(?=\n\n|$)/gm, '');
  const cues = text
    .split(/\n{2,}/)
    .map((c) => c.trim())
    .filter(Boolean);
  let out = '';
  let n = 0;
  for (const cue of cues) {
    const lines = cue.split('\n');
    let tsIdx = lines.findIndex((l) => l.includes('-->'));
    if (tsIdx < 0) continue;
    let ts = lines[tsIdx].replace(/(\d{2}:\d{2}:\d{2})\.(\d{3})/g, '$1,$2');
    if (/^\d{2}:\d{2},\d{3}/.test(ts)) ts = '00:' + ts;
    const payload = lines.slice(tsIdx + 1).join('\n');
    out += `${++n}\n${ts}\n${payload}\n\n`;
  }
  return out.trim() + '\n';
}

const adapter = {
  id: 'subtitles',
  register(reg) {
    reg.addEdge({
      from: 'srt',
      to: 'vtt',
      engine: 'subtitle engine',
      adapter: 'subtitles',
      loss: 0,
      handler: (ctx) => {
        fs.writeFileSync(ctx.outputPath, srtToVtt(fs.readFileSync(ctx.inputPath, 'utf8')), 'utf8');
        ctx.onProgress(100);
      },
      handlerName: 'srtToVtt',
    });
    reg.addEdge({
      from: 'vtt',
      to: 'srt',
      engine: 'subtitle engine',
      adapter: 'subtitles',
      loss: 0,
      handler: (ctx) => {
        const srt = vttToSrt(fs.readFileSync(ctx.inputPath, 'utf8'));
        if (!srt.trim()) throw new Error('The WebVTT file has no subtitle cues.');
        fs.writeFileSync(ctx.outputPath, srt, 'utf8');
        ctx.onProgress(100);
      },
      handlerName: 'vttToSrt',
    });
  },
};

export default adapter;
