// Archive adapter: ZIP, TAR and GZ repackaging (extract then rebuild).
import fs from 'node:fs';
import zlib from 'node:zlib';
import { zipSync, unzipSync } from 'fflate';
import { ARCHIVE_FORMATS } from '../registry/formats.mjs';

function parseTar(buf) {
  const entries = {};
  let off = 0;
  while (off + 512 <= buf.length) {
    const header = buf.subarray(off, off + 512);
    if (header.every((b) => b === 0)) break;
    let name = Buffer.from(header.subarray(0, 100)).toString('utf8').replace(/\0.*$/, '');
    const prefix = Buffer.from(header.subarray(345, 500)).toString('utf8').replace(/\0.*$/, '');
    if (prefix) name = prefix + '/' + name;
    const sizeStr = Buffer.from(header.subarray(124, 136)).toString('ascii').replace(/\0.*$/, '').trim();
    const size = parseInt(sizeStr, 8) || 0;
    const type = String.fromCharCode(header[156]);
    const dataOff = off + 512;
    if ((type === '0' || type === '\0') && name && !name.endsWith('/')) {
      entries[name] = new Uint8Array(buf.subarray(dataOff, dataOff + size));
    }
    off = dataOff + Math.ceil(size / 512) * 512;
  }
  return entries;
}

function buildTar(entries) {
  const chunks = [];
  for (const [name, data] of Object.entries(entries)) {
    if (!data || !data.length) continue;
    const header = Buffer.alloc(512);
    header.write(name.slice(0, 99), 0, 'utf8');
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
    chunks.push(header, Buffer.from(data), Buffer.alloc((512 - (data.length % 512)) % 512));
  }
  chunks.push(Buffer.alloc(1024));
  return Buffer.concat(chunks);
}

function looksLikeTar(buf) {
  return buf.length >= 1024 && buf.subarray(257, 262).toString('ascii') === 'ustar';
}

async function archiveConvert(ctx) {
  const { from, to } = ctx;
  ctx.onProgress(10);
  const raw = fs.readFileSync(ctx.inputPath);
  let entries;
  if (from === 'zip') {
    let all;
    try {
      all = unzipSync(new Uint8Array(raw));
    } catch {
      throw new Error('The ZIP archive is damaged or uses unsupported compression.');
    }
    entries = {};
    for (const [name, data] of Object.entries(all)) {
      if (name.endsWith('/') || !data.length) continue;
      entries[name] = data;
    }
  } else if (from === 'tar') {
    entries = parseTar(raw);
  } else if (from === 'gz') {
    let un;
    try {
      un = zlib.gunzipSync(raw);
    } catch {
      throw new Error('The gzip file is damaged.');
    }
    entries = looksLikeTar(un) ? parseTar(un) : { [ctx.base + '.txt']: new Uint8Array(un) };
  } else {
    throw new Error(`Unsupported archive source ${from}`);
  }
  const count = Object.keys(entries).length;
  if (!count) throw new Error('The archive contains no files.');
  ctx.onProgress(55);
  if (to === 'zip') fs.writeFileSync(ctx.outputPath, Buffer.from(zipSync(entries)));
  else if (to === 'tar') fs.writeFileSync(ctx.outputPath, buildTar(entries));
  else if (to === 'gz') fs.writeFileSync(ctx.outputPath, zlib.gzipSync(buildTar(entries)));
  else throw new Error(`Unsupported archive target ${to}`);
  ctx.notes.push(`${count} file(s) were extracted and repackaged.`);
  ctx.onProgress(100);
}

const adapter = {
  id: 'archives',
  register(reg) {
    for (const from of ARCHIVE_FORMATS) {
      for (const to of ARCHIVE_FORMATS) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'fflate + zlib + tar',
          adapter: 'archives',
          loss: 0,
          handler: archiveConvert,
          handlerName: 'archiveConvert',
          limitations: ['File permissions and archive comments are not kept'],
        });
      }
    }
  },
};

export default adapter;
