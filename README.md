# DoItHere

Free, private file tools that run entirely in the browser: no uploads, no sign-up, no limits. Even the AI runs on the user's device.

> Name and tagline live in `src/site.ts` (plus `public/manifest.webmanifest`). Always write it **DoItHere** in visible branding; lowercase `doithere` is for URLs only, because it misreads.

## What's in Wave 1

| Tool | Route | How it works |
| --- | --- | --- |
| Compress image | `/compress-image` | MozJPEG / WebP / AVIF / OxiPNG via WASM. "Target size" mode binary-searches quality, then downscales if needed |
| Resize image | `/resize-image` | pica (Lanczos3 + unsharp), pixels / percent / social presets |
| Convert format | `/convert-image` | HEIC (libheif WASM), JPG, PNG, WebP, AVIF; alpha flattened to white for JPG |
| View & remove metadata | `/remove-exif-metadata` | exifr to read; **lossless** segment/chunk stripping for JPG and PNG; rotated photos are baked upright |
| Image to ASCII | `/image-to-ascii` | Canvas sampling, 4 charsets, colour, TXT / PNG / HTML export |
| Remove background | `/remove-background` | transformers.js. Best: BiRefNet-lite 512 (MIT, fp16, 94 MB, any subject). Light: MODNet (Apache-2.0, 12–25 MB, people only) — auto on low-memory/save-data devices and as OOM fallback |

## Wave 2 — forms & exams (India)

Exam photo/signature resizer (`/exam-photo-signature-resizer` + one static page per exam, presets from official notifications only), photo + signature merger, document scanner (plain-JS page detection and perspective warp), UPI QR + standee, GST invoice and rent receipt PDFs (pdf-lib).

## Wave 3 — PDF tools

| Tool | Route | How it works |
| --- | --- | --- |
| Merge PDF | `/merge-pdf` | pdf-lib `copyPages`; images become pages; drag or arrow reorder |
| Rotate, reorder & delete pages | `/organize-pdf-pages` | pdf.js thumbnails, pdf-lib page copy + rotation flag (lossless) |
| Split PDF | `/split-pdf` | pick pages / one PDF per range / every page → ZIP |
| Compress PDF | `/compress-pdf` | "Make smaller": pages re-rendered by pdf.js and encoded by MozJPEG, optional KB limit with a shared byte budget. "Keep text": lossless re-save with object streams |
| JPG to PDF | `/jpg-to-pdf` | JPG/PNG embedded byte-for-byte (EXIF-rotated JPGs and other formats re-encoded); A4/Letter/Legal/image-shaped pages |
| PDF to JPG | `/pdf-to-jpg` | pdf.js at 72/150/300 dpi, JPG or PNG, ZIP |

## Wave 4 — everyday extras

| Tool | Route | How it works |
| --- | --- | --- |
| Crop, rotate & flip image | `/crop-image` | Free or fixed-ratio crop box (four corner handles, arrow keys), 90° turns and on-screen mirroring; crops the full-resolution pixels, encodes with the WASM encoders |
| QR code generator | `/qr-code-generator` | Link, Wi-Fi, vCard contact, email, text (uqr). Colour contrast warnings, PNG/SVG. Wi-Fi passwords are never written to storage |
| Add page numbers to PDF | `/add-page-numbers-to-pdf` | pdf-lib text layer; 6 positions, 4 styles, start page + start number. Placed on the page *as shown*, so `/Rotate` and landscape pages come out right |
| Watermark PDF | `/watermark-pdf` | Diagonal / across / repeated text, opacity, colour, page list. Optional "burn in" re-renders pages as JPEG so it can't be deleted |

The two PDF tools share `components/PdfStamp.tsx`: the preview copies only the page on screen into a scratch PDF, stamps it and renders it with pdf.js, so it shows the real output even for long files. Rotation-aware drawing lives in `lib/pdfStamp.ts`.

## Wave 5 — sign, redact, extract

| Tool | Route | How it works |
| --- | --- | --- |
| Sign PDF | `/sign-pdf` | Draw (smoothed pointer strokes), type, or photo of a signature (paper made transparent by a luminance ramp), trimmed to a PNG; drag/resize on the rendered page, "same place on every page", today's date. Image signature, **not** a DSC/Aadhaar eSign (the FAQ says so). Nothing is stored |
| PDF to text | `/pdf-to-text` | pdf.js `getTextContent`, line breaks from end-of-line flags and baseline jumps; copy or .txt; scanned pages are named, since there's no OCR yet |
| Blur & redact image | `/blur-redact-image` | Drag boxes: black box (default, safest), pixelate or blur. Live preview on a screen-sized copy, full-size render on download; output is redrawn, so no metadata |
| Watermark images | `/watermark-image` | Batch text watermark (9 positions or repeated), canvas text so any script works; uses `useBatch` + ZIP |

## Wave 6 — print, fill, combine

| Tool | Route | How it works |
| --- | --- | --- |
| Passport size photo sheet | `/passport-size-photo-maker` | Crop once with the face oval, then tile 3.5×4.5 cm / 2×2 in / 2×2.5 cm photos at 300 dpi: 8 on 4×6 in, 30 on A4, with cut lines. JPG, or a PDF whose page is the exact paper size |
| Fill PDF form | `/fill-pdf-form` | pdf-lib AcroForm: text (incl. multi-line, max length), checkboxes, radios, dropdowns, lists, grouped by page; optional flatten ("lock"); drops XFA so readers show the filled form. Flat and XFA-only PDFs are explained |
| Photo collage maker | `/photo-collage-maker` | 2–25 photos, cover-fit cells, last row stretches to fill; shape, columns, spacing, corners, background; 2400 px JPG |
| Favicon generator | `/favicon-generator` | From a logo or 1–2 letters/emoji: PNG-in-ICO (16/32/48) written by hand, apple-touch-icon (opaque), 192/512 icons, web manifest, `<head>` snippet, as a ZIP |

