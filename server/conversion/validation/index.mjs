// Output validation. Checks file existence, size and format signatures.
import fs from 'node:fs';
import path from 'node:path';
import { unzipSync } from 'fflate';

const TEXT_FORMATS = new Set(['txt', 'md', 'csv', 'tsv', 'html', 'xml', 'yaml', 'sql', 'py', 'js', 'css', 'srt', 'vtt', 'rtf']);

function startsWith(buf, bytes) {
  if (buf.length < bytes.length) return false;
  for (let i = 0; i < bytes.length; i++) if (buf[i] !== bytes[i]) return false;
  return true;
}

function ascii(buf, start, len) {
  return buf.subarray(start, start + len).toString('latin1');
}

function isZipContainer(buf) {
  return startsWith(buf, [0x50, 0x4b, 0x03, 0x04]) || startsWith(buf, [0x50, 0x4b, 0x05, 0x06]);
}

const ZIP_ENTRY = {
  docx: 'word/document.xml',
  xlsx: 'xl/workbook.xml',
  pptx: 'ppt/slides/slide1.xml',
  odt: 'content.xml',
  ods: 'content.xml',
  odp: 'content.xml',
  epub: 'META-INF/container.xml',
};

function validateZipContainer(buf, to) {
  if (!isZipContainer(buf)) return 'not a ZIP-based file';
  const entry = ZIP_ENTRY[to];
  if (!entry) return null;
  if (buf.length > 200 * 1024 * 1024) return null; // skip deep check for very large files
  try {
    const files = unzipSync(new Uint8Array(buf), { filter: (f) => f.name === entry });
    if (!files[entry]) return `missing ${entry}`;
  } catch (e) {
    return 'archive could not be opened';
  }
  return null;
}

/** Returns null when valid, else a reason string. */
export function validateOutput(filePath, format) {
  let stat;
  try {
    stat = fs.statSync(filePath);
  } catch {
    return 'output file was not created';
  }
  if (!stat.isFile()) return 'output is not a file';
  if (stat.size === 0) return 'output file is empty';

  const buf = Buffer.alloc(Math.min(stat.size, 4096));
  const fd = fs.openSync(filePath, 'r');
  try {
    fs.readSync(fd, buf, 0, buf.length, 0);
  } finally {
    fs.closeSync(fd);
  }
  const full = () => fs.readFileSync(filePath);

  switch (format) {
    case 'png':
      return startsWith(buf, [0x89, 0x50, 0x4e, 0x47]) ? null : 'not a PNG file';
    case 'jpg':
    case 'jpeg':
      return startsWith(buf, [0xff, 0xd8, 0xff]) ? null : 'not a JPEG file';
    case 'gif':
      return ascii(buf, 0, 4) === 'GIF8' ? null : 'not a GIF file';
    case 'webp':
      return ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WEBP' ? null : 'not a WebP file';
    case 'tiff':
      return startsWith(buf, [0x49, 0x49, 0x2a, 0x00]) || startsWith(buf, [0x4d, 0x4d, 0x00, 0x2a]) ? null : 'not a TIFF file';
    case 'bmp':
      return ascii(buf, 0, 2) === 'BM' ? null : 'not a BMP file';
    case 'ico':
      return startsWith(buf, [0x00, 0x00, 0x01, 0x00]) ? null : 'not an ICO file';
    case 'avif':
      return ascii(buf, 4, 4) === 'ftyp' ? null : 'not an AVIF file';
    case 'svg':
      return /<svg[\s>]/i.test(buf.toString('utf8')) ? null : 'not an SVG file';
    case 'pdf':
      return ascii(buf, 0, 5) === '%PDF-' ? null : 'not a PDF file';
    case 'docx':
    case 'xlsx':
    case 'pptx':
    case 'odt':
    case 'ods':
    case 'odp':
    case 'epub':
      return validateZipContainer(full(), format);
    case 'zip':
      return buf.length >= 4 && (isZipContainer(buf) || (buf[0] === 0x50 && buf[1] === 0x4b)) ? null : 'not a ZIP archive';
    case 'gz':
      return startsWith(buf, [0x1f, 0x8b]) ? null : 'not a gzip file';
    case 'tar':
      return buf.length >= 262 && ascii(buf, 257, 5) === 'ustar' ? null : 'not a TAR archive';
    case 'mp3':
      return ascii(buf, 0, 3) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xe0) === 0xe0) ? null : 'not an MP3 file';
    case 'wav':
      return ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'WAVE' ? null : 'not a WAV file';
    case 'flac':
      return ascii(buf, 0, 4) === 'fLaC' ? null : 'not a FLAC file';
    case 'ogg':
      return ascii(buf, 0, 4) === 'OggS' ? null : 'not an Ogg file';
    case 'opus':
      return ascii(buf, 0, 4) === 'OggS' ? null : 'not an Ogg Opus file';
    case 'aac':
      return ascii(buf, 0, 2) === 'ID3' || (buf[0] === 0xff && (buf[1] & 0xf0) === 0xf0) || ascii(buf, 4, 4) === 'ftyp' ? null : 'not an AAC file';
    case 'm4a':
      return ascii(buf, 4, 4) === 'ftyp' ? null : 'not an M4A file';
    case 'mp4':
    case 'mov':
      return ascii(buf, 4, 4) === 'ftyp' ? null : 'not an MP4 file';
    case 'mkv':
    case 'webm':
      return startsWith(buf, [0x1a, 0x45, 0xdf, 0xa3]) ? null : 'not a Matroska/WebM file';
    case 'avi':
      return ascii(buf, 0, 4) === 'RIFF' && ascii(buf, 8, 4) === 'AVI ' ? null : 'not an AVI file';
    case 'wmv':
      return startsWith(buf, [0x30, 0x26, 0xb2, 0x75, 0x8e, 0x66, 0xcf, 0x11]) ? null : 'not an ASF/WMV file';
    case 'flv':
      return ascii(buf, 0, 3) === 'FLV' ? null : 'not an FLV file';
    case 'rtf':
      return ascii(buf, 0, 5) === '{\\rtf' ? null : 'not an RTF file';
    case 'json':
      try {
        JSON.parse(full().toString('utf8'));
        return null;
      } catch {
        return 'invalid JSON';
      }
    case 'xml':
    case 'svg': {
      const t = full().toString('utf8').replace(/^\uFEFF/, '').trim();
      return t.startsWith('<') ? null : 'not valid XML';
    }
    case 'yaml': {
      const t = full().toString('utf8').trim();
      return t.length ? null : 'empty YAML';
    }
    default:
      // Text formats: non-empty file bytes were already checked. Empty text is valid
      // when the source has no text (for example an image converted to TXT).
      return null;
  }
}

export function describeValidation(filePath, format) {
  const err = validateOutput(filePath, format);
  return { ok: !err, format, size: fs.existsSync(filePath) ? fs.statSync(filePath).size : 0, reason: err || undefined };
}
