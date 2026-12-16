# Format Galaxy — Universal Any-to-Any Conversion Engine

Generated: 2026-12-16

## 1. Summary

Format Galaxy now uses a conversion graph with a planner, real conversion adapters, output validation, quality profiles, a job queue with cancellation, and dynamic destination discovery in the UI.

| Item | Before | After |
| --- | --- | --- |
| Supported pairs | 257 | **969** (computed from the graph, all tested) |
| Direct conversion edges | 257 | **423** |
| Source formats with conversions | 41 | **48** |
| Format nodes in graph | 41 | **49** (adds SQL as data target) |
| Conversion adapters | 8 in one file | **10 modular adapters** (+ LibreOffice/Pandoc when installed) |
| PDF destinations | 5 (text documents only) | **27** |
| Conversion planner | none (fixed pair table) | graph search, max 3 steps, loss-aware |
| Output validation | none | signature + structure checks on every step |
| Queue / cancel | none / none | 2 concurrent jobs, queue positions, cancel API |

## 2. Architecture

```
server/conversion/
  registry/formats.mjs      format nodes, categories, aliases, extensions
  registry/index.mjs        adapter registration, edge store, adjacency
  planner/index.mjs         loss-aware shortest path (direct first, max 3 steps)
  pipeline/index.mjs        step execution, progress, temp folders, cleanup
  validation/index.mjs      magic bytes, ZIP container entries, JSON/XML/SVG checks
  docmodel.mjs              shared block model (headings, paragraphs, lists, tables, images)
  adapters/
    images.mjs              Sharp, heic-convert, BMP/ICO/SVG handling, image → PDF
    pdf.mjs                 pdf.js render/extract, tables, images, OCR, PPTX slides
    documents.mjs           TXT, MD, HTML, DOCX, ODT, RTF, EPUB ↔ each other and PDF
    spreadsheets.mjs        XLS, XLSX, CSV, TSV, ODS, JSON, HTML, PDF (`sheet` option)
    presentations.mjs       PPTX, ODP ↔ PDF, HTML, TXT (images through PDF)
    audio.mjs               FFmpeg audio conversion, bitrate/sample rate
    video.mjs               FFmpeg containers, audio extraction, GIF, frame, subtitles
    subtitles.mjs           SRT ↔ WebVTT
    archives.mjs            ZIP, TAR, GZ extract and repackage
    data.mjs                JSON, YAML, XML, SQL INSERT export
    external.mjs            LibreOffice (soffice) and Pandoc — only registered when found
  util/exec.mjs             process runner, abort handling
  util/ffmpeg.mjs           FFmpeg progress, duration and stream probes
  index.mjs                 public API: capabilities, plans, convertFile
server/index.mjs            HTTP API, job queue, cancel, capabilities, options
server/convert.mjs          compatibility re-export
backend/tests/              fixture factory, feature tests, full matrix runner, reports
```

Every edge declares: source, destination, engine, adapter, loss level (0–3), supported options, limitations, and the handler.

### Planner rules

1. Same format is rejected.
2. A direct edge always wins.
3. Multi-step paths use only intermediate edges with loss ≤ 1 (none or low).
4. Maximum 3 steps, no cycles.
5. Every step output is validated; a broken step stops the pipeline.
6. No path is listed unless an engine exists on this machine (LibreOffice/Pandoc edges are added only when installed).

Example paths: `DOCX → PDF → JPG`, `XLSX → PDF → PNG`, `PNG → PDF → DOCX`, `JSON → XLSX → PDF → PPTX`, `PDF → JSON → YAML`, `YAML → JSON → XLSX`.

## 3. PDF expansion

PDF now exposes 27 destinations: JPG, JPEG, PNG, WEBP, GIF, TIFF, AVIF, BMP, ICO, SVG, DOCX, ODT, RTF, TXT, HTML, MD, EPUB, XLSX, CSV, TSV, JSON, PPTX, XLS, ODS, YAML, XML, SQL.

Implemented:

- Render pages with pdf.js + `@napi-rs/canvas`; DPI 36–600 (`dpi` option).
- Page range selection (`pages=1-3,5`).
- All pages in a multi-page TIFF; all pages as an animated GIF; first selected page for single-image targets (reported in notes).
- PDF → DOCX keeps headings (font-size detection), paragraphs, tables and embedded images.
- PDF → XLSX/CSV/TSV extracts detected tables as real cells (alignment-based table detection); falls back to text lines with a note when no table is found.
- PDF → PPTX creates one slide per page with the page image and text in speaker notes.
- PDF → JSON gives page text, sizes, tables and scanned/OCR flags; JSON feeds XML/YAML/SQL through the graph.
- Scanned-vs-text PDF detection; OCR with Tesseract.js (English), `ocr=auto|on|off`.
- Password-protected PDFs: clear error message, or works when `password` is given.
- Embedded images extracted from PDF for DOCX via pdf.js operator lists.

