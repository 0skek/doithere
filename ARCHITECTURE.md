# DoItHere architecture

DoItHere is ~30 file tools (image, PDF, AI, India-specific forms) that run entirely in the browser. There is no application server: the site is static HTML and JS on a CDN, and user files never leave the device. That one constraint drives most of the design below. Each significant choice has an ADR in [`docs/adr/`](docs/adr/).

## System overview

```
                       ┌──────────────── build time (Astro, static) ────────────────┐
 src/tools/registry.ts ─┬─► /[tool].html  (one SEO page per tool, JSON-LD schema)   │
 (single source of      ├─► /[exam]-photo-resize.html  (from data/exam-presets.json) │
  truth, ADR-0002)      ├─► sitemap, home grid, command palette, drop suggestions    │
                        └─► contract tests (tests/unit/registry.test.ts)             │
                       └─────────────────────────────────────────────────────────────┘
                                             │ CDN (Cloudflare Pages, immutable /_astro/*)
                                             ▼
 ┌──────────────────────────── browser ─────────────────────────────────────────────┐
 │  Static HTML  +  React islands (ADR-0003)                                         │
 │    ToolApp ──lazy()──► one chunk per tool  ──► ToolErrorBoundary (stale-chunk     │
 │       │                                          recovery, crash isolation)       │
 │       ▼                                                                           │
 │  Main thread: UI, canvas previews, pdf-lib edits                                  │
 │       │ Comlink RPC, transferable buffers (zero-copy)                             │
 │       ▼                                                                           │
 │  Worker pool (ADR-0004) ── image.worker: MozJPEG/WebP/AVIF/OxiPNG WASM,           │
 │                              lazy per codec, binary-search to a KB target         │
 │                         └─ bgRemove.worker: transformers.js, WebGPU → WASM        │
 │                              model chosen by device memory, OOM fallback          │
 │  pdf.js worker (rendering)                                                        │
 │                                                                                   │
 │  Storage: IndexedDB handoff (home → tool, 60 s TTL, read-once),                   │
 │           localStorage (recents, settings — never file contents)                  │
 │  Service worker: network-first pages, cache-first hashed assets → works offline   │
 │  PrivacyCounter: patches fetch/XHR/sendBeacon, shows bytes *sent* (always 0)      │
 └───────────────────────────────────────────────────────────────────────────────────┘
```

## Request lifecycle: "compress this photo to under 50 KB"

1. **Drop.** `DropZone` takes the file from drag, paste or picker. `sniffType` reads magic bytes, because browsers report HEIC as `""` and extensions lie.
2. **Route.** On the home page, `toolsForFile(type)` suggests tools from the registry. The file is stashed in IndexedDB and the tool page picks it up once, then deletes it.
3. **Load.** `ToolApp` lazy-loads only that tool's chunk. The initial JS for every page is held under a budget (below).
4. **Decode.** On the main thread (HEIC via libheif WASM), with a 50 MP guard against tab-killing images.
5. **Encode.** The `ImageData` buffer is transferred, not copied, to a pooled worker. The worker loads only the codec it needs, then binary-searches quality to hit the byte target, and scales down if even the lowest quality is too big.
6. **Batch.** `useBatch` runs jobs with bounded concurrency, sized to `hardwareConcurrency` and `deviceMemory`. It re-runs on settings changes and drops stale results.
7. **Output.** A Blob URL download, or a ZIP built client-side (fflate). The network panel shows only static asset GETs.

## Quality gates

| Gate | Where | Catches |
| --- | --- | --- |
| Strict TypeScript | `npm run check` | type errors across UI, workers, libs |
| Lint (oxlint) | `npm run lint` | hook rule violations, dead code, suspicious expressions; missing hook deps and setState-in-effect are warnings |
| Unit + contract tests (Vitest, ~70 cases, <1 s) | `tests/unit/` | magic-byte detection, Indian number words, page-range parsing, concurrency limiter, stale-chunk detection; registry/component contract, SEO copy limits, exam presets internally consistent |
| File-size guard | `scripts/postbuild.mjs` | any file over Cloudflare Pages' 25 MiB limit (a silent deploy failure otherwise) |
| Performance budget | `scripts/perf-budget.mjs` | initial JS per page (gzip, static import graph) over 100 KB, i.e. a heavy library leaking out of its lazy chunk |
| End-to-end (Playwright, ~200 checks) | `tests/e2e_*.py` | real Chromium against the production build; outputs checked with independent decoders (OpenCV for QR, pypdf for forms, Pillow for ICO, pixel checks for redaction), plus "no request to any other origin" |
| CI | `.github/workflows/ci.yml` | all of the above on every push and PR; e2e runs only after the fast gates pass, against the exact `dist/` the first job built |

## Resilience

- **Stale deploys.** Hashed chunks are replaced on deploy, so an open tab can fail to load its tool chunk. `ToolErrorBoundary` detects chunk-load errors (Chrome, Firefox and Safari wordings), reloads once per tab (guarded against reload loops) and otherwise shows a reload button.
- **Tool crashes** are isolated to the tool panel, with a retry that remounts it. The copy tells the user their files never left the tab.
- **Worker fails to start.** Every call to the background-removal worker is raced against the worker's `error` event, so a blocked or crashed worker shows a message instead of waiting forever (see ADR-0005 for the bug that prompted it).
- **Low-memory devices.** Worker pool size and the AI model choice follow `deviceMemory` and `saveData`, and an OOM during inference falls back to the lighter model.
- **Offline.** The service worker caches pages network-first and immutable assets cache-first, and transformers.js caches models in Cache Storage.

## Extending

A new tool needs one registry entry plus one component. The contract test fails if either side is missing, so routes, sitemap, palette and suggestions cannot drift from the code.
