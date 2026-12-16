// Video adapter: FFmpeg containers/codecs, audio extraction, GIF, frame export,
// subtitle extraction. Resolution, frame rate and bitrate options are supported.
import fs from 'node:fs';
import path from 'node:path';
import sharp from 'sharp';
import { VIDEO_FORMATS, AUDIO_FORMATS } from '../registry/formats.mjs';
import { throwIfAborted } from '../util/exec.mjs';
import { runFfmpeg, probeDuration, probeHasSubtitleStream } from '../util/ffmpeg.mjs';
import { audioArgs } from './audio.mjs';

function videoArgs(to, q, options = {}) {
  const preset = ['slow', 'medium', 'fast'][q];
  const crf = [19, 23, 28][q];
  const filters = [];
  const w = Number(options.width);
  const h = Number(options.height);
  if (w && h) filters.push(`scale=${Math.round(w)}:${Math.round(h)}`);
  else if (w) filters.push(`scale=${Math.round(w)}:-2`);
  else if (h) filters.push(`scale=-2:${Math.round(h)}`);
  const fps = Number(options.fps);
  if (fps) filters.push(`fps=${fps}`);
  const vf = filters.length ? ['-vf', filters.join(',')] : [];
  const customBitrate = Number(options.bitrate);
  const vBitrate = Number.isFinite(customBitrate) && customBitrate >= 100 && customBitrate <= 100000 ? `${Math.round(customBitrate)}k` : null;

  switch (to) {
    case 'mp4':
    case 'mov':
      return [...vf, '-c:v', 'libx264', '-preset', preset, '-crf', String(crf), ...(vBitrate ? ['-maxrate', vBitrate, '-bufsize', vBitrate] : []), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k', '-movflags', '+faststart'];
    case 'mkv':
      return [...vf, '-c:v', 'libx264', '-preset', 'medium', '-crf', String(crf + 1), '-pix_fmt', 'yuv420p', '-c:a', 'aac', '-b:a', '192k'];
    case 'webm':
      return [...vf, '-c:v', 'libvpx-vp9', '-b:v', '0', '-crf', String([30, 34, 40][q]), '-deadline', 'realtime', '-cpu-used', '5', '-row-mt', '1', '-c:a', 'libopus', '-b:a', '128k'];
    case 'avi':
      return [...vf, '-c:v', 'mpeg4', '-q:v', String([4, 6, 9][q]), '-c:a', 'libmp3lame', '-b:a', '192k'];
    case 'wmv':
      return ['-vf', [...filters, 'scale=trunc(iw/2)*2:trunc(ih/2)*2'].join(','), '-c:v', 'wmv2', '-q:v', String([4, 6, 9][q]), '-c:a', 'wmav2', '-b:a', '160k'];
    case 'flv':
      return ['-vf', [...filters, 'scale=trunc(iw/2)*2:trunc(ih/2)*2'].join(','), '-c:v', 'flv', '-q:v', String([5, 7, 10][q]), '-c:a', 'libmp3lame', '-ar', '44100', '-b:a', '128k'];
    default:
      return null;
  }
}

async function videoConvert(ctx) {
  const q = ctx.quality === 'high' ? 0 : ctx.quality === 'small' ? 2 : 1;
  const { to, options } = ctx;
  const opts = videoArgs(to, q, options);
  if (!opts) throw new Error(`Unsupported video target ${to}`);
  ctx.onProgress(3);
  const duration = await probeDuration(ctx.inputPath);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, ...opts, '-progress', 'pipe:1', '-nostats', ctx.outputPath];
  await runFfmpeg(args, { onProgress: (p) => ctx.onProgress(3 + p * 0.95), duration, signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.notes.push('Video was re-encoded with FFmpeg. Streams that the target container cannot hold are dropped.');
  ctx.onProgress(100);
}

async function videoToAudio(ctx) {
  const q = ctx.quality === 'high' ? 0 : ctx.quality === 'small' ? 2 : 1;
  const opts = audioArgs(ctx.to, q, ctx.options);
  if (!opts) throw new Error(`Unsupported audio target ${ctx.to}`);
  ctx.onProgress(3);
  const duration = await probeDuration(ctx.inputPath);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, '-vn', ...opts, '-progress', 'pipe:1', '-nostats', ctx.outputPath];
  await runFfmpeg(args, { onProgress: (p) => ctx.onProgress(3 + p * 0.95), duration, signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.notes.push('The audio track was extracted from the video.');
  ctx.onProgress(100);
}

async function videoToGif(ctx) {
  ctx.onProgress(3);
  const duration = await probeDuration(ctx.inputPath);
  const fps = Number(ctx.options.fps) || 12;
  const width = Number(ctx.options.width) || 480;
  const filter = `fps=${fps},scale=${width}:-1:flags=lanczos,split[s0][s1];[s0]palettegen[p];[s1][p]paletteuse`;
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, '-vf', filter, '-loop', '0', '-progress', 'pipe:1', '-nostats', ctx.outputPath];
  await runFfmpeg(args, { onProgress: (p) => ctx.onProgress(3 + p * 0.95), duration, signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.notes.push(`GIF created at ${fps} fps and ${width} px width.`);
  ctx.onProgress(100);
}

async function videoToFrame(ctx) {
  ctx.onProgress(5);
  const framePng = path.join(ctx.workDir, 'frame.png');
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, '-frames:v', '1', framePng];
  await runFfmpeg(args, { signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.onProgress(60);
  let pipeline = sharp(framePng, { failOn: 'none' });
  const w = Number(ctx.options.width);
  const h = Number(ctx.options.height);
  if (w || h) pipeline = pipeline.resize({ width: w || undefined, height: h || undefined, fit: 'inside' });
  const quality = ctx.qualityProfile.imageQuality;
  let out;
  if (ctx.to === 'jpg') out = await pipeline.jpeg({ quality, mozjpeg: true }).toBuffer();
  else if (ctx.to === 'png') out = await pipeline.png().toBuffer();
  else if (ctx.to === 'webp') out = await pipeline.webp({ quality }).toBuffer();
  else out = await pipeline.png().toBuffer();
  fs.writeFileSync(ctx.outputPath, out);
  ctx.notes.push('The first video frame was exported as an image.');
  ctx.onProgress(100);
}

async function videoToSubtitle(ctx) {
  ctx.onProgress(10);
  const has = await probeHasSubtitleStream(ctx.inputPath);
  if (!has) throw new Error('This video has no subtitle stream to extract.');
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, '-map', '0:s:0', '-f', ctx.to === 'srt' ? 'srt' : 'webvtt', ctx.outputPath];
  await runFfmpeg(args, { onProgress: (p) => ctx.onProgress(10 + p * 0.85), signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.notes.push('The first subtitle stream was extracted.');
  ctx.onProgress(100);
}

const adapter = {
  id: 'video',
  register(reg) {
    for (const from of VIDEO_FORMATS) {
      for (const to of VIDEO_FORMATS) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'FFmpeg',
          adapter: 'video',
          loss: 1,
          handler: videoConvert,
          handlerName: 'videoConvert',
          supports: ['width', 'height', 'fps', 'bitrate'],
          limitations: ['Re-encoding is lossy'],
        });
      }
      for (const to of AUDIO_FORMATS) {
        reg.addEdge({
          from,
          to,
          engine: 'FFmpeg',
          adapter: 'video',
          loss: 1,
          handler: videoToAudio,
          handlerName: 'extractAudio',
          supports: ['bitrate', 'sampleRate'],
          limitations: [],
        });
      }
      reg.addEdge({
        from,
        to: 'gif',
        engine: 'FFmpeg',
        adapter: 'video',
        loss: 2,
        handler: videoToGif,
        handlerName: 'videoToGif',
        supports: ['fps', 'width'],
        limitations: ['GIF has a 256-colour palette and is limited to 480 px width by default'],
      });
      for (const to of ['jpg', 'png', 'webp']) {
        reg.addEdge({
          from,
          to,
          engine: 'FFmpeg + sharp',
          adapter: 'video',
          loss: 2,
          handler: videoToFrame,
          handlerName: 'exportFrame',
          supports: ['width', 'height'],
          limitations: ['Exports the first frame only'],
        });
      }
      for (const to of ['srt', 'vtt']) {
        reg.addEdge({
          from,
          to,
          engine: 'FFmpeg',
          adapter: 'video',
          loss: 0,
          handler: videoToSubtitle,
          handlerName: 'extractSubtitles',
          limitations: ['Requires an embedded subtitle stream'],
        });
      }
    }
  },
};

export default adapter;
