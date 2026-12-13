# 0005. COOP/COEP only on the page that needs threaded WASM

**Status:** Accepted

## Context
Multi-threaded WASM (ONNX Runtime) needs `SharedArrayBuffer`, which needs cross-origin isolation (COOP + COEP). COEP also blocks cross-origin embeds that don't opt in, such as ads and donation widgets.

## Decision
`public/_headers` sets `Cross-Origin-Opener-Policy: same-origin` and `Cross-Origin-Embedder-Policy: credentialless` **only** on `/remove-background`. `credentialless` still allows the anonymous model-CDN fetches. The registry marks such tools with `isolated: true`.

## Consequences

Gains:
- Threaded inference where it matters, and no breakage anywhere else.

Costs:
- Workers inherit the requirement. In late 2026 the background remover hung at 0% in Chrome: the page was isolated, but the worker script under `/_astro/` had no COEP header, so Chrome blocked it (`net::ERR_BLOCKED_BY_RESPONSE`) and the Comlink calls never returned. Fixed by sending COEP and CORP on `/_astro/*` (ignored for ordinary scripts), renaming the worker so cached copies without the header were bypassed, and racing worker calls against the worker's `error` event so a blocked worker shows a message instead of a stuck progress bar.
- Two header regimes to keep in mind. This is documented next to the header, in the README and here.
