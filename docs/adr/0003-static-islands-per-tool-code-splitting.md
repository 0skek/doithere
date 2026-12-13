# 0003. Static Astro pages with React islands, one lazy chunk per tool

**Status:** Accepted

## Context
Traffic arrives from search, one tool per visit, often on mid-range Android phones. A single-page app would ship every tool's code, including a 90 MB-class AI pipeline and several WASM codecs, to someone who wants to compress one JPEG.

## Decision
Astro renders every page to static HTML (good for SEO and first paint). Interactivity lives in React islands. `ToolApp` maps tool id to `() => import('./tools/X')`, so each tool is its own chunk, and codecs inside the worker are imported lazily per format.

## Consequences

Gains:
- The initial JS on every page is about 86–92 KB gzip, whichever tool it is. `scripts/perf-budget.mjs` enforces a 100 KB ceiling by walking the static import graph of each built page.
- Files chosen before hydration are not lost (the input is in the server HTML).

Costs:
- Hashed chunks can disappear under an open tab after a deploy. Handled by `ToolErrorBoundary`, which detects chunk-load errors and reloads once.
