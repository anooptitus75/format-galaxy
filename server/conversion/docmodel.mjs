// Shared document model for Format Galaxy.
// Blocks: heading | paragraph | list | table | image | pagebreak.
// Readers: DOCX, ODT, HTML, Markdown, RTF, EPUB.
// Writers: TXT, Markdown, HTML, DOCX, ODT, RTF, EPUB, PDF (pdfkit layout).
import { zipSync, unzipSync, strToU8, strFromU8 } from 'fflate';
import PDFDocument from 'pdfkit';

export const xmlEscape = (s) =>
  String(s ?? '')
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');

export const decodeEntities = (s) =>
  String(s ?? '')
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&nbsp;/g, ' ')
    .replace(/&#x([0-9a-f]+);/gi, (_, n) => {
      try {
        return String.fromCodePoint(parseInt(n, 16));
      } catch {
        return '';
      }
    })
    .replace(/&#(\d+);/g, (_, n) => {
      try {
        return String.fromCodePoint(Number(n));
      } catch {
        return '';
      }
    })
    .replace(/&amp;/g, '&');

export const stripTags = (s) => String(s ?? '').replace(/<[^>]+>/g, '');

// ───────────────────────────── RTF reader ─────────────────────────────
export function rtfToText(src) {
  let out = '';
  let i = 0;
  const n = src.length;
  let depth = 0;
  let skipUntil = -1;
  let ucSkip = 1;
  let pendingSkip = 0;
  while (i < n) {
    const c = src[i];
    if (c === '{') {
      depth++;
      if (skipUntil === -1 && /^\{\\*?\\?(fonttbl|colortbl|stylesheet|info|pict|object|header|footer)/.test(src.slice(i, i + 24))) skipUntil = depth;
      i++;
      continue;
    }
    if (c === '}') {
      if (skipUntil !== -1 && depth === skipUntil) skipUntil = -1;
      depth--;
      i++;
      continue;
    }
    if (skipUntil !== -1) {
      i++;
      continue;
    }
    if (c === '\\') {
      const m = /^\\([a-zA-Z]+)(-?\d+)? ?/.exec(src.slice(i, i + 40));
      if (m) {
        const word = m[1];
        const num = m[2] ? parseInt(m[2], 10) : null;
        i += m[0].length;
        if (word === 'par' || word === 'line') out += '\n';
        else if (word === 'tab') out += '\t';
        else if (word === 'uc') ucSkip = num ?? 1;
        else if (word === 'u') {
          const code = num ?? 0;
          out += String.fromCharCode(code < 0 ? code + 65536 : code);
          pendingSkip = ucSkip;
        } else if (word === 'emdash') out += '—';
        else if (word === 'endash') out += '–';
        continue;
      }
      const hex = /^\\'([0-9a-fA-F]{2})/.exec(src.slice(i, i + 4));
      if (hex) {
        out += String.fromCharCode(parseInt(hex[1], 16));
        i += hex[0].length;
        continue;
      }
      const nx = src[i + 1];
      if (nx === '\\' || nx === '{' || nx === '}') {
        out += nx;
        i += 2;
        continue;
      }
      if (nx === '~') {
        out += ' ';
        i += 2;
        continue;
      }
      i += 2;
      continue;
    }
    if (c === '\r' || c === '\n') {
      i++;
      continue;
    }
    if (pendingSkip > 0) {
      pendingSkip--;
      i++;
      continue;
    }
    out += c;
    i++;
  }
  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function textToBlocks(text) {
  const blocks = [];
  for (const para of String(text || '').replace(/\r\n?/g, '\n').split(/\n{2,}/)) {
    const p = para.trim();
    if (!p) continue;
    if (p.includes('\n')) {
      const lines = p.split('\n').map((l) => l.trim()).filter(Boolean);
      blocks.push({ type: 'paragraph', text: lines.join('\n') });
    } else blocks.push({ type: 'paragraph', text: p });
  }
  return blocks;
}

// ───────────────────────────── DOCX reader ─────────────────────────────
export function parseDocx(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const entry = files['word/document.xml'];
  if (!entry) throw new Error('Not a valid DOCX file (missing word/document.xml)');
  const xml = strFromU8(entry);
  const rels = {};
  const relEntry = files['word/_rels/document.xml.rels'];
  if (relEntry) {
    const rxml = strFromU8(relEntry);
    for (const m of rxml.matchAll(/<Relationship\b[^>]*>/g)) {
      const id = /\bId="([^"]+)"/.exec(m[0])?.[1];
      const target = /\bTarget="([^"]+)"/.exec(m[0])?.[1];
      if (id && target) rels[id] = target.replace(/^\/?word\//, '').replace(/^\.\.\//, '');
    }
  }

  const bodyStart = xml.indexOf('<w:body');
  const body = bodyStart >= 0 ? xml.slice(bodyStart) : xml;
  const blocks = [];
  let listBuffer = null;
  const flushList = () => {
    if (listBuffer && listBuffer.items.length) blocks.push(listBuffer);
    listBuffer = null;
  };

  // Scan top-level paragraphs and tables in document order.
  const re = /<w:(p|tbl)\b/g;
  let m;
  let lastIndex = 0;
  while ((m = re.exec(body))) {
    if (m.index < lastIndex) continue;
    const tag = m[1];
    if (tag === 'tbl') {
      flushList();
      const end = body.indexOf('</w:tbl>', m.index);
      if (end < 0) break;
      const chunk = body.slice(m.index, end);
      const rows = [];
      for (const rm of chunk.matchAll(/<w:tr\b[\s\S]*?<\/w:tr>/g)) {
        const cells = [];
        for (const cm of rm[0].matchAll(/<w:tc\b[\s\S]*?<\/w:tc>/g)) {
          const cell = cm[0];
          const parts = [];
          for (const pm of cell.matchAll(/<w:p\b[\s\S]*?<\/w:p>/g)) {
            const t = [...pm[0].matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)].map((x) => decodeEntities(x[1])).join('');
            if (t.trim()) parts.push(t.trim());
          }
          cells.push(parts.join(' '));
        }
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ type: 'table', rows, header: true });
      lastIndex = end + 8;
      re.lastIndex = lastIndex;
      continue;
    }
    // paragraph: find its close tag (w:p does not nest in normal documents)
    const end = body.indexOf('</w:p>', m.index);
    if (end < 0) break;
    const chunk = body.slice(m.index, end);
    lastIndex = end + 6;
    re.lastIndex = lastIndex;

    const text = [...chunk.matchAll(/<w:t[^>]*>([\s\S]*?)<\/w:t>/g)]
      .map((x) => decodeEntities(x[1]))
      .join('')
      .replace(/\s+/g, ' ')
      .trim();
    const style = /\bw:pStyle\b[^>]*w:val="([^"]+)"/.exec(chunk)?.[1] || '';
    const hm = /^Heading(\d)$/i.exec(style) || /^h(\d)$/i.exec(style);
    const isTitle = /^Title$/i.test(style);
    const imageEmbeds = [...chunk.matchAll(/<a:blip\b[^>]*r:embed="([^"]+)"/g)].map((x) => x[1]);
    for (const rid of imageEmbeds) {
      const target = rels[rid];
      if (!target) continue;
      const data = files['word/' + target];
      if (!data) continue;
      flushList();
      const mime = /\.png$/i.test(target) ? 'image/png' : /\.gif$/i.test(target) ? 'image/gif' : 'image/jpeg';
      blocks.push({ type: 'image', data: Buffer.from(data), mime });
    }
    if (!text) continue;
    if (hm || isTitle) {
      flushList();
      blocks.push({ type: 'heading', level: isTitle ? 1 : Math.min(6, Number(hm[1])), text });
    } else if (/<w:numPr>/.test(chunk) || /ListParagraph/i.test(style)) {
      if (!listBuffer) listBuffer = { type: 'list', ordered: false, items: [] };
      listBuffer.items.push(text);
    } else {
      flushList();
      blocks.push({ type: 'paragraph', text });
    }
  }
  flushList();
  return blocks;
}

