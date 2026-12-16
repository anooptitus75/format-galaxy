export type CategoryId =
  | 'documents'
  | 'pdf'
  | 'images'
  | 'audio'
  | 'video'
  | 'spreadsheets'
  | 'presentations'
  | 'archives'
  | 'developer';

export interface CategoryDef {
  id: CategoryId;
  name: string;
  accent: string;
  formats: string[];
}

export interface FormatDef {
  id: string;
  label: string;
  name: string;
  category: CategoryId;
  accent: string;
  ext: string;
}

export const CATEGORIES: CategoryDef[] = [
  { id: 'documents', name: 'Documents', accent: '#9db8d2', formats: ['doc', 'docx', 'txt', 'rtf', 'odt', 'epub', 'html', 'md'] },
  { id: 'pdf', name: 'PDF', accent: '#e07a6e', formats: ['pdf'] },
  { id: 'images', name: 'Images', accent: '#63c7b2', formats: ['jpg', 'jpeg', 'png', 'webp', 'svg', 'tiff', 'gif', 'heic', 'avif', 'bmp', 'ico'] },
  { id: 'audio', name: 'Audio', accent: '#b092e6', formats: ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus'] },
  { id: 'video', name: 'Video', accent: '#6f9fe8', formats: ['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv', 'srt', 'vtt'] },
  { id: 'spreadsheets', name: 'Spreadsheets', accent: '#7cc98d', formats: ['xls', 'xlsx', 'csv', 'ods', 'tsv'] },
  { id: 'presentations', name: 'Presentations', accent: '#e2a765', formats: ['ppt', 'pptx', 'odp'] },
  { id: 'archives', name: 'Archives', accent: '#c0ae8a', formats: ['zip', 'rar', '7z', 'tar', 'gz', 'iso'] },
  { id: 'developer', name: 'Developer Files', accent: '#84cfe6', formats: ['json', 'xml', 'yaml', 'sql', 'py', 'js', 'css'] },
];

const NAMES: Record<string, string> = {
  doc: 'Word 97–2003 Document',
  docx: 'Microsoft Word Document',
  txt: 'Plain Text',
  rtf: 'Rich Text Format',
  odt: 'OpenDocument Text',
  epub: 'EPUB eBook',
  html: 'HTML Document',
  md: 'Markdown Document',
  pdf: 'Portable Document Format',
  jpg: 'JPEG Image',
  jpeg: 'JPEG Image',
  png: 'Portable Network Graphics',
  webp: 'WebP Image',
  svg: 'Scalable Vector Graphics',
  tiff: 'TIFF Image',
  gif: 'Graphics Interchange Format',
  heic: 'HEIF Image',
  avif: 'AVIF Image',
  bmp: 'Bitmap Image',
  ico: 'Icon File',
  mp3: 'MP3 Audio',
  wav: 'Waveform Audio',
  flac: 'FLAC Lossless Audio',
  aac: 'AAC Audio',
  m4a: 'MPEG-4 Audio',
  ogg: 'Ogg Vorbis Audio',
  opus: 'Opus Audio',
  mp4: 'MPEG-4 Video',
  mkv: 'Matroska Video',
  avi: 'AVI Video',
  mov: 'QuickTime Movie',
  webm: 'WebM Video',
  wmv: 'Windows Media Video',
  flv: 'Flash Video',
  srt: 'SubRip Subtitles',
  vtt: 'WebVTT Subtitles',
  xls: 'Excel 97–2003 Workbook',
  xlsx: 'Excel Workbook',
  csv: 'Comma-Separated Values',
  ods: 'OpenDocument Spreadsheet',
  tsv: 'Tab-Separated Values',
  ppt: 'PowerPoint 97–2003 Presentation',
  pptx: 'PowerPoint Presentation',
  odp: 'OpenDocument Presentation',
  zip: 'ZIP Archive',
  rar: 'RAR Archive',
  '7z': '7-Zip Archive',
  tar: 'TAR Archive',
  gz: 'Gzip Archive',
  iso: 'ISO Disk Image',
  json: 'JSON Data',
  xml: 'XML Document',
  yaml: 'YAML Data',
  sql: 'SQL Script',
  py: 'Python Source',
  js: 'JavaScript Source',
  css: 'CSS Stylesheet',
};

export const CATEGORY_MAP: Record<CategoryId, CategoryDef> = Object.fromEntries(
  CATEGORIES.map((c) => [c.id, c]),
) as Record<CategoryId, CategoryDef>;

export const FORMATS: Record<string, FormatDef> = {};
export const FORMAT_LIST: FormatDef[] = [];
for (const cat of CATEGORIES) {
  for (const id of cat.formats) {
    FORMATS[id] = { id, label: id.toUpperCase(), name: NAMES[id] || id.toUpperCase(), category: cat.id, accent: cat.accent, ext: id };
    FORMAT_LIST.push(FORMATS[id]);
  }
}

export const CATEGORY_INDEX: Record<string, number> = Object.fromEntries(CATEGORIES.map((c, i) => [c.id, i]));

export const GALAXY_RADIUS = 6.6;

export function localRingRadius(count: number): number {
  if (count <= 1) return 1.2;
  if (count <= 4) return 1.32;
  if (count <= 7) return 1.58;
  return 1.78;
}

export const ENGINE_LABEL: Record<string, string> = {
  sharp: 'Sharp',
  ffmpeg: 'FFmpeg',
  text: 'Document engine',
  pdf: 'PDF engine',
  sheets: 'SheetJS',
  slides: 'Slides engine',
  archive: 'Archive engine',
  data: 'Data engine',
  pipeline: 'Conversion graph',
  'sharp + SVG': 'Sharp + SVG',
  'pdfkit': 'PDFKit',
  'pdfkit layout engine': 'PDFKit layout',
  'pdf.js + sharp': 'PDF.js + Sharp',
  'pdf.js + document engine': 'PDF.js + documents',
  'pdf.js table extractor': 'PDF.js tables',
  'pdf.js + PptxGenJS': 'PDF.js + PptxGenJS',
  'pdf.js': 'PDF.js',
  'libheif + sharp': 'libheif + Sharp',
  'libheif + pdfkit': 'libheif + PDFKit',
  'document engine': 'Document engine',
  'SheetJS + PDFKit': 'SheetJS + PDFKit',
  'FFmpeg + sharp': 'FFmpeg + Sharp',
  'data engine': 'Data engine',
  'slides engine': 'Slides engine',
  'subtitle engine': 'Subtitle engine',
  'fflate + zlib + tar': 'Archive engine',
  LibreOffice: 'LibreOffice',
  Pandoc: 'Pandoc',
};
