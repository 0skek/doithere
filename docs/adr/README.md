# Architecture Decision Records

Short records of decisions that shape the codebase: the context, the choice, and what it costs. Format: [Michael Nygard's ADR template](https://cognitect.com/blog/2011/11/15/documenting-architecture-decisions). New decisions get the next number; superseded ones are marked, not deleted.

| # | Decision | Status |
| --- | --- | --- |
| [0001](0001-client-side-only-processing.md) | All file processing runs in the browser; no backend | Accepted |
| [0002](0002-registry-single-source-of-truth.md) | One typed registry generates pages, sitemap, palette and suggestions | Accepted |
| [0003](0003-static-islands-per-tool-code-splitting.md) | Static Astro pages with React islands, one lazy chunk per tool | Accepted |
| [0004](0004-worker-pool-comlink.md) | Heavy compute in a device-sized Comlink worker pool | Accepted |
| [0005](0005-scoped-cross-origin-isolation.md) | COOP/COEP only on the page that needs threaded WASM | Accepted |
| [0006](0006-quality-gates-and-budgets.md) | Layered tests, verified with independent decoders, plus build-time budgets | Accepted |
