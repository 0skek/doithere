# 0001. All file processing runs in the browser; no backend

**Status:** Accepted

## Context
The audience uploads ID photos, signatures, invoices and signed PDFs, which are some of the most sensitive files people have. Hosted converters ask users to trust a server they can't inspect. A server would also cost money per file and need scaling, abuse handling and data-retention policy.

## Decision
No application server. Every transformation (codecs, PDF editing, AI background removal) runs on the user's device, through WebAssembly, Web Workers, Canvas and WebGPU. The site is static files on a CDN.

## Consequences
- ✅ Privacy is structural, not a policy promise. It is *demonstrated*: `PrivacyCounter` patches `fetch`/XHR/`sendBeacon` and shows bytes uploaded, and e2e tests assert that no request goes to another origin.
- ✅ Hosting cost does not depend on usage, there is nothing to scale, and the site works offline.
- ❌ Performance is bounded by the user's device. This is mitigated by device-sized worker pools, a lighter AI model on low-memory devices, and pixel limits (ADR-0004).
- ❌ Large dependencies (codecs, pdf.js, ONNX Runtime) ship to the client, so code splitting and a JS budget are mandatory (ADR-0003, ADR-0006).
- ❌ No server-side OCR or heavy ML. Features are chosen to fit the browser.