## 4. Images

Sources: JPG, JPEG, PNG, WEBP, GIF, TIFF, AVIF, BMP, ICO, SVG, HEIC/HEIF.
Targets: JPG, JPEG, PNG, WEBP, GIF, TIFF, AVIF, BMP, ICO, SVG, PDF.

- Resize (`width`, `height`), quality profiles, DPI (`dpi` maps to metadata density), metadata kept where the format allows.
- Animated GIF/WebP/TIFF keep all frames for animated-capable targets; static targets keep the first frame and say so in the notes.
- Transparency kept for PNG/WebP/GIF/AVIF/TIFF/ICO; flattened to white for JPG/BMP with a note.
- Multi-page TIFF → PDF writes every page; PDF from images lays out an A4 page per image.
- BMP input: 24/32-bit uncompressed BMP decoder. ICO input: PNG-embedded and 32-bit DIB icons. SVG input: rasterised by Sharp. SVG output embeds a raster PNG (not vector tracing).
- HEIC/HEIF input decoded with pure-JavaScript libheif (`heic-convert`). No HEIC/HEIF encoder is available, so HEIC is a source only.
- RAW camera formats are not supported (no LibRaw dependency); the app does not claim them.

## 5. Documents

Sources: DOCX, ODT, RTF, TXT, HTML, MD, EPUB. Targets: DOCX, ODT, RTF, TXT, HTML, MD, EPUB, PDF.

- Structured block model: headings, paragraphs, lists, tables, images, page breaks.
- DOCX round trip keeps headings, lists, tables and images; DOCX → PDF renders headings, paragraphs, lists, tables and images with PDFKit.
- DOCX/ODT/HTML/MD/EPUB/RTF/TXT → images and PPTX run through `→ PDF → …` in the graph.
- DOC and PPT sources and RAR/7Z/ISO need LibreOffice / 7-Zip; edges appear only if those tools are found on PATH (`soffice`, `pandoc`). They are not installed on this test machine, so those pairs are not claimed.
- Layout is rebuilt by the built-in engines; complex page layout, columns, headers/footers and styles are simplified (listed as limitations on the edges).

## 6. Spreadsheets

Sources: XLS, XLSX, CSV, TSV, ODS, JSON. Targets: XLSX, XLS, CSV, TSV, ODS, JSON, HTML, PDF, plus images and documents through the graph.

- Multi-sheet workbooks: XLSX/ODS/XLS/JSON keep all sheets; CSV/TSV use one sheet (default first, `sheet` option by name or number).
- XLSX → JSON keeps sheet names and rows as objects; JSON → XLSX builds sheets from arrays of objects, arrays of arrays, or `{sheets:[{name, rows}]}`.
- Formulas are written as their last calculated values in flat outputs; macros and charts are not kept (reported in notes).
- Spreadsheet → PDF draws a real table per sheet with repeating headers and page breaks; → images runs through PDF rendering.

## 7. Presentations

Sources: PPTX, ODP. Targets: PPTX, ODP, PDF, HTML, TXT, plus JPG/PNG/WEBP/TIFF/… through `PDF` rendering.
PPT and PDF → PPTX are covered as described above (PPT needs LibreOffice; PDF → PPTX uses page images).

## 8. Audio, video, subtitles

- Audio: MP3, WAV, FLAC, AAC, M4A, OGG, OPUS → all audio formats (FFmpeg), bitrate and sample rate options.
- Video: MP4, MKV, AVI, MOV, WEBM, WMV, FLV → all video formats, all audio formats (audio extraction), GIF, first frame as JPG/PNG/WEBP, SRT/VTT subtitle extraction from an embedded stream.
- Options: `width`, `height`, `fps`, `bitrate`.
- Subtitles: SRT ↔ VTT.
- Video → image sequence (all frames) and image sequence → video are not supported; video → image exports the first frame and says so. Video → SRT/VTT requires an embedded subtitle stream; without one the job fails with a clear message.

## 9. Archives and data

- ZIP, TAR, GZ: extract and repackage between each other (verified round trip ZIP → GZ → ZIP). RAR, 7Z, ISO and password-protected archives are not supported as sources.
- JSON, YAML, XML ↔ each other, and → SQL (`CREATE TABLE data_table` + `INSERT` statements). SQL is an output format only.

## 10. Quality, validation, queue and API

