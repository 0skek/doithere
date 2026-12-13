# 0005. COOP/COEP only on the page that needs threaded WASM

**Status:** Accepted

## Context
Multi-threaded WASM (ONNX Runtime) needs `SharedArrayBuffer`, which needs cross-origin isolation (COOP + COEP). COEP also blocks cross-origin embeds that don't opt in, such as ads and donation widgets.

## Decision
`public/_headers` sets `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` **only** on `/remove-background`. `credentialless` still allows the anonymous model-CDN fetches. The registry marks such tools with `isolated: true`.

## Consequences
- ✅ Threaded inference where it matters, and no breakage anywhere else.
- ❌ Two header regimes to keep in mind. This is documented next to the header, in the README and here.
