# PT-ADV-008: local PDF password-protection foundation

This is an engine integration and browser verification fixture, not a catalog tool. Unlocking (#196), the real user flow and accessibility copy (#197), and launch verification remain separate. The standard Pages build never imports the protection adapter and does not publish the fixture, its worker, or its WASM.

## Contract

- `protectPdf(input, settings, signal?)` returns a new AES-256 revision 6 PDF, with a nonempty open password, a distinct nonempty owner password, and explicit printing, editing, and extraction flags. The flags express PDF reader permissions, which some applications may ignore; they are not document access control. The open password controls reading. No password recovery is provided.
- Passwords are checked before worker startup, without trimming or displaying them. Invalid Unicode, NUL, more than 127 UTF-8 bytes, and credential pairs equivalent in Unicode normalization are rejected rather than truncated. The qpdf argument vector uses fixed filenames and option names. There is no shell command, document-driven command, password URL, or user-facing parser diagnostic.
- The worker transfers a private byte copy while leaving the source unmodified, operates on a transient in-memory filesystem and rejects unsupported, malformed, encrypted, or signature-indicated inputs rather than rewriting a signed file. It refuses inputs over 50 MiB or 300 pages, rejects outputs over 100 MiB, times out after 30 seconds, and can be canceled by terminating the worker. Browser limits and malformed compressed data can still exhaust memory below these bounds. This is not a document sanitizer.
- The worker's code and WebAssembly are local site assets. Selected document bytes and passwords are not sent elsewhere or written to browser storage. The worker is single-use, removes transient files and drops references; the browser's heap is not guaranteed securely erased. The caller must clear password fields, results, and download URLs on replacement, cancellation, reset, and route exit. The test fixture uses only synthetic documents and test passwords.

## How to verify

Install Node.js and the project dependencies, Chromium via Playwright (or set `PDF_TOOLS_CHROMIUM_PATH` to an installed executable), and native qpdf (e.g. `brew install qpdf` on macOS, or set `PDF_TOOLS_QPDF_PATH`). Then run:

```sh
cd app
npm ci
npx playwright install chromium
npm run test:protect-engine -- --output node_modules/.protect-test-results
npm run build
```

The test-only Vite build goes under `app/node_modules/.protect-test-dist`, not `app/dist`. The real browser transfers the original fixture and downloads the new PDF. A separate native qpdf executable verifies AES-256, owner and user authentication, wrong/missing-password refusal, and reader flags; PDF.js independently reads the preserved two pages from the locally decrypted copy. Tests also cover randomized output, active cancellation, unsafe input refusal, and no secret in requests/logs/storage. Chrome desktop and a mobile viewport are covered; neither physical devices nor Safari was verified.

## Deployment gate (do not skip when implementing #197)

The development-only adapter version `@neslinesli93/qpdf-wasm@0.3.1` is pinned by npm integrity (ISC wrapper, published 2026-11-03) and reports embedded qpdf 12.2.0 (Apache-2.0). Despite the newer wrapper, that binary does not incorporate the current upstream hardening. The [upstream advisory list](https://github.com/qpdf/qpdf/security/advisories) includes denial-of-service fixes in PDF linearization checks; this fixture does not request `--check` or `--linearize` in the browser's untrusted-input path. The current dependency is for synthetically exercised, unpublished code only. Require a reviewed, provenance-pinned patched WASM build and review its transitive bundled notices before wiring the feature into production.

The test preview permits only same-origin script/worker/fetch under its Content Security Policy and grants `'wasm-unsafe-eval'` rather than broad `'unsafe-eval'`. This illustrates the test deployment requirements, not a claim about GitHub Pages' response headers. A release must recheck CSP and support on the target host, bundle the full applicable notices, remeasure asset and memory budgets on the new build, and independently verify encrypted bytes and unchanged content on target browsers. Validate open-password and owner-password behavior without claiming that permission flags are enforced by all readers.