- Quality profiles: `high` (Maximum Quality), `balanced`, `small` (Small File Size). They control image quality, audio bitrate and video CRF; custom options override bitrate/DPI/size.
- Every step output is checked for existence, non-zero size and format signature (PNG/JPEG/GIF/WebP/TIFF/BMP/ICO/AVIF/SVG/PDF/ZIP/GZ/TAR/MP3/WAV/FLAC/OGG/OPUS/AAC/M4A/MP4/MOV/MKV/WEBM/AVI/WMV/FLV/RTF), ZIP container entries (DOCX/XLSX/PPTX/ODT/ODS/ODP/EPUB), JSON parse and XML/SVG syntax.
- Job queue: max 2 conversions run at once; extra jobs wait with a queue position message. Cancel works for queued and running jobs (child processes are killed, partial outputs removed).
- Work folders are unique per job and removed after the job; the source file is never overwritten.
- CPU work uses child processes (FFmpeg/FFprobe), Sharp native threads, and a Tesseract worker thread. Large uploads are handled as files on disk, not in-memory streams for FFmpeg.
- API additions: `/api/capabilities?details=1` (caps + graph + plan metadata), `/api/plan?from=&to=`, `/api/jobs/:id/cancel`, options on `/api/convert` (`pages`, `dpi`, `ocr`, `password`, `width`, `height`, `fps`, `bitrate`, `sampleRate`, `sheet`, `fit`), job `steps`/`notes`/`plan`. Existing endpoints are unchanged.

## 11. Interface (existing 3D experience kept)

- The right panel now builds its target list from `/api/capabilities` and groups every destination by category (Documents, Images, Spreadsheets, Presentations, Data, Audio, Video, Archives), with counts and a dropdown grouped the same way.
- The selected pair shows the intermediate path (`via PDF`) and its top limitations.
- New per-conversion options appear only when relevant: PDF pages/DPI/OCR/password; width/height; frame rate; bitrate; sheet.
- Galaxy nodes and the 2D fallback still dim formats that are not valid destinations; clicking one explains that the pair is not supported.
- Conversion progress shows step information (`Step 1/2: PDF → JPG`) and a Cancel button. Success shows conversion notes (for example "only page 1 rendered").
- New galaxy formats: HTML, MD, BMP, ICO, SRT, VTT.

## 12. Test results (this machine, Windows, Node 24.19)

- Automated matrix (`npm run test:conversions`): **969 claimed pairs tested, 957 passed, 0 failed, 12 content-dependent** (video → SRT/VTT on six video formats whose test file has no subtitle stream; those jobs return the clear error and MP4 with an embedded stream passed).
  - 411 direct-edge pairs passed; 546 graph-path pairs passed.
  - Elapsed: about 2.5 minutes with concurrency 4.
- Feature suite (`npm run test:features`): **48/48 passed** — PDF page range/DPI, multi-page TIFF, PDF → DOCX headings/tables/images, PDF → XLSX real table cells, PDF → PPTX slides, scanned PDF detection & OCR, password error & password success, multi-sheet JSON, sheet selection, XLSX → PNG chain, JSON → XLSX, SVG → PNG, transparency and animation handling, ICO/BMP output, MP4 → GIF/MP3/PNG/SRT, no-subtitle error, archive round trip, DOCX → PNG chain, corrupt PNG/PDF/DOCX/JSON, unsupported pair, cancellation, 2.5 MB JSON → XLSX, HEIC → PNG.
- `npm run typecheck` and `npm run build` pass.
- HTTP API test: capabilities (PDF 27 targets), plan endpoint, PDF → PNG with page range + DPI, PDF → XLSX, DOCX → JPG two-step, options validation, unsupported pair rejection, cancel running job, PNG → PDF download.
- Files: `backend/tests/report/conversion-report.json` (every pair result), `backend/tests/report/capability-matrix.md` (D = direct, G = graph, C = content-dependent).

## 13. Known limitations (also exposed on edges)

- DOC, PPT, RAR, 7Z, ISO, RAW and HEIC output are not supported without external tools.
- LibreOffice and Pandoc adapters exist but were not exercised here because those programs are not installed.
- PDF → DOCX/ODT/HTML/MD/EPUB rebuild layout from text positions; PDF → PPTX uses page images (not editable shapes); PDF table detection is alignment-based.
- Office layout fidelity without LibreOffice is simplified; macros, charts and themes are not kept.
- OCR is English only and uses the Tesseract.js model downloaded on first use (cached in the system temp folder).
- Video → image exports the first frame only; no image-sequence-to-video.
- Large video/PDF inputs are processed at file level by FFmpeg/pdf.js; the HTTP upload itself is buffered in memory by the existing API (limit 4 GB).

## 14. Notes for the desktop build

The Windows installer built earlier does not include these engine changes yet. Run `npm run dist` to rebuild it. New npm dependencies: `tesseract.js`, `heic-convert`, `pdf-to-img`.
