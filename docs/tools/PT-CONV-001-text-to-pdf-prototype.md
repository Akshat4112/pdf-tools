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

## Dec 23 refreshed-main content readback

The candidate is still draft, isolated from production, and not a route release.
The worker now returns in-memory intended text for each output page, and the
workspace checks the reopened independent PDF.js page count **and** the actual
non-whitespace code point sequence on each page before creating a download URL.
This catches lost/substituted text or wrong-page content even when the page count
is correct. PDF text normalization is disabled for this comparison. Layout
whitespace (including nonbreaking spaces) may be normalized or inserted by PDF
readers; this is intentionally a content check, not an exact source whitespace
round-trip or pixel verification. No source or intended text appears in errors,
telemetry, persistence or network requests. Cancellation is checked between page
reads and before publication; pages and worker are cleaned up.

An additional same-page-count regression deliberately changes only the trusted
worker's expected-text manifest, leaving the PDF bytes intact. The actual
candidate refuses it and offers no download, moves focus to the retry control,
and gives the generic verification error. Unit tests cover wrong page order,
substituted accent/superscript, missing manifest and cancellation. The existing
pending-worker and independent-verifier cancellation tests are unchanged.

The current font/policy intersection is 197 code points: U+0020–U+007E,
U+00A0–U+00AC, U+00AE–U+00FF, U+2013–U+2014, U+2018–U+2019,
U+201C–U+201D and U+20AC. The actual candidate downloads a marked fixture of all
197, independently reopened by PyMuPDF with every marker and glyph in order,
ToUnicode mapping and all extracted spans in page bounds. Poppler independently
read 196 non-ASCII-space characters in a separate engine-level glyph survey;
its only normalization was U+00A0 → ASCII space. No claim is made for Latin
Extended, combining marks, CJK, Devanagari, Arabic/RTL, bidi controls, emoji,
arbitrary Unicode shaping, or user-supplied fonts. They are refused, not dropped.

A dedicated CI workflow (`Gated converter candidate verification`) now runs
candidate typecheck/build, focused units and actual-download Playwright tests
in the locked Chromium desktop and Pixel-emulated profiles, Firefox desktop
and Linux WebKit desktop. It also builds the normal custom-domain app and
asserts no candidate route is published. The pinned Playwright Noble image
matches existing browser CI. Locally supplementary Chromium 158 (not the
locked browser) passed all 12 TXT cases, including all 197 glyphs and
mismatched-text refusal on desktop and mobile emulation. Locked-browser CI,
native iOS/Android, screen-reader/zoom and preceding R4 release gates remain
separate. No merge, route publication or issue closure follows from these tests.

### Locked-browser compatibility follow-up

The first hosted candidate run passed Chromium and most Firefox cases but WebKit failed to publish verified outputs, and Firefox's same-page-count mismatch regression could not focus the retry button. PDF.js 6.4 implements `getTextContent()` with async stream iteration; the corresponding Office inverse probe directly identified WebKit's missing async-iterator capability. Candidate readback now consumes the same PDF.js stream with `getReader().read()` and normalization disabled, checking actual page text incrementally against the intended sequence and releasing/cancelling the reader. A unit and the actual all-glyph browser download exercise the reader with no async iterator. Retry focus now runs after React commits the enabled button rather than racing the render in an animation frame; download link remains explicitly focusable in keyboard order. All original browser checks remain enabled, including the Firefox focus assertion; hosted exact-head rerun is required.
