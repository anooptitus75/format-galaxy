# Format Galaxy

Format Galaxy is a Windows desktop app for file conversion. It has a 3D "format galaxy" interface built with React and Three.js. The app runs a local conversion server on your PC; files stay on your machine.

It uses a conversion graph. A planner finds a path from your source format to your target format. Some pairs convert in one step. Other pairs use real intermediate steps, for example `DOCX → PDF → JPG` or `JSON → XLSX → PDF`. The app shows a path only when a real engine can do every step.

## Features

- **969 supported format pairs** across 48 source formats.
- **PDF hub:** PDF converts to 27 formats. This includes images, documents, spreadsheets, data and slides.
- **Smart steps:** PDF to DOCX keeps headings, paragraphs, lists, tables and images. PDF to XLSX/CSV pulls out tables as real cells. Scanned PDFs use OCR (text from pictures). Password-protected PDFs work when you give the password.
- **Options:** page range, DPI, OCR mode, size, frame rate, bitrate, sample rate, sheet selection and fit mode. Options show only when they apply.
- **Quality profiles:** High, Balanced and Small.
- **Checks on every step:** the engine checks each output file before the next step starts.
- **Queue and cancel:** 2 jobs run at once. You can see the queue and cancel a job.
- **Safe by design:** the source file is never overwritten. Work files are removed after each job.

## Supported formats

| Category | Formats |
| --- | --- |
| Images | JPG, JPEG, PNG, WEBP, GIF, TIFF, AVIF, BMP, ICO, SVG, HEIC (input only) |
| Documents | DOCX, ODT, RTF, TXT, HTML, MD, EPUB |
| PDF | PDF (input and output) |
| Spreadsheets | XLS, XLSX, CSV, TSV, ODS |
| Presentations | PPTX, ODP |
| Data | JSON, YAML, XML, SQL (output only) |
| Audio | MP3, WAV, FLAC, AAC, M4A, OGG, OPUS |
| Video | MP4, MKV, AVI, MOV, WEBM, WMV, FLV |
| Subtitles | SRT, VTT |
| Archives | ZIP, TAR, GZ |

DOC, PPT, RAR and 7Z appear only when LibreOffice or 7-Zip is installed on the PC. See `backend/tests/report/capability-matrix.md` for the full pair matrix.

## Requirements

- Windows 10 or 11 (64-bit)
- Node.js 20 or newer (tested with Node 24)
- FFmpeg and FFprobe on `PATH` for audio and video conversions. Other conversions do not need FFmpeg.

## Run the app in development

```bash
npm install
npm run dev
```

Open `http://127.0.0.1:5173` in your browser. The API runs on `http://127.0.0.1:8787`.

To run the Electron desktop window in development:

```bash
npm run build
npm run electron
```

To serve the built UI from the local server only:

```bash
npm run start
```

## Build the Windows installer

```bash
npm run dist
```

This builds the UI and runs electron-builder. The installer is written to:

```
release/Format-Galaxy-Setup-1.0.0.exe
```

The build takes about 8 to 10 minutes. It also makes an unpacked copy at `release/win-unpacked/Format Galaxy.exe`. The installer is not code-signed, so Windows SmartScreen can show a warning.

## Tests

```bash
npm run typecheck
npm run build
npm run test:features
npm run test:conversions
```

- `test:features` runs 48 focused feature tests (OCR, passwords, page ranges, tables, animation, cancel, corrupt files and more).
- `test:conversions` tests all 969 pairs and writes reports to `backend/tests/report/`.

Last results: 48/48 feature tests passed. 957 of 969 pairs passed, 0 failed, and 12 need a file with a subtitle stream to check (video to SRT/VTT). Details are in `CONVERSION_REPORT.md`.

## Project layout

```
src/                 React + Three.js user interface
electron/            Electron main process (starts the local API and opens the window)
server/index.mjs     HTTP API, job queue, cancel
server/conversion/   Conversion engine
  registry/          Format list and adapter edges
  planner/           Loss-aware path search (direct first, max 3 steps)
  pipeline/          Step runner, progress, cleanup
  validation/        Output file checks
  adapters/          Images, PDF, documents, spreadsheets, presentations,
                     audio, video, subtitles, archives, data, external tools
backend/tests/       Fixtures, feature tests, full matrix runner, reports
CONVERSION_REPORT.md Full engine report: design, results, limitations
```

## Local API

The desktop app starts the API by itself. You can also call it directly:

- `GET /api/capabilities?details=1` lists formats, direct pairs, graph and plan info.
- `GET /api/plan?from=pdf&to=docx` shows the path for a pair.
- `POST /api/convert?to=png` with the file bytes as the body and `X-File-Name` as a header starts a job. It returns a `jobId`.
- `GET /api/jobs/:id` gives job status, steps and notes.
- `GET /api/jobs/:id/file` downloads the result.
- `POST /api/jobs/:id/cancel` cancels a queued or running job.

Options go in the query string: `pages`, `dpi`, `ocr`, `password`, `width`, `height`, `fps`, `bitrate`, `sampleRate`, `sheet`, `fit`, `quality`.

## Known limitations

- DOC, PPT, RAR, 7Z, ISO and RAW files are not supported unless the needed tool (LibreOffice or 7-Zip) is installed.
- HEIC/HEIF files can be converted to other formats, but the app cannot create HEIC output.
- LibreOffice and Pandoc adapters exist, but they were not tested on the build machine because those programs were not installed. Extra pairs appear only when the tools are found on `PATH`.
- PDF to DOCX/ODT/HTML/MD/EPUB rebuilds the layout from text positions. Complex layouts are simplified.
- PDF to PPTX puts each page as a picture with text in the notes. The slides are not editable shapes.
- PDF table detection uses text alignment. Tables with no clear alignment can fall back to text lines.
- Without LibreOffice, Office layout is simplified. Macros, charts and themes are not kept.
- OCR uses Tesseract.js and reads English only. The model downloads on first use and is cached in the system temp folder.
- Video to image gives the first frame only. There is no video to image sequence and no image sequence to video.
- Video to SRT/VTT needs a subtitle stream inside the file. Without one, the job stops with a clear error.
- Animated images keep their frames only for formats that support animation. Other targets keep the first frame and say so in the notes.
- SVG output contains an embedded PNG picture, not vector tracing. BMP output has no transparency (it is flattened to white).
- Uploads to the HTTP API are held in memory (4 GB limit). Large videos and PDFs are then handled as files on disk by FFmpeg and pdf.js.
- The Windows app now has its own galaxy icon. The installer is still unsigned.