The drop zone also picks up a file chosen *before* its island hydrated (the input is in the server HTML), which slow phones could otherwise lose silently.

pdf.js data files (CMaps, standard fonts, WASM decoders) are served from `/pdfjs/` on our own origin: `scripts/copy-pdfjs.mjs` copies them in before `dev` and `build`.

Core platform: universal drop zone with magic-byte type detection, paste anywhere, batch mode with ZIP, worker pool sized to the device, a command palette (Ctrl+K), recents, a live "0 bytes uploaded" counter, before/after slider, a static SEO page per tool (with FAQ / HowTo / SoftwareApplication schema), sitemap, PWA/offline.

**Architecture:** see [ARCHITECTURE.md](ARCHITECTURE.md) and the decision records in [docs/adr/](docs/adr/).

## Run it

```bash
npm install                          # see note below if onnxruntime-node fails
npm run dev                          # http://localhost:4321
npm run build                        # → dist/, then the size guard and JS budget run
npm test                             # unit + contract tests (Vitest, <1 s)
npm run verify                       # typecheck + unit tests + build: what CI's first job runs
```

If `npm install` fails on `onnxruntime-node` (it downloads a native binary from NuGet), install everything else normally, then `npm install --ignore-scripts @huggingface/transformers`. The browser build never uses that package.

## Add a tool

1. Add an entry to `src/tools/registry.ts` (slug, copy, FAQ, accepted types). The page, sitemap entry, palette entry and drop-zone suggestion are generated from it.
2. Create `src/components/tools/YourTool.tsx`. For multi-file tools, write a `process(job, settings)` function and use `useBatch`; it handles concurrency, re-runs on settings change, and stale results.
3. Register the component in `src/components/ToolApp.tsx`.

## Deploy (Cloudflare Pages)

- Build command `npm run build`, output `dist`, env `SITE_URL=https://yourdomain.com`.
- `public/_headers` sets COOP/COEP **only** on `/remove-background` (threaded WASM). Don't make it site-wide: it breaks ad and donation embeds.
- `scripts/postbuild.mjs` deletes the unused 26 MB onnxruntime binary Vite copies in, and **fails the build if any file exceeds Pages' 25 MiB limit**.

### Third-party requests (be aware)

Everything is self-hosted except the background remover, which fetches:
- the MODNet model from `huggingface.co`, and
- the ONNX Runtime WASM from `cdn.jsdelivr.net` (transformers.js default, version-pinned).

Both are downloads (no user data is sent) and are cached after first use. To self-host the models, mirror `studioludens/birefnet-lite-512` and `Xenova/modnet` (at the revisions pinned in `src/workers/bgRemove.worker.ts`) to R2 and set `PUBLIC_MODEL_HOST`. Mirroring the BiRefNet export matters: it lives in an individual's repo.

## Tests

**Unit and contract tests** (`tests/unit/`, Vitest): magic-byte sniffing, Indian number words, page-range parsing, the batch concurrency limiter, stale-chunk detection, and the registry contract (every tool has a component and vice versa, URL-safe unique slugs, SEO copy lengths, exam presets with a source and consistent KB ranges). Run `npm test`.

**Budgets** fail the build: every file under 25 MiB (`scripts/postbuild.mjs`), and each page's initial JS under 100 KB gzip (`scripts/perf-budget.mjs`; it follows static imports only, so lazy tool chunks don't count; override with `JS_BUDGET_KB`).

**CI** (`.github/workflows/ci.yml`) runs typecheck → unit → build + budgets, then all e2e suites against that same `dist/`.

End-to-end tests run every tool in real Chromium against the production build: Wave 1 (`tests/e2e.py`, 24 checks: target size really lands under 50 KB, metadata stripping is pixel-identical, rotation, transparency, ZIP, palette, mobile overflow…), Wave 2 (`tests/e2e_w2.py`, 36 checks), PDF tools (`tests/e2e_w3.py`, 27 checks, including "no request to any other origin") and Wave 4 (`tests/e2e_w4.py`, 41 checks: QR codes are decoded with OpenCV, rotated PDF pages are rasterised to check placement) and Wave 5 (`tests/e2e_w5.py`, 36 checks: a signature is drawn with the mouse and found on the right spot of rotated pages, redaction pixels are checked) and Wave 6 (`tests/e2e_w6.py`, 35 checks: filled form values are read back with pypdf, the .ico is opened with Pillow, print sheets are measured in pixels).

```bash
npm run build && npx astro preview --port 4321 &
pip install playwright pillow numpy && playwright install chromium   # W2/W3 also need poppler-utils
pip install opencv-python-headless pypdf                            # W4 decodes QR codes, W6 reads form fields
python3 tests/e2e.py && python3 tests/e2e_w2.py && python3 tests/e2e_w3.py && python3 tests/e2e_w4.py && python3 tests/e2e_w5.py && python3 tests/e2e_w6.py
```

## Known gaps / next up

- Background remover end-to-end was **not** verified in CI (the build sandbox blocks the model CDN). Test it in a real browser before launch.
- Not yet built from Wave 1 spec: upscaler, smart crop.
- PWA PNG icons come from `scripts/make-icons.mjs`; re-run it if `favicon.svg` changes.
- No Android "Share to" target yet. A POST share_target would send the file to the host whenever the service worker isn't active, so it needs a privacy decision first.
- Password-protected PDFs are refused with an explanation (no unlock tool yet).
