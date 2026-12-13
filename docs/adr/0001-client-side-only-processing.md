# 0001. All file processing runs in the browser; no backend

**Status:** Accepted

## Context
The audience uploads ID photos, signatures, invoices and signed PDFs, which are some of the most sensitive files people have. Hosted converters ask users to trust a server they can't inspect. A server would also cost money per file and need scaling, abuse handling and data-retention policy.

## Decision
No application server. Every transformation (codecs, PDF editing, AI background removal) runs on the user's device, through WebAssembly, Web Workers, Canvas and WebGPU. The site is static files on a CDN.

## Consequences

Gains:
- There is no server that could keep a copy, so the privacy claim can be checked: `PrivacyCounter` patches `fetch`/XHR/`sendBeacon` and shows bytes uploaded, and the e2e tests fail if a request goes to another origin.
- Hosting cost doesn't grow with usage and there's nothing to scale. The site also works offline.

Costs:
- Performance is bounded by the user's device. This is mitigated by device-sized worker pools, a lighter AI model on low-memory devices, and pixel limits (ADR-0004).
- Large dependencies (codecs, pdf.js, ONNX Runtime) ship to the client, so code splitting and a JS budget are mandatory (ADR-0003, ADR-0006).
- No server-side OCR or heavy ML, so features have to fit what a browser can do.
