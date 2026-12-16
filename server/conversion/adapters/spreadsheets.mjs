// Spreadsheet adapter: XLS, XLSX, CSV, TSV, ODS, JSON, HTML, PDF.
// Multi-sheet handling, sheet selection (options.sheet), formulas kept as values in flat outputs.
import fs from 'node:fs';
import XLSX from 'xlsx';
import PDFDocument from 'pdfkit';
import { SHEET_FORMATS } from '../registry/formats.mjs';

function sheetNameFor(wb, options) {
  const sel = options.sheet;
  if (sel === undefined || sel === null || sel === '') return wb.SheetNames[0];
  if (typeof sel === 'number' || /^\d+$/.test(String(sel))) {
    const idx = Number(sel) - 1;
    if (idx < 0 || idx >= wb.SheetNames.length) throw new Error(`Sheet ${sel} does not exist. The workbook has ${wb.SheetNames.length} sheet(s).`);
    return wb.SheetNames[idx];
  }
  const name = String(sel);
  if (!wb.SheetNames.includes(name)) throw new Error(`Sheet "${name}" does not exist. Available: ${wb.SheetNames.join(', ')}`);
  return name;
}

function rowsFromArray(data) {
  if (!Array.isArray(data)) return [];
  if (!data.length) return [];
  if (Array.isArray(data[0]) || typeof data[0] !== 'object' || data[0] === null) {
    return data.map((v) => (Array.isArray(v) ? v : [v]));
  }
  const headers = [];
  for (const row of data) for (const k of Object.keys(row)) if (!headers.includes(k)) headers.push(k);
  return [headers, ...data.map((row) => headers.map((h) => (row[h] === undefined || row[h] === null ? '' : typeof row[h] === 'object' ? JSON.stringify(row[h]) : row[h])))];
}

function jsonToWorkbook(data) {
  const wb = XLSX.utils.book_new();
  const add = (name, rows) => {
    const ws = XLSX.utils.aoa_to_sheet(rows.length ? rows : [['']]);
    XLSX.utils.book_append_sheet(wb, ws, String(name || `Sheet${wb.SheetNames.length + 1}`).slice(0, 31));
  };
  if (data && typeof data === 'object' && Array.isArray(data.sheets)) {
    for (const s of data.sheets) {
      const rows = s.rows ? (Array.isArray(s.rows[0]) ? s.rows : rowsFromArray(s.rows)) : rowsFromArray(s.data || []);
      add(s.name || s.sheet, rows);
    }
  } else if (Array.isArray(data)) {
    if (data.length && data[0] && typeof data[0] === 'object' && !Array.isArray(data[0]) && Object.values(data[0]).every((v) => Array.isArray(v))) {
      // {column: [...]} style tables inside an array are not common; treat as rows
      add('Sheet1', rowsFromArray(data));
    } else add('Sheet1', rowsFromArray(data));
  } else if (data && typeof data === 'object') {
    const entries = Object.entries(data);
    const allArrays = entries.length > 0 && entries.every(([, v]) => Array.isArray(v));
    if (allArrays && entries.some(([, v]) => v.length > 0 && typeof v[0] === 'object' && !Array.isArray(v[0]) || (v.length && Array.isArray(v[0])))) {
      for (const [k, v] of entries) add(k, rowsFromArray(v));
    } else {
      const keys = entries.map(([k]) => k);
      const vals = entries.map(([, v]) => (v === null || v === undefined ? '' : typeof v === 'object' ? JSON.stringify(v) : v));
      add('Sheet1', [keys, vals]);
    }
  } else {
    add('Sheet1', [[data === null || data === undefined ? '' : data]]);
  }
  if (!wb.SheetNames.length) add('Sheet1', [['']]);
  return wb;
}

function readWorkbook(from, inputPath) {
  if (from === 'json') {
    let data;
    try {
      data = JSON.parse(fs.readFileSync(inputPath, 'utf8'));
    } catch {
      throw new Error('The JSON file could not be parsed.');
    }
    return jsonToWorkbook(data);
  }
  if (from === 'csv' || from === 'tsv') {
    const text = fs.readFileSync(inputPath, 'utf8');
    return XLSX.read(text, { type: 'string', FS: from === 'tsv' ? '\t' : ',' });
  }
  const wb = XLSX.read(fs.readFileSync(inputPath), { type: 'buffer', cellFormula: true, cellDates: false, dense: false });
  if (!wb.SheetNames.length) throw new Error('No sheets found in the source file');
  return wb;
}

function workbookToJson(wb, options) {
  const names = options.sheet ? [sheetNameFor(wb, options)] : wb.SheetNames;
  const toObjects = (ws) => {
    const aoa = XLSX.utils.sheet_to_json(ws, { header: 1, raw: false, defval: '', blankrows: false });
    if (!aoa.length) return [];
    const headers = aoa[0].map((h, i) => String(h || `column_${i + 1}`));
    return aoa.slice(1).map((r) => Object.fromEntries(headers.map((h, i) => [h, r[i] ?? ''])));
  };
  if (names.length === 1) return toObjects(wb.Sheets[names[0]]);
  return names.map((n) => ({ sheet: n, rows: toObjects(wb.Sheets[n]) }));
}