// ───────────────────────────── ODT reader ─────────────────────────────
export function parseOdt(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const entry = files['content.xml'];
  if (!entry) throw new Error('Not a valid ODT file (missing content.xml)');
  let xml = strFromU8(entry);
  xml = xml.replace(/<office:automatic-styles[\s\S]*?<\/office:automatic-styles>/g, '');
  const bodyIdx = xml.indexOf('<office:body');
  if (bodyIdx >= 0) xml = xml.slice(bodyIdx);
  const blocks = [];
  const cellText = (cell) => {
    const t = cell
      .replace(/<text:(p|h)\b[^>]*>/g, '')
      .replace(/<text:line-break\/>/g, ' ')
      .replace(/<text:tab\/>/g, ' ')
      .replace(/<text:s\/>/g, ' ')
      .replace(/<[^>]+>/g, ' ');
    return decodeEntities(t).replace(/\s+/g, ' ').trim();
  };
  const re = /<(text:h|text:p|table:table)\b/g;
  let m;
  let last = 0;
  let listBuffer = null;
  const flush = () => {
    if (listBuffer) blocks.push(listBuffer);
    listBuffer = null;
  };
  while ((m = re.exec(xml))) {
    if (m.index < last) continue;
    const tag = m[1];
    if (tag === 'table:table') {
      flush();
      const end = xml.indexOf('</table:table>', m.index);
      if (end < 0) break;
      const chunk = xml.slice(m.index, end);
      const rows = [];
      for (const rm of chunk.matchAll(/<table:table-row\b[\s\S]*?<\/table:table-row>/g)) {
        const cells = [...rm[0].matchAll(/<table:table-cell\b[\s\S]*?<\/table:table-cell>/g)].map((c) => cellText(c[0]));
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ type: 'table', rows, header: true });
      last = end + 14;
      re.lastIndex = last;
      continue;
    }
    const close = `</${tag}>`;
    const end = xml.indexOf(close, m.index);
    if (end < 0) break;
    const chunk = xml.slice(m.index, end);
    last = end + close.length;
    re.lastIndex = last;
    const text = decodeEntities(
      chunk.replace(/<text:(line-break|tab|s)\/>/g, ' ').replace(/<[^>]+>/g, ''),
    ).replace(/\s+/g, ' ').trim();
    if (!text) continue;
    if (tag === 'text:h') {
      flush();
      const level = Number(/\btext:outline-level="(\d)"/.exec(chunk)?.[1] || 1);
      blocks.push({ type: 'heading', level: Math.min(6, level), text });
    } else if (/\btext:list-item\b/.test(xml.slice(Math.max(0, m.index - 200), m.index)) || /<text:list\b/.test(xml.slice(Math.max(0, m.index - 300), m.index).split(/<text:list\b/).pop() || '')) {
      if (!listBuffer) listBuffer = { type: 'list', ordered: false, items: [] };
      listBuffer.items.push(text);
    } else {
      flush();
      blocks.push({ type: 'paragraph', text });
    }
  }
  flush();
  return blocks;
}

