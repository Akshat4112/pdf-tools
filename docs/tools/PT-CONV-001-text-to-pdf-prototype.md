# PT-CONV-001: TXT to PDF (nonproduction prototype)

The isolated TypeScript writer takes file bytes and returns a fresh PDF with
selectable text. It is not registered, routed, or bundled into the application
entry point. There is no upload, remote dependency, or new font asset.

- Accepts strict UTF-8, an optional leading BOM, LF and CRLF (a lone CR is also
  interpreted as a line break). Each tab becomes four spaces. Keeps blank
  lines, styles an optional single heading at the start, and supports A4 and
  Letter. Visual line wrapping is not an exact text round-trip; the source
  file is never edited.
- Embeds the project's existing PDFToolsSans (an OFL-1.1 Noto Sans derivative;
  see `licenses/overlay-font.txt`). Latin ligatures and kerning are disabled
  for straightforward width measurement and extraction. Accepts only simple
  Latin and selected punctuation that are actually present in this font.
  Unsupported characters are reported by Unicode code point, with no silent
  replacement. Combining marks, emoji, bidirectional and complex script
  layout, and arbitrary fonts are out of scope.
- Caps inputs at 256 KiB and 100,000 normalized UTF-16 code units (including
  tab expansion). An optional heading is at most 120 code units. Uses measured
  glyph widths, breaks long tokens without dropping characters, and rejects
  layouts beyond 120 pages instead of returning a partial document.
- Tests verify input policy, glyph refusal, two paper sizes, the embedded font,
  wrapping and page limits. An independent checker extracts the exact fixture
  text, including all 1,024 long-token characters and 96 ordered rows, and
  renders every page to check ink bounds and heading placement.

Before wiring this into a public workflow, design input/preview/error controls
and cancellation, check accessibility and mobile resource limits, and add
reopen-based output checks in the actual job flow. This is not a general
translation, PDF/A or PDF accessibility claim.

To emit local verification PDFs (Python side dependencies: PyMuPDF and Pillow):

```sh
export PDF_TOOLS_TEXT_PROOF_DIR="$PWD/proof-output"
(cd app && npx vitest run src/__tests__/textPdfPrototype.test.ts)
python scripts/verify-text-pdf-prototype.py proof-output
```

## Local release candidate

`app/candidates/txt-to-pdf.html` is a standalone candidate entry. It uses
a cancellable local worker, bounded UTF-8 parsing and measured Latin-font layout,
an independent PDF.js page-count check and a separate verified download. The
selected source is never written or uploaded. An unsupported selection, glyph,
layout, failed readback or cancellation has no download. Source bytes and PDF
bytes use the same local-only boundary; no external font or model is required.

From `app/`, with locked dependencies installed:

```sh
npx tsc -p tsconfig.converter-candidates.json
npx vite build --config vite.converter-candidates.config.ts
npx playwright test -c playwright.converter-candidates.config.ts
```

The tests use PyMuPDF on actual browser downloads (install it into the
`python3` environment) and Chromium desktop + Pixel emulation. The candidate
build writes only `dist-converter-candidates`; GitHub Pages serves the normal
`dist` instead. Neither the registry nor the sitemap advertises this candidate.
Native mobile and assistive-technology testing and the preceding R4 release
dependency remain open. No OCR, RTL, combining marks, emoji, or arbitrary
Unicode shaping is supported. Input tabs display as four spaces.

The cancellation regressions cover two stages: before the conversion worker
loads, and after the writer produces bytes while the independent PDF.js worker
is starting. The latter holds just the first verifier request, cancels using
the keyboard, then releases the request and checks that no download appears.
The same selected TXT can be retried with a different heading; independent
PyMuPDF readback of that real download must contain the new heading and source
text but not the cancelled heading. Both tests use synthetic browser fixtures.