async function sheetToPdfBuffer(wb, title, options) {
  const doc = new PDFDocument({ size: 'A4', margin: 40, bufferPages: true, info: { Title: title, Creator: 'Format Galaxy' } });
  const done = new Promise((resolve, reject) => {
    const chunks = [];
    doc.on('data', (c) => chunks.push(c));
    doc.on('end', () => resolve(Buffer.concat(chunks)));
    doc.on('error', reject);
  });
  const names = options.sheet ? [sheetNameFor(wb, options)] : wb.SheetNames;
  const left = 40;
  const contentWidth = doc.page.width - 80;
  const bottom = () => doc.page.height - 46;
  let first = true;
  for (const name of names) {
    if (!first) doc.addPage();
    first = false;
    doc.font('Helvetica-Bold').fontSize(15).fillColor('#1f3a5f').text(name, left, 36, { width: contentWidth });
    doc.moveDown(0.5);
    const rows = XLSX.utils.sheet_to_json(wb.Sheets[name], { header: 1, raw: false, defval: '', blankrows: false });
    if (!rows.length) {
      doc.font('Helvetica').fontSize(10).fillColor('#666666').text('(empty sheet)', left, doc.y);
      continue;
    }
    const cols = Math.max(...rows.map((r) => r.length));
    const colWidth = contentWidth / cols;
    const fontSize = cols > 10 ? 6.5 : cols > 6 ? 8 : 9.5;
    doc.fontSize(fontSize);
    for (let r = 0; r < rows.length; r++) {
      const cells = [...rows[r], ...Array(Math.max(0, cols - rows[r].length)).fill('')].map((c) => String(c ?? ''));
      const isHeader = r === 0 || rows[0].length > 1 && r === 0;
      doc.font(isHeader ? 'Helvetica-Bold' : 'Helvetica');
      const rowH = Math.max(...cells.map((c) => doc.heightOfString(c || ' ', { width: colWidth - 6 })), 10) + 6;
      if (doc.y + rowH > bottom()) {
        doc.addPage();
        doc.y = 40;
      }
      const y = doc.y;
      if (isHeader) doc.rect(left, y, contentWidth, rowH).fill('#e9eff6');
      doc.lineWidth(0.5).strokeColor('#9fb0c2');
      doc.rect(left, y, contentWidth, rowH).stroke();
      for (let c = 1; c < cols; c++) doc.moveTo(left + c * colWidth, y).lineTo(left + c * colWidth, y + rowH).stroke();
      doc.fillColor('#111111');
      cells.forEach((c, ci) => doc.text(c, left + ci * colWidth + 3, y + 3, { width: colWidth - 6, height: rowH - 4, ellipsis: true }));
      doc.x = left;
      doc.y = y + rowH;
    }
    doc.moveDown(0.5);
  }
  doc.end();
  return done;
}

async function sheetConvert(ctx) {
  const { from, to } = ctx;
  ctx.onProgress(10);
  const wb = readWorkbook(from, ctx.inputPath);
  ctx.onProgress(40);
  const multi = wb.SheetNames.length > 1;
  if (multi && (to === 'csv' || to === 'tsv')) {
    ctx.notes.push(`The workbook has ${wb.SheetNames.length} sheets. Only "${sheetNameFor(wb, ctx.options)}" was written to ${to.toUpperCase()}. Use XLSX or JSON to keep all sheets.`);
  }
  if ((['xls', 'xlsx', 'ods'].includes(from)) && ['csv', 'tsv', 'json', 'html'].includes(to)) {
    ctx.notes.push('Formulas are written as their last calculated values. Macros and charts are not kept.');
  }
  if (to === 'csv' || to === 'tsv') {
    const ws = wb.Sheets[sheetNameFor(wb, ctx.options)];
    const out = XLSX.utils.sheet_to_csv(ws, { FS: to === 'tsv' ? '\t' : ',', blankrows: false });
    fs.writeFileSync(ctx.outputPath, out, 'utf8');
  } else if (to === 'json') {
    const data = workbookToJson(wb, ctx.options);
    fs.writeFileSync(ctx.outputPath, JSON.stringify(data, null, 2) + '\n', 'utf8');
  } else if (to === 'html') {
    const html = XLSX.write(wb, { bookType: 'html', type: 'string' });
    fs.writeFileSync(ctx.outputPath, html, 'utf8');
  } else if (to === 'pdf') {
    const buf = await sheetToPdfBuffer(wb, ctx.base, ctx.options);
    fs.writeFileSync(ctx.outputPath, buf);
  } else if (['xlsx', 'xls', 'ods'].includes(to)) {
    const data = XLSX.write(wb, { bookType: to, type: 'buffer' });
    if (from === 'xls' || from === 'xlsx') {
      const hasCharts = false;
      if (hasCharts) ctx.notes.push('Charts are not kept.');
    }
    fs.writeFileSync(ctx.outputPath, data);
  } else {
    throw new Error(`Unsupported spreadsheet target ${to}`);
  }
  ctx.onProgress(100);
}

const adapter = {
  id: 'spreadsheets',
  register(reg) {
    for (const from of SHEET_FORMATS) {
      for (const to of [...SHEET_FORMATS, 'json', 'html', 'pdf']) {
        if (from === to) continue;
        reg.addEdge({
          from,
          to,
          engine: to === 'pdf' ? 'SheetJS + PDFKit' : 'SheetJS',
          adapter: 'spreadsheets',
          loss: 1,
          handler: sheetConvert,
          handlerName: 'sheetConvert',
          supports: ['sheet', 'pages'],
          limitations: ['Macros and charts are not kept', 'Flat formats keep one sheet unless XLSX/JSON is used'],
        });
      }
    }
    for (const to of ['xlsx', 'xls', 'csv', 'tsv', 'ods', 'html', 'pdf']) {
      reg.addEdge({
        from: 'json',
        to,
        engine: to === 'pdf' ? 'SheetJS + PDFKit' : 'SheetJS',
        adapter: 'spreadsheets',
        loss: 1,
        handler: sheetConvert,
        handlerName: 'sheetConvert',
        supports: ['sheet'],
        limitations: [],
      });
    }
  },
};

export default adapter;
