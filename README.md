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

pdf.js data files (CMaps, standard fonts, WASM decoders) are served from `/pdfjs/` on our own origin: `scripts/copy-pdfjs.mjs` copies them in before `dev` and `build`.

Core platform: universal drop zone with magic-byte type detection, paste anywhere, batch mode with ZIP, worker pool sized to the device, a command palette (Ctrl+K), recents, a live "0 bytes uploaded" counter, before/after slider, a static SEO page per tool (with FAQ / HowTo / SoftwareApplication schema), sitemap, PWA/offline.

## Run it

```bash
npm install                          # see note below if onnxruntime-node fails
npm run dev                          # http://localhost:4321
npm run build                        # → dist/, then the size guard runs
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

Both are downloads (no user data is sent) and are cached after first use. To self-host the models, mirror `studioludens/birefnet-lite-512` and `Xenova/modnet` (at the revisions pinned in `src/workers/bg.worker.ts`) to R2 and set `PUBLIC_MODEL_HOST`. Mirroring the BiRefNet export matters: it lives in an individual's repo.

## Tests

End-to-end tests run every tool in real Chromium against the production build: Wave 1 (`tests/e2e.py`, 24 checks: target size really lands under 50 KB, metadata stripping is pixel-identical, rotation, transparency, ZIP, palette, mobile overflow…), Wave 2 (`tests/e2e_w2.py`, 36 checks) and PDF tools (`tests/e2e_w3.py`, 27 checks, including "no request to any other origin").

```bash
npm run build && npx astro preview --port 4321 &
pip install playwright pillow numpy && playwright install chromium   # W2/W3 also need poppler-utils
python3 tests/e2e.py && python3 tests/e2e_w2.py && python3 tests/e2e_w3.py
```

## Known gaps / next up

- Background remover end-to-end was **not** verified in CI (the build sandbox blocks the model CDN). Test it in a real browser before launch.
- Not yet built from Wave 1 spec: upscaler, smart crop.
- PWA PNG icons come from `scripts/make-icons.mjs`; re-run it if `favicon.svg` changes.
- No Android "Share to" target yet. A POST share_target would send the file to the host whenever the service worker isn't active, so it needs a privacy decision first.
- Password-protected PDFs are refused with an explanation (no unlock tool yet).