// ───────────────────────────── HTML reader ─────────────────────────────
export function parseHtml(html) {
  let s = String(html || '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<(script|style|head|noscript)\b[\s\S]*?<\/\1>/gi, '')
    .replace(/<br\s*\/?>/gi, '\n');
  const blocks = [];
  let listBuffer = null;
  const flush = () => {
    if (listBuffer) blocks.push(listBuffer);
    listBuffer = null;
  };
  const clean = (frag) =>
    decodeEntities(stripTags(frag.replace(/<br\s*\/?>/gi, '\n')))
      .replace(/[ \t]+/g, ' ')
      .replace(/\n\s*\n+/g, '\n')
      .trim();

  const re = /<(h[1-6]|p|div|ul|ol|table|blockquote|pre)\b[^>]*>/gi;
  let m;
  let last = 0;
  const tagEnd = (tag, from) => {
    const open = new RegExp(`<${tag}\\b`, 'gi');
    const close = new RegExp(`</${tag}>`, 'gi');
    open.lastIndex = from;
    let depth = 0;
    let idx = from;
    let om;
    while ((om = open.exec(s))) {
      // count opens from idx forward together with closes
      const seg = s.slice(idx, om.index);
      const closes = (seg.match(close) || []).length;
      depth -= closes;
      depth += 1;
      idx = om.index + om[0].length;
      if (depth <= 0) {
        const cm = close.exec(s.slice(idx));
        return cm ? idx + cm.index + cm[0].length : s.length;
      }
      open.lastIndex = idx;
    }
    return s.length;
  };

  while ((m = re.exec(s))) {
    if (m.index < last) continue;
    const tag = m[1].toLowerCase();
    let end;
    if (m[0].endsWith('/>')) end = m.index + m[0].length;
    else end = tagEnd(tag, m.index + m[0].length);
    const inner = s.slice(m.index + m[0].length, end - (tag === 'img' ? 0 : tag.length + 3));
    last = end;
    re.lastIndex = end;

    if (/^h[1-6]$/.test(tag)) {
      flush();
      const text = clean(inner);
      if (text) blocks.push({ type: 'heading', level: Number(tag[1]), text });
    } else if (tag === 'ul' || tag === 'ol') {
      flush();
      const items = [...inner.matchAll(/<li\b[^>]*>([\s\S]*?)<\/li>/gi)].map((x) => clean(x[1])).filter(Boolean);
      if (items.length) blocks.push({ type: 'list', ordered: tag === 'ol', items });
    } else if (tag === 'table') {
      flush();
      const rows = [];
      for (const rm of inner.matchAll(/<tr\b[^>]*>([\s\S]*?)<\/tr>/gi)) {
        const cells = [...rm[1].matchAll(/<t[hd]\b[^>]*>([\s\S]*?)<\/t[hd]>/gi)].map((c) => clean(c[1]));
        if (cells.length) rows.push(cells);
      }
      if (rows.length) blocks.push({ type: 'table', rows, header: /<th\b/i.test(inner) });
    } else {
      const text = clean(inner);
      if (text) {
        flush();
        blocks.push({ type: 'paragraph', text });
      }
    }
  }
  if (!blocks.length) {
    const text = clean(s);
    if (text) blocks.push(...textToBlocks(text));
  }
  return blocks;
}

// ───────────────────────────── Markdown reader ─────────────────────────────
export function parseMarkdown(md) {
  const lines = String(md || '').replace(/\r\n?/g, '\n').split('\n');
  const blocks = [];
  let para = [];
  let listBuffer = null;
  let tableBuffer = [];
  const flushPara = () => {
    if (para.length) {
      blocks.push({ type: 'paragraph', text: para.join('\n').trim() });
      para = [];
    }
  };
  const flushList = () => {
    if (listBuffer) blocks.push(listBuffer);
    listBuffer = null;
  };
  const flushTable = () => {
    if (!tableBuffer.length) return;
    const rows = tableBuffer
      .filter((r) => !/^\s*\|?[\s:|-]+\|?\s*$/.test(r))
      .map((r) => r.replace(/^\s*\|/, '').replace(/\|\s*$/, '').split('|').map((c) => c.trim()));
    if (rows.length) blocks.push({ type: 'table', rows, header: true });
    tableBuffer = [];
  };
  const inline = (t) => t.replace(/!\[([^\]]*)\]\([^)]*\)/g, '').replace(/\[([^\]]+)\]\([^)]*\)/g, '$1').replace(/[*_`~]/g, '');

  for (const raw of lines) {
    const line = raw.replace(/\s+$/, '');
    if (/^```/.test(line.trim())) {
      flushPara();
      flushList();
      flushTable();
      continue;
    }
    const hm = /^(#{1,6})\s+(.*)$/.exec(line);
    if (hm) {
      flushPara();
      flushList();
      flushTable();
      blocks.push({ type: 'heading', level: hm[1].length, text: inline(hm[2].trim()) });
      continue;
    }
    if (/^\s*\|.*\|\s*$/.test(line)) {
      flushPara();
      flushList();
      tableBuffer.push(line);
      continue;
    }
    if (tableBuffer.length && !/^\s*\|/.test(line)) flushTable();
    const lm = /^\s*(?:[-*+]|\d+[.)])\s+(.*)$/.exec(line);
    if (lm) {
      flushPara();
      if (!listBuffer) listBuffer = { type: 'list', ordered: /^\s*\d/.test(line), items: [] };
      listBuffer.items.push(inline(lm[1].trim()));
      continue;
    }
    if (!line.trim()) {
      flushPara();
      flushList();
      flushTable();
      continue;
    }
    flushList();
    para.push(line);
  }
  flushPara();
  flushList();
  flushTable();
  return blocks;
}

// ───────────────────────────── EPUB reader ─────────────────────────────
export function parseEpub(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const names = Object.keys(files)
    .filter((n) => /\.(x?html?|htm)$/i.test(n))
    .sort();
  if (!names.length) throw new Error('Not a valid EPUB file (no XHTML content found)');
  const blocks = [];
  for (const name of names) {
    const parsed = parseHtml(strFromU8(files[name]));
    if (blocks.length && parsed.length) blocks.push({ type: 'pagebreak' });
    blocks.push(...parsed);
  }
  return blocks;
}

