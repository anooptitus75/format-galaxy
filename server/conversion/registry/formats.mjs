// Format Galaxy – format node catalog and helpers.
// Every node is a file format. Adapters connect nodes with edges.

export const CATEGORY_NAMES = {
  documents: 'Documents',
  pdf: 'PDF',
  images: 'Images',
  audio: 'Audio',
  video: 'Video',
  spreadsheets: 'Spreadsheets',
  presentations: 'Presentations',
  archives: 'Archives',
  developer: 'Data',
};

export const FORMATS = {
  // Documents
  doc: { category: 'documents', label: 'DOC', name: 'Word 97-2003 Document' },
  docx: { category: 'documents', label: 'DOCX', name: 'Microsoft Word Document' },
  odt: { category: 'documents', label: 'ODT', name: 'OpenDocument Text' },
  rtf: { category: 'documents', label: 'RTF', name: 'Rich Text Format' },
  txt: { category: 'documents', label: 'TXT', name: 'Plain Text' },
  html: { category: 'documents', label: 'HTML', name: 'HTML Document' },
  md: { category: 'documents', label: 'MD', name: 'Markdown Document' },
  epub: { category: 'documents', label: 'EPUB', name: 'EPUB eBook' },
  // PDF
  pdf: { category: 'pdf', label: 'PDF', name: 'Portable Document Format' },
  // Images
  jpg: { category: 'images', label: 'JPG', name: 'JPEG Image' },
  jpeg: { category: 'images', label: 'JPEG', name: 'JPEG Image' },
  png: { category: 'images', label: 'PNG', name: 'Portable Network Graphics' },
  webp: { category: 'images', label: 'WEBP', name: 'WebP Image' },
  gif: { category: 'images', label: 'GIF', name: 'Graphics Interchange Format' },
  tiff: { category: 'images', label: 'TIFF', name: 'TIFF Image' },
  avif: { category: 'images', label: 'AVIF', name: 'AVIF Image' },
  bmp: { category: 'images', label: 'BMP', name: 'Bitmap Image' },
  ico: { category: 'images', label: 'ICO', name: 'Icon File' },
  svg: { category: 'images', label: 'SVG', name: 'Scalable Vector Graphics' },
  heic: { category: 'images', label: 'HEIC', name: 'HEIF Image' },
  // Audio
  mp3: { category: 'audio', label: 'MP3', name: 'MP3 Audio' },
  wav: { category: 'audio', label: 'WAV', name: 'Waveform Audio' },
  flac: { category: 'audio', label: 'FLAC', name: 'FLAC Lossless Audio' },
  aac: { category: 'audio', label: 'AAC', name: 'AAC Audio' },
  m4a: { category: 'audio', label: 'M4A', name: 'MPEG-4 Audio' },
  ogg: { category: 'audio', label: 'OGG', name: 'Ogg Vorbis Audio' },
  opus: { category: 'audio', label: 'OPUS', name: 'Opus Audio' },
  // Video
  mp4: { category: 'video', label: 'MP4', name: 'MPEG-4 Video' },
  mkv: { category: 'video', label: 'MKV', name: 'Matroska Video' },
  avi: { category: 'video', label: 'AVI', name: 'AVI Video' },
  mov: { category: 'video', label: 'MOV', name: 'QuickTime Movie' },
  webm: { category: 'video', label: 'WEBM', name: 'WebM Video' },
  wmv: { category: 'video', label: 'WMV', name: 'Windows Media Video' },
  flv: { category: 'video', label: 'FLV', name: 'Flash Video' },
  srt: { category: 'video', label: 'SRT', name: 'SubRip Subtitles' },
  vtt: { category: 'video', label: 'VTT', name: 'WebVTT Subtitles' },
  // Spreadsheets
  xls: { category: 'spreadsheets', label: 'XLS', name: 'Excel 97-2003 Workbook' },
  xlsx: { category: 'spreadsheets', label: 'XLSX', name: 'Excel Workbook' },
  csv: { category: 'spreadsheets', label: 'CSV', name: 'Comma-Separated Values' },
  ods: { category: 'spreadsheets', label: 'ODS', name: 'OpenDocument Spreadsheet' },
  tsv: { category: 'spreadsheets', label: 'TSV', name: 'Tab-Separated Values' },
  // Presentations
  ppt: { category: 'presentations', label: 'PPT', name: 'PowerPoint 97-2003 Presentation' },
  pptx: { category: 'presentations', label: 'PPTX', name: 'PowerPoint Presentation' },
  odp: { category: 'presentations', label: 'ODP', name: 'OpenDocument Presentation' },
  // Archives
  zip: { category: 'archives', label: 'ZIP', name: 'ZIP Archive' },
  rar: { category: 'archives', label: 'RAR', name: 'RAR Archive' },
  '7z': { category: 'archives', label: '7Z', name: '7-Zip Archive' },
  tar: { category: 'archives', label: 'TAR', name: 'TAR Archive' },
  gz: { category: 'archives', label: 'GZ', name: 'Gzip Archive' },
  iso: { category: 'archives', label: 'ISO', name: 'ISO Disk Image' },
  // Developer / data
  json: { category: 'developer', label: 'JSON', name: 'JSON Data' },
  xml: { category: 'developer', label: 'XML', name: 'XML Document' },
  yaml: { category: 'developer', label: 'YAML', name: 'YAML Data' },
  sql: { category: 'developer', label: 'SQL', name: 'SQL Script' },
  py: { category: 'developer', label: 'PY', name: 'Python Source' },
  js: { category: 'developer', label: 'JS', name: 'JavaScript Source' },
  css: { category: 'developer', label: 'CSS', name: 'CSS Stylesheet' },
};

export const ALIASES = {
  tif: 'tiff',
  htm: 'html',
  xhtml: 'html',
  heif: 'heic',
};

export function normalizeFormat(ext) {
  const e = String(ext || '').toLowerCase().replace(/^\./, '');
  return ALIASES[e] || e;
}

export function isKnownFormat(ext) {
  return !!FORMATS[normalizeFormat(ext)];
}

export function categoryOf(ext) {
  return FORMATS[normalizeFormat(ext)]?.category || null;
}

/** File extension to use for a destination format. */
export function outExt(to) {
  const t = normalizeFormat(to);
  if (t === 'jpeg') return 'jpg';
  if (t === 'gz') return 'tar.gz';
  return t;
}

export const IMAGE_SOURCES = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'tiff', 'avif', 'bmp', 'ico', 'svg', 'heic'];
export const IMAGE_TARGETS = ['jpg', 'jpeg', 'png', 'webp', 'gif', 'tiff', 'avif', 'bmp', 'ico', 'svg'];
export const AUDIO_FORMATS = ['mp3', 'wav', 'flac', 'aac', 'm4a', 'ogg', 'opus'];
export const VIDEO_FORMATS = ['mp4', 'mkv', 'avi', 'mov', 'webm', 'wmv', 'flv'];
export const SUBTITLE_FORMATS = ['srt', 'vtt'];
export const DOC_FORMATS = ['doc', 'docx', 'odt', 'rtf', 'txt', 'html', 'md', 'epub'];
export const SHEET_FORMATS = ['xls', 'xlsx', 'csv', 'ods', 'tsv'];
export const SLIDE_FORMATS = ['ppt', 'pptx', 'odp'];
export const ARCHIVE_FORMATS = ['zip', 'tar', 'gz'];
export const DATA_TEXT_FORMATS = ['json', 'yaml', 'xml'];
