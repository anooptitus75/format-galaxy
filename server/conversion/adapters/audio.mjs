// Audio adapter: FFmpeg conversion between MP3, WAV, FLAC, AAC, M4A, OGG, OPUS.
import { AUDIO_FORMATS } from '../registry/formats.mjs';
import { throwIfAborted } from '../util/exec.mjs';
import { runFfmpeg, probeDuration } from '../util/ffmpeg.mjs';

export function audioArgs(to, q, options = {}) {
  const custom = Number(options.bitrate);
  const kbps = Number.isFinite(custom) && custom >= 32 && custom <= 512 ? Math.round(custom) : [320, 192, 128][q];
  const bitrate = `${kbps}k`;
  switch (to) {
    case 'mp3':
      return ['-c:a', 'libmp3lame', '-b:a', bitrate, '-id3v2_version', '3'];
    case 'wav':
      return ['-c:a', 'pcm_s16le'];
    case 'flac':
      return ['-c:a', 'flac', '-compression_level', '5'];
    case 'aac':
      return ['-c:a', 'aac', '-b:a', bitrate, '-f', 'adts'];
    case 'm4a':
      return ['-c:a', 'aac', '-b:a', bitrate, '-movflags', '+faststart'];
    case 'ogg':
      return ['-c:a', 'libvorbis', '-q:a', String([7, 5, 3][q])];
    case 'opus':
      return ['-c:a', 'libopus', '-b:a', `${Math.min(kbps, 256)}k`];
    default:
      return null;
  }
}

async function audioConvert(ctx) {
  const q = ctx.qualityProfile ? (ctx.quality === 'high' ? 0 : ctx.quality === 'small' ? 2 : 1) : 1;
  const opts = audioArgs(ctx.to, q, ctx.options);
  if (!opts) throw new Error(`Unsupported audio target ${ctx.to}`);
  ctx.onProgress(3);
  const duration = await probeDuration(ctx.inputPath);
  const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', ctx.inputPath, '-vn', '-map_metadata', '0', ...opts];
  if (ctx.options.sampleRate) args.push('-ar', String(Number(ctx.options.sampleRate)));
  args.push('-progress', 'pipe:1', '-nostats', ctx.outputPath);
  await runFfmpeg(args, { onProgress: (p) => ctx.onProgress(3 + p * 0.95), duration, signal: ctx.signal });
  throwIfAborted(ctx.signal);
  ctx.notes.push('Audio is re-encoded with FFmpeg. Metadata is copied where the target format supports it.');
  ctx.onProgress(100);
}

const adapter = {
  id: 'audio',
  register(reg) {
    for (const from of AUDIO_FORMATS) {
      for (const to of AUDIO_FORMATS) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'FFmpeg',
          adapter: 'audio',
          loss: from === 'wav' || from === 'flac' ? (to === 'wav' || to === 'flac' ? 0 : 1) : 1,
          handler: audioConvert,
          handlerName: 'audioConvert',
          supports: ['bitrate', 'sampleRate'],
          limitations: ['Lossy targets cannot keep audio quality above their codec limit'],
        });
      }
    }
  },
};

export default adapter;