// ───────────────────────────── Block writers ─────────────────────────────
export function blocksToText(blocks) {
  const parts = [];
  for (const b of blocks) {
    if (b.type === 'heading' || b.type === 'paragraph') parts.push(b.text);
    else if (b.type === 'list') parts.push(b.items.map((i, idx) => (b.ordered ? `${idx + 1}. ${i}` : `- ${i}`)).join('\n'));
    else if (b.type === 'table') parts.push(b.rows.map((r) => r.join('\t')).join('\n'));
    else if (b.type === 'image') parts.push('[image]');
    else if (b.type === 'pagebreak') parts.push('');
  }
  return parts.join('\n\n').replace(/\n{3,}/g, '\n\n').trim();
}

export function blocksToMarkdown(blocks) {
  const parts = [];
  for (const b of blocks) {
    if (b.type === 'heading') parts.push(`${'#'.repeat(Math.max(1, Math.min(6, b.level)))} ${b.text}`);
    else if (b.type === 'paragraph') parts.push(b.text);
    else if (b.type === 'list') parts.push(b.items.map((i, idx) => (b.ordered ? `${idx + 1}. ${i}` : `- ${i}`)).join('\n'));
    else if (b.type === 'table') {
      const rows = b.rows;
      if (!rows.length) continue;
      const cols = Math.max(...rows.map((r) => r.length));
      const pad = (r) => [...r, ...Array(cols - r.length).fill('')];
      const lines = [`| ${pad(rows[0]).map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`, `| ${Array(cols).fill('---').join(' | ')} |`];
      for (const r of rows.slice(1)) lines.push(`| ${pad(r).map((c) => c.replace(/\|/g, '\\|')).join(' | ')} |`);
      parts.push(lines.join('\n'));
    } else if (b.type === 'image') parts.push('![image](image)');
    else if (b.type === 'pagebreak') parts.push('---');
  }
  return parts.join('\n\n').trim() + '\n';
}

export function blocksToHtmlBody(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type === 'heading') out.push(`<h${b.level}>${xmlEscape(b.text)}</h${b.level}>`);
    else if (b.type === 'paragraph') out.push(`<p>${xmlEscape(b.text).replace(/\n/g, '<br>')}</p>`);
    else if (b.type === 'list') {
      const tag = b.ordered ? 'ol' : 'ul';
      out.push(`<${tag}>${b.items.map((i) => `<li>${xmlEscape(i)}</li>`).join('')}</${tag}>`);
    } else if (b.type === 'table') {
      const rows = b.rows;
      if (!rows.length) continue;
      const head = rows[0].map((c) => `<th>${xmlEscape(c)}</th>`).join('');
      const body = rows.slice(1).map((r) => `<tr>${r.map((c) => `<td>${xmlEscape(c)}</td>`).join('')}</tr>`).join('');
      out.push(`<table><thead><tr>${head}</tr></thead><tbody>${body}</tbody></table>`);
    } else if (b.type === 'image') out.push(`<img src="data:${b.mime};base64,${b.data.toString('base64')}" alt="image">`);
    else if (b.type === 'pagebreak') out.push('<hr>');
  }
  return out.join('\n');
}

