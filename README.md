# DoItHere

Free file tools that run entirely in the browser. Nothing is uploaded, there's no sign-up and no limits, and the background remover runs its AI model on your own device.

Live at [doithere.site](https://doithere.site).

Name and tagline live in `src/site.ts` and `public/manifest.webmanifest`. Write it **DoItHere** anywhere people see it; lowercase `doithere` is for URLs only, because it misreads.

For how it fits together, see [ARCHITECTURE.md](ARCHITECTURE.md) and the decision records in [docs/adr/](docs/adr/).

## Tools

### Images

| Tool | Route | How it works |
| --- | --- | --- |
| Compress image | `/compress-image` | MozJPEG / WebP / AVIF / OxiPNG compiled to WASM. "Target size" binary-searches quality, then downscales if even the lowest quality is too big |
| Resize image | `/resize-image` | pica (Lanczos3 + unsharp), pixels / percent / social presets |
| Convert format | `/convert-image` | HEIC (libheif WASM), JPG, PNG, WebP, AVIF; alpha is flattened to white for JPG |
| Crop, rotate & flip | `/crop-image` | Free or fixed-ratio crop box (corner handles, arrow keys), 90° turns, mirroring; crops the full-resolution pixels |
| View & remove metadata | `/remove-exif-metadata` | exifr to read; lossless segment/chunk stripping for JPG and PNG; rotated photos are baked upright |
| Blur & redact | `/blur-redact-image` | Black box (default, safest), pixelate or blur. Preview on a screen-sized copy, full-size render on download; the output is redrawn, so no metadata survives |
| Watermark images | `/watermark-image` | Batch text watermark, 9 positions or tiled; canvas text, so any script works |
| Photo collage | `/photo-collage-maker` | 2-25 photos, cover-fit cells, the last row stretches to fill; 2400 px JPG |
| Favicon generator | `/favicon-generator` | From a logo or 1-2 letters/emoji: a PNG-in-ICO (16/32/48) written byte by byte, apple-touch-icon, 192/512 icons, manifest and `<head>` snippet, zipped |
| QR code generator | `/qr-code-generator` | Link, Wi-Fi, vCard, email, text (uqr). Warns about low colour contrast; PNG or SVG. Wi-Fi passwords are never saved |
| Image to ASCII | `/image-to-ascii` | Canvas sampling, 4 character sets, colour; TXT / PNG / HTML |
| Remove background | `/remove-background` | transformers.js in a worker, WebGPU or WASM. Best: BiRefNet-lite 512 (MIT, fp16, 94 MB, any subject). Light: MODNet (Apache-2.0, people only), picked automatically on low-memory or save-data devices and after an out-of-memory error |

### PDF

| Tool | Route | How it works |
| --- | --- | --- |
| Merge PDF | `/merge-pdf` | pdf-lib `copyPages`; images become pages; drag or arrow-key reorder |
| Organize pages | `/organize-pdf-pages` | pdf.js thumbnails; pages copied with a rotation flag, so nothing is re-encoded |
| Split PDF | `/split-pdf` | Pick pages, one PDF per range, or every page as a ZIP |
| Compress PDF | `/compress-pdf` | "Make smaller" re-renders pages with pdf.js and encodes them with MozJPEG, with an optional KB limit shared across pages. "Keep text" is a lossless re-save with object streams |
| JPG to PDF | `/jpg-to-pdf` | JPG/PNG embedded byte for byte (EXIF-rotated JPGs and other formats are re-encoded); A4, Letter, Legal or image-sized pages |
| PDF to JPG | `/pdf-to-jpg` | pdf.js at 72/150/300 dpi, JPG or PNG, zipped |
| Add page numbers | `/add-page-numbers-to-pdf` | 6 positions, 4 styles, start page and number. Drawn relative to the page as displayed, so `/Rotate` and landscape pages come out right |
| Watermark PDF | `/watermark-pdf` | Diagonal, across or tiled text. Optional "burn in" rasterises pages so the mark can't be removed |
| Sign PDF | `/sign-pdf` | Draw, type, or photograph a signature (paper is made transparent with a luminance ramp); drag and resize it on the page. This is an image signature, not a DSC/Aadhaar eSign, and the FAQ says so |
| Fill PDF form | `/fill-pdf-form` | pdf-lib AcroForm: text, multi-line, checkboxes, radios, dropdowns, lists; optional flatten. XFA is dropped so viewers show the filled values |
| PDF to text | `/pdf-to-text` | pdf.js `getTextContent`; line breaks rebuilt from end-of-line flags and baseline jumps. Scanned pages are flagged, since there's no OCR |

Page numbers and the watermark share `components/PdfStamp.tsx`. Its preview copies only the visible page into a scratch PDF, stamps that and renders it, so the preview is the real output even for long files.

### India: exams, forms and payments

Exam photo/signature resizer (`/exam-photo-signature-resizer`, plus a static page per exam, with specs taken only from official notifications), photo + signature merger, document scanner (page detection and perspective correction in plain JS), passport photo sheet (3.5x4.5 cm and others at 300 dpi, with cut lines), UPI QR with a printable standee, and GST invoice and rent receipt PDFs.

### Shared across tools

Drop zone with magic-byte type detection (also picks up a file chosen before the page hydrated), paste anywhere, batch mode with ZIP download, a worker pool sized to the device, command palette (Ctrl+K), recent tools, a live "0 bytes uploaded" counter, before/after slider, one static SEO page per tool with FAQ/HowTo schema, sitemap, and offline support through a service worker.

## Running it

```bash
npm install          # if onnxruntime-node fails, see below
npm run dev          # http://localhost:4321
npm run build        # dist/, then the file-size and JS budget checks
npm test             # unit tests (Vitest)
npm run lint         # oxlint
npm run verify       # typecheck, lint, unit tests, build: the first CI job
```

`onnxruntime-node` downloads a native binary during install, and the browser build never uses it. If that step fails, install everything else, then run `npm install --ignore-scripts @huggingface/transformers`.

pdf.js data files (CMaps, standard fonts, WASM decoders) are served from `/pdfjs/` on our own origin; `scripts/copy-pdfjs.mjs` copies them in before `dev` and `build`.

## Adding a tool

1. Add an entry to `src/tools/registry.ts` (slug, copy, FAQ, accepted types). The page, sitemap entry, palette entry and drop suggestions all come from it.
2. Write `src/components/tools/YourTool.tsx`. For multi-file tools, write a `process(job, settings)` function and use `useBatch`, which handles concurrency, re-runs on settings changes and stale results.
3. Add it to `COMPONENTS` in `src/components/ToolApp.tsx`. The registry test fails until you do.

## Deploying (Cloudflare Pages)

- Build command `npm run build`, output `dist`, env `SITE_URL=https://yourdomain.com` and `NODE_VERSION=24`. The production branch on the Pages project is `main`.
- After a deploy, check every page answers `200` (and an unknown path `404`): `npx wrangler pages deployment list --project-name doithere` shows what's live. Test `_headers` locally with `npx wrangler pages dev dist`; `astro preview` ignores that file.
- `public/_headers` sends a Content-Security-Policy whose `connect-src 'self'` stops page code from sending requests to any other server: the privacy claim, enforced by the browser. Only `/remove-background` and its worker may also reach `huggingface.co` and `cdn.jsdelivr.net`. Adding analytics or any other third-party script means adding its host there, and saying so on `/privacy`. Keep one block per path in `_headers`: when a path repeats, Pages keeps only the last block.
- Share images (`/og/<page>.png`, 1200x630) are rendered at build time by `src/pages/og/[slug].png.ts` (satori + resvg, Bricolage from `@fontsource/bricolage-grotesque`). Tool and exam pages get theirs automatically; other pages use `/og/home.png`.
- `public/_headers` sets COOP/COEP only on `/remove-background`, which needs threaded WASM. Don't make it site-wide: it breaks ad and donation embeds. Scripts under `/_astro/` also send COEP, because Chrome refuses to start a worker from an isolated page unless the worker script carries it too.
- `scripts/postbuild.mjs` deletes the unused 26 MB onnxruntime binary Vite copies in, and fails the build if any file is over Pages' 25 MiB limit.

### Third-party requests

Everything is self-hosted except the background remover, which downloads:
- the model from `huggingface.co`, and
- the ONNX Runtime WASM from `cdn.jsdelivr.net` (the transformers.js default, version-pinned).

No user data goes with either request, and both are cached after the first use. To self-host the models, mirror `studioludens/birefnet-lite-512` and `Xenova/modnet` at the revisions pinned in `src/workers/bgRemove.worker.ts` to R2 and set `PUBLIC_MODEL_HOST`. The BiRefNet export lives in one person's repo, so mirroring it is worth doing.

## Tests

**Unit tests** (`tests/unit/`, Vitest, well under a second): file type sniffing, Indian number words, page-range parsing, the concurrency limiter, stale-chunk detection, and a registry check (every tool has a component and vice versa, unique URL-safe slugs, description lengths, exam presets with a source and a sane KB range).

**Budgets** that fail the build: no file over 25 MiB (`scripts/postbuild.mjs`), and no page with more than 100 KB of gzipped JS before interaction (`scripts/perf-budget.mjs`). The budget script follows static imports only, so lazily loaded tool code doesn't count. Override it with `JS_BUDGET_KB`.

**End-to-end tests** drive every tool in Chromium against the production build, and check the files that come out, mostly with independent tools:

| Suite | Covers |
| --- | --- |
| `tests/e2e_image.py` | Image tools: the target size really lands under 50 KB, metadata stripping leaves pixels identical, rotation, transparency, ZIP, palette, mobile overflow |
| `tests/e2e_india.py` | Exam resizer, merger, scanner, UPI, invoices |
| `tests/e2e_pdf.py` | PDF tools, plus "no request goes to another origin" |
| `tests/e2e_edit.py` | Page numbers, watermark, crop, QR codes (decoded with OpenCV; rotated pages rasterised to check placement) |
| `tests/e2e_sign_redact.py` | A signature drawn with the mouse lands in the right spot on rotated pages; redacted pixels are really gone |
| `tests/e2e_print_forms.py` | Filled form values read back with pypdf, the .ico opened with Pillow, print sheets measured in pixels |

```bash
npm run build && npx astro preview --port 4321 &
pip install playwright pillow numpy opencv-python-headless pypdf && playwright install chromium
sudo apt install poppler-utils      # used by the India and PDF suites
for t in image india pdf edit sign_redact print_forms; do python3 tests/e2e_$t.py || break; done
```

CI (`.github/workflows/ci.yml`) runs typecheck, lint, unit tests and the build with its budgets, then all the e2e suites against that same `dist/`.

## Known gaps

- Two e2e checks currently fail: the image suite can't find the format `<select>`, and dropping a PDF on the home page doesn't show "Compress PDF" in the suggestions.
- The background remover isn't covered by the e2e suites, because they don't download the model. It was last checked by hand in headless Chromium.
- No upscaler or smart crop yet.
- PWA icons come from `scripts/make-icons.mjs`; re-run it if `favicon.svg` changes.
- No Android "Share to" target. A POST share target would send the file to the server whenever the service worker isn't running, so it needs a privacy decision first.
- Password-protected PDFs are refused with an explanation; there's no unlock tool.
