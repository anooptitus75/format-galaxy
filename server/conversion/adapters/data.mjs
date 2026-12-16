// Data adapter: JSON, YAML, XML ↔ each other and SQL INSERT export.
import fs from 'node:fs';
import YAML from 'yaml';
import { XMLParser, XMLBuilder } from 'fast-xml-parser';

export function parseData(from, text) {
  if (from === 'json') {
    try {
      return JSON.parse(text);
    } catch {
      throw new Error('The JSON file could not be parsed.');
    }
  }
  if (from === 'yaml') return YAML.parse(text);
  if (from === 'xml') {
    const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', parseTagValue: true });
    return parser.parse(text);
  }
  throw new Error(`Unsupported data source ${from}`);
}

export function sanitizeIdent(s, fallback) {
  const out = String(s).replace(/[^A-Za-z0-9_]/g, '_').replace(/^(\d)/, '_$1');
  return out || fallback;
}

export function buildXml(data, base) {
  const rootName = sanitizeIdent(base || 'root', 'root').replace(/^_/, 'root_') || 'root';
  const payload = data && typeof data === 'object' && !Array.isArray(data) ? data : { item: data };
  const builder = new XMLBuilder({ ignoreAttributes: false, attributeNamePrefix: '@_', format: true, indentBy: '  ', suppressEmptyNode: false });
  return `<?xml version="1.0" encoding="UTF-8"?>\n` + builder.build({ [rootName]: payload }) + '\n';
}

export function dataToSql(data) {
  let rows = [];
  if (Array.isArray(data)) rows = data;
  else if (data && typeof data === 'object') {
    const arr = Object.values(data).find(Array.isArray);
    rows = arr ?? [data];
  } else rows = [data];
  let objs = rows.flatMap((r) => (Array.isArray(r) ? r : [r])).filter((r) => r && typeof r === 'object' && !Array.isArray(r));
  if (!objs.length) {
    // Rows are plain values (for example a list of strings): write them as a value column.
    const primitives = rows.filter((r) => r !== null && r !== undefined && r !== '');
    objs = primitives.map((r) => ({ value: typeof r === 'object' ? JSON.stringify(r) : r }));
  }
  if (!objs.length) throw new Error('No rows found for SQL output.');
  const colMap = new Map();
  for (const r of objs) for (const k of Object.keys(r)) if (!colMap.has(k)) colMap.set(k, sanitizeIdent(k, 'col'));
  const uniq = [...new Set(colMap.values())];
  const table = 'data_table';
  const lit = (v) => {
    if (v === null || v === undefined) return 'NULL';
    if (typeof v === 'number' && Number.isFinite(v)) return String(v);
    if (typeof v === 'boolean') return v ? 'TRUE' : 'FALSE';
    const s = typeof v === 'object' ? JSON.stringify(v) : String(v);
    return "'" + s.replace(/'/g, "''") + "'";
  };
  const lines = [`CREATE TABLE ${table} (` + uniq.map((c) => `${c} TEXT`).join(', ') + ');'];
  for (const row of objs) {
    const vals = [...colMap.keys()].map((k) => lit(row[k]));
    lines.push(`INSERT INTO ${table} (${uniq.join(', ')}) VALUES (${vals.join(', ')});`);
  }
  return lines.join('\n') + '\n';
}

function dataConvert(ctx) {
  const { from, to } = ctx;
  ctx.onProgress(15);
  const text = fs.readFileSync(ctx.inputPath, 'utf8');
  const data = parseData(from, text);
  ctx.onProgress(50);
  let out;
  if (to === 'json') out = JSON.stringify(data, null, 2) + '\n';
  else if (to === 'yaml') out = YAML.stringify(data);
  else if (to === 'xml') out = buildXml(data, ctx.base);
  else if (to === 'sql') out = dataToSql(data);
  else throw new Error(`Unsupported data target ${to}`);
  ctx.onProgress(85);
  fs.writeFileSync(ctx.outputPath, out, 'utf8');
  if (to === 'sql') ctx.notes.push('One table named data_table is created from the data rows.');
  ctx.onProgress(100);
}

const adapter = {
  id: 'data',
  register(reg) {
    for (const from of ['json', 'yaml', 'xml']) {
      for (const to of ['json', 'yaml', 'xml', 'sql']) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: 'data engine',
          adapter: 'data',
          loss: to === 'sql' ? 1 : 0,
          handler: dataConvert,
          handlerName: 'dataConvert',
          limitations: to === 'sql' ? ['One table named data_table is created'] : [],
        });
      }
    }
    // Plain text readable data formats: XML from any text doc is covered by the document engine.
    reg.addEdge({
      from: 'xml',
      to: 'txt',
      engine: 'data engine',
      adapter: 'data',
      loss: 1,
      handler: (ctx) => {
        fs.writeFileSync(ctx.outputPath, fs.readFileSync(ctx.inputPath, 'utf8'), 'utf8');
        ctx.onProgress(100);
      },
      handlerName: 'passthroughText',
    });
  },
};

export default adapter;