export function blocksToHtml(blocks, title = 'Document') {
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${xmlEscape(title)}</title>
<style>
body{font-family:Segoe UI,Arial,sans-serif;line-height:1.55;max-width:820px;margin:40px auto;padding:0 20px;color:#1b2430}
h1,h2,h3,h4,h5,h6{line-height:1.25;color:#0d1620}
table{border-collapse:collapse;margin:16px 0}
th,td{border:1px solid #b8c4d0;padding:6px 10px;text-align:left}
th{background:#eef3f8}
img{max-width:100%;height:auto}
</style>
</head>
<body>
${blocksToHtmlBody(blocks)}
</body>
</html>
`;
}

// ───────────────────────────── DOCX writer ─────────────────────────────
function docxParagraphXml(text, style = null) {
  const pieces = String(text).split('\n');
  const runs = pieces
    .map((p) => `<w:r><w:t xml:space="preserve">${xmlEscape(p)}</w:t></w:r>`)
    .join('<w:r><w:br/></w:r>');
  const ppr = style ? `<w:pPr><w:pStyle w:val="${style}"/></w:pPr>` : '';
  return `<w:p>${ppr}${runs}</w:p>`;
}

function docxTableXml(rows) {
  const cols = Math.max(...rows.map((r) => r.length), 1);
  const width = Math.floor(9026 / cols);
  const border = '<w:tblBorders>' + ['top', 'left', 'bottom', 'right', 'insideH', 'insideV'].map((s) => `<w:${s} w:val="single" w:sz="4" w:space="0" w:color="AAAAAA"/>`).join('') + '</w:tblBorders>';
  const grid = `<w:tblGrid>${Array(cols).fill(`<w:gridCol w:w="${width}"/>`).join('')}</w:tblGrid>`;
  const body = rows
    .map((r) => {
      const cells = [...r, ...Array(Math.max(0, cols - r.length)).fill('')]
        .map((c) => `<w:tc><w:tcPr><w:tcW w:w="${width}" w:type="dxa"/></w:tcPr>${docxParagraphXml(c)}</w:tc>`)
        .join('');
      return `<w:tr>${cells}</w:tr>`;
    })
    .join('');
  return `<w:tbl><w:tblPr><w:tblW w:w="0" w:type="auto"/>${border}</w:tblPr>${grid}${body}</w:tbl>`;
}

function docxImageXml(rid, docPrId) {
  const cx = 4800000;
  const cy = 3000000;
  return `<w:p><w:r><w:drawing><wp:inline distT="0" distB="0" distL="0" distR="0"><wp:extent cx="${cx}" cy="${cy}"/><wp:docPr id="${docPrId}" name="Picture ${docPrId}"/><a:graphic><a:graphicData uri="http://schemas.openxmlformats.org/drawingml/2006/picture"><pic:pic><pic:nvPicPr><pic:cNvPr id="0" name="image${docPrId}.png"/><pic:cNvPicPr/></pic:nvPicPr><pic:blipFill><a:blip r:embed="${rid}"/><a:stretch><a:fillRect/></a:stretch></pic:blipFill><pic:spPr><a:xfrm><a:off x="0" y="0"/><a:ext cx="${cx}" cy="${cy}"/></a:xfrm><a:prstGeom prst="rect"><a:avLst/></a:prstGeom></pic:spPr></pic:pic></a:graphicData></a:graphic></wp:inline></w:drawing></w:r></w:p>`;
}

export function blocksToDocx(blocks, title = 'Document') {
  const zipFiles = {};
  const relsExtra = [];
  const contentTypesExtra = [];
  let bodyXml = '';
  let imgCount = 0;
  let docPr = 0;
  let listOpen = null;
  const closeList = () => {
    if (!listOpen) return;
    bodyXml += `</w:${listOpen === 'ol' ? 'ol' : 'ul'}>`;
    listOpen = null;
  };

  for (const b of blocks) {
    if (b.type === 'heading') {
      closeList();
      bodyXml += docxParagraphXml(b.text, `Heading${Math.max(1, Math.min(6, b.level))}`);
    } else if (b.type === 'paragraph') {
      closeList();
      bodyXml += docxParagraphXml(b.text);
    } else if (b.type === 'list') {
      const tag = b.ordered ? 'ol' : 'ul';
      if (listOpen !== tag) {
        closeList();
        bodyXml += `<w:${tag}>`;
        listOpen = tag;
      }
      for (const item of b.items) {
        bodyXml += `<w:p><w:pPr><w:pStyle w:val="ListParagraph"/><w:ind w:left="${tag === 'ol' ? 720 : 360}" w:hanging="360"/></w:pPr><w:r><w:t xml:space="preserve">${xmlEscape(item)}</w:t></w:r></w:p>`;
      }
    } else if (b.type === 'table') {
      closeList();
      if (b.rows.length) bodyXml += docxTableXml(b.rows);
    } else if (b.type === 'image') {
      closeList();
      imgCount++;
      const ext = /png/.test(b.mime) ? 'png' : /gif/.test(b.mime) ? 'gif' : 'jpeg';
      const name = `image${imgCount}.${ext}`;
      zipFiles[`word/media/${name}`] = new Uint8Array(b.data);
      const rid = `rIdImg${imgCount}`;
      relsExtra.push(`<Relationship Id="${rid}" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/image" Target="media/${name}"/>`);
      if (!contentTypesExtra.includes(ext)) contentTypesExtra.push(ext);
      docPr++;
      bodyXml += docxImageXml(rid, docPr);
    } else if (b.type === 'pagebreak') {
      closeList();
      bodyXml += '<w:p><w:r><w:br w:type="page"/></w:r></w:p>';
    }
  }
  closeList();

  const documentXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main" xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships" xmlns:wp="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing" xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main" xmlns:pic="http://schemas.openxmlformats.org/drawingml/2006/picture"><w:body>${bodyXml || '<w:p/>'}<w:sectPr><w:pgSz w:w="11906" w:h="16838"/><w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/></w:sectPr></w:body></w:document>`;
  const ctImg = contentTypesExtra
    .map((e) => `<Default Extension="${e}" ContentType="image/${e === 'jpeg' ? 'jpeg' : e}"/>`)
    .join('');
  const contentTypes = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types"><Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/><Default Extension="xml" ContentType="application/xml"/>${ctImg}<Override PartName="/word/document.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml"/><Override PartName="/word/styles.xml" ContentType="application/vnd.openxmlformats-officedocument.wordprocessingml.styles+xml"/><Override PartName="/docProps/core.xml" ContentType="application/vnd.openxmlformats-package.core-properties+xml"/></Types>`;
  const rels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/officeDocument" Target="word/document.xml"/><Relationship Id="rId2" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/metadata/core-properties" Target="docProps/core.xml"/></Relationships>`;
  const docRels = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships"><Relationship Id="rIdStyles" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/styles" Target="styles.xml"/>${relsExtra.join('')}</Relationships>`;
  const headingStyles = [1, 2, 3, 4, 5, 6]
    .map((n) => `<w:style w:type="paragraph" w:styleId="Heading${n}"><w:name w:val="heading ${n}"/><w:pPr><w:keepNext/><w:outlineLvl w:val="${n - 1}"/></w:pPr><w:rPr><w:b/><w:sz w:val="${Math.max(24, 44 - (n - 1) * 4)}"/></w:rPr></w:style>`)
    .join('');
  const stylesXml = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><w:styles xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">${headingStyles}</w:styles>`;
  const core = `<?xml version="1.0" encoding="UTF-8" standalone="yes"?><cp:coreProperties xmlns:cp="http://schemas.openxmlformats.org/package/2006/metadata/core-properties" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title><dc:creator>Format Galaxy</dc:creator></cp:coreProperties>`;
  const zipInput = {
    '[Content_Types].xml': strToU8(contentTypes),
    '_rels/.rels': strToU8(rels),
    'docProps/core.xml': strToU8(core),
    'word/document.xml': strToU8(documentXml),
    'word/styles.xml': strToU8(stylesXml),
    'word/_rels/document.xml.rels': strToU8(docRels),
    ...zipFiles,
  };
  return Buffer.from(zipSync(zipInput));
}

// ───────────────────────────── ODT writer ─────────────────────────────
export function blocksToOdt(blocks) {
  const out = [];
  for (const b of blocks) {
    if (b.type === 'heading') out.push(`<text:h text:outline-level="${Math.min(6, b.level)}">${xmlEscape(b.text)}</text:h>`);
    else if (b.type === 'paragraph') out.push(`<text:p>${xmlEscape(b.text)}</text:p>`);
    else if (b.type === 'list') {
      out.push(`<text:list>${b.items.map((i) => `<text:list-item><text:p>${xmlEscape(i)}</text:p></text:list-item>`).join('')}</text:list>`);
    } else if (b.type === 'table') {
      const rows = b.rows
        .map((r) => `<table:table-row>${r.map((c) => `<table:table-cell office:value-type="string"><text:p>${xmlEscape(c)}</text:p></table:table-cell>`).join('')}</table:table-row>`)
        .join('');
      out.push(`<table:table table:name="Table">${rows}</table:table>`);
    } else if (b.type === 'image') {
      out.push(`<text:p>[image]</text:p>`);
    }
  }
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:table="urn:oasis:names:tc:opendocument:xmlns:table:1.0" office:version="1.2"><office:body><office:text>${out.join('')}</office:text></office:body></office:document-content>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.text"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  return Buffer.from(
    zipSync({
      mimetype: [strToU8('application/vnd.oasis.opendocument.text'), { level: 0 }],
      'content.xml': strToU8(content),
      'META-INF/manifest.xml': strToU8(manifest),
    }),
  );
}

// ───────────────────────────── RTF writer ─────────────────────────────
export function blocksToRtf(blocks) {
  const esc = (text) =>
    String(text)
      .replace(/\\/g, '\\\\')
      .replace(/\{/g, '\\{')
      .replace(/\}/g, '\\}')
      .replace(/[^\x00-\x7f]/g, (ch) => {
        const code = ch.charCodeAt(0);
        return '\\u' + (code > 32767 ? code - 65536 : code) + '?';
      })
      .replace(/\n/g, '\\line ');
  const parts = [];
  for (const b of blocks) {
    if (b.type === 'heading') parts.push(`\\fs${Math.max(24, 40 - (b.level - 1) * 4)}\\b ${esc(b.text)}\\par\n`);
    else if (b.type === 'paragraph') parts.push(`\\fs22 ${esc(b.text)}\\par\n`);
    else if (b.type === 'list') parts.push(b.items.map((i, idx) => `\\fs22 ${b.ordered ? `${idx + 1}. ` : '\\bullet  '}${esc(i)}\\par`).join('\n') + '\n');
    else if (b.type === 'table') parts.push(b.rows.map((r) => `\\fs20 ${esc(r.join('  |  '))}\\par`).join('\n') + '\n');
    else if (b.type === 'image') parts.push(`\\fs20 [image]\\par\n`);
    else if (b.type === 'pagebreak') parts.push('\\page\n');
  }
  return Buffer.from(`{\\rtf1\\ansi\\ansicpg1252\\deff0{\\fonttbl{\\f0\\fswiss\\fcharset0 Calibri;}}\n${parts.join('')}}`, 'latin1');
}

// ───────────────────────────── EPUB writer ─────────────────────────────
export function blocksToEpub(blocks, title = 'Document') {
  const xhtml = `<?xml version="1.0" encoding="UTF-8"?><!DOCTYPE html><html xmlns="http://www.w3.org/1999/xhtml"><head><title>${xmlEscape(title)}</title></head><body>${blocksToHtmlBody(blocks).replace(/<img[^>]*>/g, '<p>[image]</p>')}</body></html>`;
  const uid = `urn:uuid:format-galaxy-${Date.now()}`;
  const opf = `<?xml version="1.0" encoding="UTF-8"?><package xmlns="http://www.idpf.org/2007/opf" version="2.0" unique-identifier="BookId"><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title>${xmlEscape(title)}</dc:title><dc:language>en</dc:language><dc:identifier id="BookId">${uid}</dc:identifier><dc:creator>Format Galaxy</dc:creator></metadata><manifest><item id="ncx" href="toc.ncx" media-type="application/x-dtbncx+xml"/><item id="chap1" href="chapter1.xhtml" media-type="application/xhtml+xml"/></manifest><spine toc="ncx"><itemref idref="chap1"/></spine></package>`;
  const ncx = `<?xml version="1.0" encoding="UTF-8"?><ncx xmlns="http://www.daisy.org/z3986/2005/ncx/" version="2005-1"><head><meta name="dtb:uid" content="${uid}"/><meta name="dtb:depth" content="1"/><meta name="dtb:totalPageCount" content="0"/><meta name="dtb:maxPageNumber" content="0"/></head><docTitle><text>${xmlEscape(title)}</text></docTitle><navMap><navPoint id="np1" playOrder="1"><navLabel><text>${xmlEscape(title)}</text></navLabel><content src="chapter1.xhtml"/></navPoint></navMap></ncx>`;
  const container = `<?xml version="1.0" encoding="UTF-8"?><container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="OEBPS/content.opf" media-type="application/oebps-package+xml"/></rootfiles></container>`;
  return Buffer.from(
    zipSync({
      mimetype: [strToU8('application/epub+zip'), { level: 0 }],
      'META-INF/container.xml': strToU8(container),
      'OEBPS/content.opf': strToU8(opf),
      'OEBPS/chapter1.xhtml': strToU8(xhtml),
      'OEBPS/toc.ncx': strToU8(ncx),
    }),
  );
}

// ───────────────────────────── PDF writer (pdfkit) ─────────────────────────────
function pdfToBuffer(doc) {
  return new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
}

/** Render blocks to a PDF buffer with headings, paragraphs, lists, tables and images. */
export async function blocksToPdf(blocks, title = 'Document', { accent = '#1f3a5f' } = {}) {
  const doc = new PDFDocument({ margin: 56, size: 'A4', bufferPages: true, info: { Title: title, Creator: 'Format Galaxy' } });
  const done = pdfToBuffer(doc);
  const left = 56;
  const contentWidth = doc.page.width - 112;
  const bottom = () => doc.page.height - 64;
  const ensure = (h) => {
    if (doc.y + h > bottom()) {
      doc.addPage();
      doc.y = 56;
    }
  };

  let wroteAnything = false;
  for (const b of blocks) {
    if (b.type === 'heading') {
      const size = { 1: 24, 2: 19, 3: 16, 4: 14, 5: 12, 6: 11 }[Math.min(6, b.level)] || 12;
      doc.font('Helvetica-Bold').fontSize(size).fillColor(accent);
      doc.moveDown(0.5);
      ensure(size + 20);
      doc.text(b.text, { width: contentWidth });
      doc.moveDown(0.35);
      wroteAnything = true;
    } else if (b.type === 'paragraph') {
      doc.font('Helvetica').fontSize(11).fillColor('#111111');
      const h = doc.heightOfString(b.text, { width: contentWidth, lineGap: 3 });
      ensure(Math.min(h, 200));
      doc.text(b.text, { width: contentWidth, lineGap: 3, align: 'left' });
      doc.moveDown(0.55);
      wroteAnything = true;
    } else if (b.type === 'list') {
      doc.font('Helvetica').fontSize(11).fillColor('#111111');
      b.items.forEach((item, idx) => {
        const marker = b.ordered ? `${idx + 1}.` : '•';
        const text = `${marker}  ${item}`;
        const h = doc.heightOfString(text, { width: contentWidth - 18, lineGap: 2 });
        ensure(Math.min(h + 8, 160));
        const y = doc.y;
        doc.text(text, left + 12, y, { width: contentWidth - 18, lineGap: 2 });
        doc.moveDown(0.2);
      });
      doc.moveDown(0.4);
      wroteAnything = true;
    } else if (b.type === 'table') {
      const rows = b.rows.filter((r) => r.length);
      if (!rows.length) continue;
      const cols = Math.max(...rows.map((r) => r.length));
      const colWidth = contentWidth / cols;
      doc.fontSize(9.5);
      for (let r = 0; r < rows.length; r++) {
        const cells = [...rows[r], ...Array(cols - rows[r].length).fill('')];
        const isHeader = b.header && r === 0;
        doc.font(isHeader ? 'Helvetica-Bold' : 'Helvetica');
        const texts = cells.map((c) => String(c ?? ''));
        const rowH = Math.max(...texts.map((t) => doc.heightOfString(t || ' ', { width: colWidth - 10 }))) + 10;
        ensure(rowH);
        const y = doc.y;
        if (isHeader) doc.rect(left, y, contentWidth, rowH).fill('#e9eff6');
        // borders
        doc.lineWidth(0.6).strokeColor('#9fb0c2');
        doc.rect(left, y, contentWidth, rowH).stroke();
        for (let c = 1; c < cols; c++) {
          doc.moveTo(left + c * colWidth, y).lineTo(left + c * colWidth, y + rowH).stroke();
        }
        doc.fillColor('#111111');
        texts.forEach((t, c) => {
          doc.text(t, left + c * colWidth + 5, y + 4, { width: colWidth - 10, height: rowH - 6, ellipsis: true });
        });
        doc.x = left;
        doc.y = y + rowH;
      }
      doc.moveDown(0.6);
      doc.x = left;
      wroteAnything = true;
    } else if (b.type === 'image') {
      try {
        const maxW = Math.min(contentWidth, 460);
        const img = doc.openImage(b.data);
        const maxH = 620;
        let w = maxW;
        let h = (img.height / img.width) * w;
        if (h > maxH) {
          h = maxH;
          w = (img.width / img.height) * h;
        }
        ensure(h + 16);
        const y = doc.y;
        doc.image(img, left + (contentWidth - w) / 2, y, { width: w, height: h });
        doc.x = left;
        doc.y = y + h + 10;
        wroteAnything = true;
      } catch {
        doc.font('Helvetica-Oblique').fontSize(9).fillColor('#666666').text('[image could not be embedded]', { width: contentWidth });
        doc.moveDown(0.4);
      }
    } else if (b.type === 'pagebreak') {
      doc.addPage();
      doc.y = 56;
    }
  }
  if (!wroteAnything) {
    doc.font('Helvetica').fontSize(11).text(' ');
  }
  doc.end();
  return done;
}

// ───────────────────────────── Slides ─────────────────────────────
export function parseSlidesPptx(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const names = Object.keys(files)
    .filter((n) => /^ppt\/slides\/slide\d+\.xml$/.test(n))
    .sort((a, b) => parseInt(a.match(/\d+/)[0], 10) - parseInt(b.match(/\d+/)[0], 10));
  if (!names.length) throw new Error('Not a valid PPTX file (no slides found)');
  return names.map((n) => {
    const xml = strFromU8(files[n]);
    const paras = xml.match(/<a:p>[\s\S]*?<\/a:p>/g) || [];
    return paras.map((p) => [...p.matchAll(/<a:t>([\s\S]*?)<\/a:t>/g)].map((m) => decodeEntities(m[1])).join('')).filter((l) => l.trim());
  });
}

export function parseSlidesOdp(buf) {
  const files = unzipSync(new Uint8Array(buf));
  const entry = files['content.xml'];
  if (!entry) throw new Error('Not a valid ODP file (missing content.xml)');
  const xml = strFromU8(entry);
  const pages = xml.match(/<draw:page[\s\S]*?<\/draw:page>/g) || [];
  if (!pages.length) throw new Error('No slides found in the ODP file');
  return pages.map((p) =>
    (p.match(/<text:(p|h)[\s\S]*?<\/text:\1>/g) || []).map((x) => decodeEntities(stripTags(x)).trim()).filter(Boolean),
  );
}

export function slidesToPptxBuffer(slides, title = 'Presentation') {
  return import('pptxgenjs').then(async ({ default: PptxGenJS }) => {
    const pptx = new PptxGenJS();
    pptx.layout = 'LAYOUT_WIDE';
    pptx.title = title;
    const list = slides.length ? slides : [['']];
    for (const lines of list) {
      const slide = pptx.addSlide();
      slide.background = { color: '0B0E13' };
      const cleaned = lines.map((l) => l.trim()).filter(Boolean);
      const head = cleaned.shift() || title || 'Slide';
      slide.addText(head, { x: 0.6, y: 0.5, w: 12.1, h: 0.9, fontSize: 28, bold: true, color: 'E8EEF5', fontFace: 'Segoe UI' });
      if (cleaned.length) {
        slide.addText(cleaned.map((l) => ({ text: l, options: { bullet: true } })), {
          x: 0.7,
          y: 1.6,
          w: 11.9,
          h: 5,
          fontSize: 16,
          color: 'C9D2DC',
          fontFace: 'Segoe UI',
          valign: 'top',
          lineSpacingMultiple: 1.2,
        });
      }
    }
    const data = await pptx.write({ outputType: 'nodebuffer' });
    return Buffer.from(data);
  });
}

export function slidesToOdpBuffer(slides) {
  const pages = (slides.length ? slides : [['']])
    .map(
      (lines) =>
        `<draw:page draw:name="page" draw:master-page-name="Default">${lines
          .map((l) => `<text:p text:style-name="P1">${xmlEscape(l)}</text:p>`)
          .join('')}</draw:page>`,
    )
    .join('');
  const content = `<?xml version="1.0" encoding="UTF-8"?><office:document-content xmlns:office="urn:oasis:names:tc:opendocument:xmlns:office:1.0" xmlns:draw="urn:oasis:names:tc:opendocument:xmlns:drawing:1.0" xmlns:text="urn:oasis:names:tc:opendocument:xmlns:text:1.0" xmlns:style="urn:oasis:names:tc:opendocument:xmlns:style:1.0" xmlns:fo="urn:oasis:names:tc:opendocument:xmlns:xsl-fo-compatible:1.0" office:version="1.2"><office:automatic-styles><style:style style:name="P1" style:family="paragraph"><style:text-properties fo:font-size="18pt"/></style:style></office:automatic-styles><office:body><office:presentation>${pages}</office:presentation></office:body></office:document-content>`;
  const manifest = `<?xml version="1.0" encoding="UTF-8"?><manifest:manifest xmlns:manifest="urn:oasis:names:tc:opendocument:xmlns:manifest:1.0" manifest:version="1.2"><manifest:file-entry manifest:full-path="/" manifest:media-type="application/vnd.oasis.opendocument.presentation"/><manifest:file-entry manifest:full-path="content.xml" manifest:media-type="text/xml"/></manifest:manifest>`;
  return Buffer.from(
    zipSync({
      mimetype: [strToU8('application/vnd.oasis.opendocument.presentation'), { level: 0 }],
      'content.xml': strToU8(content),
      'META-INF/manifest.xml': strToU8(manifest),
    }),
  );
}

export async function slidesToPdfBuffer(slides, title = 'Presentation') {
  const doc = new PDFDocument({ size: [841.89, 595.28], margin: 0, bufferPages: true, info: { Title: title, Creator: 'Format Galaxy' } });
  const done = pdfToBuffer(doc);
  const list = slides.length ? slides : [['']];
  list.forEach((lines, idx) => {
    if (idx > 0) doc.addPage();
    doc.rect(0, 0, 841.89, 595.28).fill('#0b0e13');
    const cleaned = lines.map((l) => l.trim()).filter(Boolean);
    const head = cleaned.shift() || title || 'Slide';
    doc.fillColor('#e8eef5').font('Helvetica-Bold').fontSize(30).text(head, 56, 46, { width: 730, height: 70, ellipsis: true });
    doc.rect(56, 124, 120, 3).fill('#6f9fe8');
    let y = 150;
    doc.font('Helvetica').fontSize(17).fillColor('#c9d2dc');
    for (const l of cleaned) {
      if (y > 520) break;
      doc.text(`•  ${l}`, 70, y, { width: 700, height: 60, ellipsis: true, lineGap: 3 });
      y += Math.max(28, doc.heightOfString(`•  ${l}`, { width: 700 }) + 10);
      doc.fillColor('#c9d2dc');
    }
    doc.font('Helvetica').fontSize(9).fillColor('#5b6b7d').text(`${idx + 1} / ${list.length}`, 760, 560, { width: 60, align: 'right' });
  });
  doc.end();
  return done;
}

export function slidesToHtml(slides, title = 'Presentation') {
  const sections = (slides.length ? slides : [['']])
    .map((lines, i) => {
      const cleaned = lines.map((l) => l.trim()).filter(Boolean);
      const head = cleaned.shift() || title || 'Slide';
      const items = cleaned.map((c) => `<li>${xmlEscape(c)}</li>`).join('');
      return `<section class="slide"><h2>${xmlEscape(head)}</h2>${items ? `<ul>${items}</ul>` : ''}<span class="num">${i + 1}</span></section>`;
    })
    .join('\n');
  return `<!DOCTYPE html>
<html lang="en">
<head>
<meta charset="utf-8">
<title>${xmlEscape(title)}</title>
<style>
body{margin:0;background:#06080c;color:#e8eef5;font-family:Segoe UI,Arial,sans-serif}
.slide{background:#0b0e13;border:1px solid #243244;border-radius:14px;max-width:900px;min-height:480px;margin:28px auto;padding:48px;position:relative;box-sizing:border-box}
.slide h2{margin:0 0 24px;font-size:34px;color:#f2f7fc}
.slide ul{margin:0;padding-left:24px;line-height:1.8;font-size:19px;color:#c9d2dc}
.num{position:absolute;right:24px;bottom:16px;font-size:12px;color:#5b6b7d}
</style>
</head>
<body>
${sections}
</body>
</html>
`;
}
