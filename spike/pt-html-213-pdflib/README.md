# Synthetic literal HTML-block PDF-lib renderer (#213)

This complements [the native Python ReportLab feasibility receipt](../../docs/architecture/PT-CONV-009-local-html-feasibility.md), which verified fixed HTML-like text blocks in native research tools only. Here the isolated candidate uses the exact existing app PDF-lib 1.17.1 and browser-compatible pure JavaScript, with actual **Node** execution. No new dependency, production route, arbitrary HTML parse or upload, URL capture, browser/native claim or release. The other Office gates #214–216 remain distinct.

Only literal, top-level, nonnested unadorned h1/h2/p snippets in printable ASCII are supported; no attributes, comments, CSS, scripts, URLs, links, nesting, images, user fonts or generic HTML/DOM parse. Exactly five named entities decode once to plain text, markup-looking text after decoding remains literal PDF text, and numeric/unknown entity references refuse. No source bytes are inserted in DOM or evaluated as code. The serializer invokes PDF-lib text drawing only with built-in Helvetica/HelveticaBold. No HTML fidelity, preservation of styling, semantic HTML or accessibility promise.

Limits: 4,096 UTF-8 bytes, 20 blocks/page, two pages, 595 × 842 pt pages, 48 pt margins, 37 pt baseline spacing; overwide measured lines refuse, no silent clipping or wrapping. Preflight parsing and measuring all blocks occurs before adding pages. Output is a new simplified layout, not a rendered arbitrary web page.

## Actual independent evidence

Run with already-installed exact locked app dependencies and Node 24.24.0, Python 3.12 with PyMuPDF 1.26.6, Poppler pdftotext:

```sh
node spike/pt-html-213-pdflib/run.mjs /path/to/locked/app/node_modules
```

The two authored inputs produce three pages with 25 exact selectable lines, heading/font size and geometry verified in PyMuPDF, Poppler independently verifies page-level text sequence. Every generated PDF reopens without repair, no encryption, and all tested page links, annotations, widgets, images, embedded files and catalog/page action keys absent. Each second render is byte-identical. Twenty-one refusals include literal inert script/event/remote resource markers, comment/DTD/markup/attribute/nesting, unsupported entities/glyphs/whitespace, source/page/line-width limits. Only synthetic strings are processed. The harness overrides Node fetch and observes zero attempts; this is not browser/OS-wide network isolation or production security testing. Only temporary authored PDFs are written for verification and deleted in the harness; no outputs retained in Git.

The installed Chromium launcher could not execute its missing underlying binary, and no existing Playwright Chromium cache was present. No browser build/runtime, browser network intercept, actual user download, cross-browser, native Safari/device, memory or accessibility acceptance was claimed or fabricated. The code is designed for browser-compatible imports, but execution remains independently unverified there.

## Remaining gate

Keep #213 open. R4/PT-REL-004, PT-SP-006 and PT-SEC-001 remain explicit. Need an independently reviewed safe input/typed IR policy, qualified production renderer and browser harness with no user HTML execution or network, representative positive/negative corpus and limits, cancellation/preview/download/reopen, supported subset and omission disclosure, privacy and cross-browser/native validation. This narrow Node result does not imply a shipped HTML-to-PDF sanitizer or arbitrary HTML input support.
