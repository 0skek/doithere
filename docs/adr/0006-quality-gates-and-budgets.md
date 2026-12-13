# 0006. Layered tests, verified with independent decoders, plus build-time budgets

**Status:** Accepted

## Context
The outputs are files people submit to exam portals, tax records and banks. "The download button worked" is not enough: a QR code must scan, a filled form must read back, and a redaction must actually remove pixels. Silent regressions in bundle size or file size would hurt users without any test failing.

## Decision
1. **Unit and contract tests** (Vitest, under a second): pure logic and the registry contract (ADR-0002).
2. **End-to-end tests** (Playwright, about 200 checks) against the *production build*. Outputs are checked with independent tools, not with our own code: OpenCV decodes QR codes, pypdf reads form fields, Pillow opens .ico files, and pixel sampling checks redaction and signature placement on rotated pages. A test also asserts that no request goes to another origin.
3. **Build-time budgets that fail the build:** every file under 25 MiB (the CDN limit), and every page's initial JS under 100 KB gzip.
4. **CI** runs them in order of cost: fast gates first, then e2e against the exact artifact that was built.

## Consequences

Gains:
- Tests check the *outcome* the user cares about, and performance regressions fail before merge.

Costs:
- The e2e suite needs Python and system packages (poppler). CI installs them, and the README lists them for local runs.
