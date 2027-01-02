# PT-CONV-003: gated PDF-to-DOCX text reconstruction candidate

**Evaluation/local integration only.** Refs [#209](https://github.com/Akshat4112/pdf-tools/issues/209), source main baseline `cb98380360c39820d626d203d6d38ee0586b8116`, December 24, 2026. This is a separate candidate, not the public app or a duplicate of [#475](https://github.com/Akshat4112/pdf-tools/pull/475)'s synthetic, known-hash Office feasibility evaluation. It independently implements the plain-text inverse direction studied there, with the existing locked approved libraries and no dependency changes. It does **not** close the release task, expose a route, or claim faithful PDF-to-Office conversion.

## What the candidate does and does not do

Select a PDF locally, create a **new editable DOCX** from its supported selectable text, independently reopen and verify the actual generated package, and download it. Source bytes never change. The visible controls explain:

- It is for simple, unrotated, one-column, left-to-right, consistently left-aligned text on every page. New paragraphs correspond to qualifying extracted lines; explicit paragraph page-break-before markers separate source pages. This is text reconstruction, not original semantic paragraph detection or a faithful Word layout. Target readers may rewrap or repaginate the Letter-size document. Original font programs, positioning, style, annotations, navigation, attachments and PDF metadata are not copied.
- Supported extraction text is a deliberately bounded Latin/punctuation subset: U+0020–U+007E, U+00A0–U+00AC, U+00AE–U+00FF, U+2010–U+2015, U+2018–U+201D, U+2022/U+2026/U+20AC. Line and run joins reconstruct readable whitespace; source whitespace, NBSP, or physical line wrapping may be normalized. It rejects unsupported code points instead of substituting glyphs or guessing right-to-left, combining marks, emoji, or arbitrary scripts. The exporter writes Unicode XML text, not the source font program.
- This candidate **does not perform OCR**. It refuses image-only scans and pages without qualifying selectable text, mixed text/images/graphics, drawing/vector operations, multiple columns/indentation, overlapping, rotated, unsupported line geometry, annotations/forms, unsupported color/hidden text-mode operations, and copy-restricted PDFs when PDF.js exposes the restriction. Heuristics are conservative refusals, **not** a universal reliable detector of every complex or invisible PDF construct. It does not inspect or transfer attachments, run source actions or attempt passwords. Unsupported/malformed/protected inputs fail without returning a partial document.
- Hard candidate limits: 2 MiB input, 20 pages, 2,000 pt maximum page dimensions, 4,000 extracted text runs and 20,000 returned drawing operations per page, 40,000 extracted characters total, 1,200 paragraphs, 1,000 characters per paragraph, 1 MiB generated DOCX, 30-second job timeout with cancellation. PDF parser initialization/stream decompression can allocate resources before these observed-result gates; input/worker/time caps are not a measured arbitrary-PDF resource/security guarantee. Larger legitimate and unsupported inputs are refused rather than silently truncated.

The local candidate advances the plain extracted-text portion of #209. **OCR integration (#191) and preceding R4 release dependencies (#204, #171) are still open**; it is not an end-to-end OCR→DOCX or full Unicode conversion release. Native device, screen-reader/zoom, real-world representative corpus and parser resource/abuse limits still need qualification.

## Implementation and verification boundary

The candidate uses the repository's existing document safety flags and PDF.js worker adapter with `AbortSignal`, strict reading, bounded input/pages and private byte copy. It reads PDF.js text stream chunks with standard `getReader().read()` (not async stream iteration, which is unsupported in some WebKit versions), bounds accumulated items and characters incrementally and compares each page's extracted line content against the Unicode sequence of the allowed text drawing operations (non-whitespace comparison for layout spaces), and refuses unknown operators, graphics, hidden/nonblack text settings and inconsistent text geometry. This is conservative diagnostic admission, not rendering or independent source-parser fidelity proof. Only named local PDF.js worker/fonts/cmaps/wasm/ICC assets are built alongside the isolated candidate. No remote document URL, cloud processor or new font asset is introduced. Text and intermediate bytes are only in the active local job.

A dedicated short-lived serialization worker uses `fflate` to create only three owned, stored ZIP parts (`[Content_Types].xml`, `_rels/.rels`, `word/document.xml`) with exact package size preflight. It encodes escaped XML text and explicit page breaks and does not copy source parts. A different library (`@zip.js/zip.js`) reopens the generated DOCX with strict local/central record consistency, CRC, overlap, method, count, allowlist and size constraints. Browser DOMParser then checks content types, the internal main-document relationship, exact supported paragraph/run/section structure, intended text and explicit page-break positions. Only after these checks is a separate download Blob URL created. This is a targeted package/content verification, not general DOCX conformance or a claim that Microsoft Word has been tested. Candidate-specific filename handling reuses the existing sanitizer with a fixed `.docx` suffix; no production output type registration changes.

The job cancels through the owned PDF.js worker and serialization worker, checks abort between phases and during package readback, suppresses stale results after cancellation or an error, revokes old object URLs, and retries the same selected PDF. Keyboard-focused Cancel/retry/result controls and status/error announcements are included; emulation is not assistive-technology certification.

## Reproduction

From `app/`, with locked dependencies, Node 24, installed Playwright browsers, and Python 3 plus `python-docx` for independent actual DOCX readback (the CI pins `python-docx==1.2.0`, `lxml==6.1.1`, `typing-extensions==4.16.0`). Install Poppler CLI and LibreOffice Writer from your OS package manager:

```sh
npm ci
npx tsc -p tsconfig.pdf-docx-candidate.json
npx vitest run src/__tests__/pdfDocxCandidate.test.ts
npx vite build --config vite.pdf-docx-candidate.config.ts
npx playwright test -c playwright.pdf-docx-candidate.config.ts
```

This standalone build writes `dist-pdf-docx-candidate`, not `dist`. To inspect it locally, use `npx vite preview --config vite.pdf-docx-candidate.config.ts --host 127.0.0.1 --port 4187`, then open `http://127.0.0.1:4187/pdf-tools/spikes/pdf-docx-candidate/`. Do not deploy the candidate on the public site. The normal custom-domain app build has no PDF-to-DOCX registry entry, sitemap item or route. An isolated path-triggered GitHub workflow uses the exact locked Playwright Noble image, all three browsers and independent target readback, including ordinary production route-exclusion checks.

## Executed evidence (December 24)

- 6/6 focused units (geometry, text-run joins, unsupported codepoints/layout/graphics, hidden text-mode/color, output ZIP parts/XML escape/paragraph breaks and limits). 560/560 main-plus-candidate Vitest suite passed. Candidate TypeScript and isolated Vite build passed; normal custom-domain build verified 50 production pages, nine German pages and zero errors, no candidate route.
- Supplementary desktop Chromium 158.0.8127.0 (not locked CI version) desktop and Pixel-emulated profiles: 14/14 opt-in actual browser cases, including real downloaded editable DOCX files independently opened with `python-docx` (paragraphs, exact source line text from Poppler, explicit page breaks, no pictures/tables). A **fresh, arbitrary newly generated** two-page synthetic embedded-font PDF with precomposed accents, `€`, `&`, `<`/`>` reconstructed three paragraphs and one explicit page break. Independent LibreOfficeDev 26.8 development Writer opened the actual browser download and its rendered PDF reproduced the exact source word sequence. This complements, not replaces, #475's measured reconstruction-vs-layout experiments. F-001 corpus also produced all 15 independent source lines across three pages with two explicit breaks and a non-embedded source font. Positive 20-page boundary generated 20 paragraphs and 19 breaks. The browser test of a newly generated embedded-font PDF also deliberately removes the optional async stream iterator, exercising the standard reader path. One initial browser test denies all requests except trusted loopback GETs; no unexpected network request observed.
- Negative synthetic cases: scan corpus F-008, mixed JPEG page F-007, independently generated wide two-column gap and indentation, white text, form annotations, rotated, protected, malformed input, 21-page and oversized selection. All refuse output. Actual cancellation while PDF worker request is pending and while serializer-worker request is pending retains selected source and retries an independently reopened DOCX. A corrupted package and a separately generated **otherwise valid DOCX** with same paragraph count/page breaks but deliberately different text both fail independent verification and never produce a link.

The underlying #475 classification remains gated plain-text reconstruction, not faithful Word layout. These tests are evidence for the narrow candidate's editable content contract only. Native device/assistive-technology checks, OCR integration, robust all-page extraction with realistic layouts and measured performance/security across representative PDFs remain unverified. Keep #209 open; no public capability should be advertised on this evidence.

## Hosted candidate receipt reconciliation

The merged candidate [#485](https://github.com/Akshat4112/pdf-tools/pull/485) at exact head `ba806e5701b284ee5ce726eb30eb838cad34fbfc` has a successful [locked isolated workflow](https://github.com/Akshat4112/pdf-tools/actions/runs/51460894514/job/159025677896): six dedicated units and 28/28 actual browser tests across desktop Chromium, Pixel-emulated Chromium, desktop Firefox and Linux WebKit. The workflow invokes python-docx, Poppler and LibreOffice Writer for independent target readback, and verifies that the normal app does not publish the candidate route. All four workflow families on that head passed. At main `83628e308f60316338d44ab9a5e3bfe232feded6`, the 19 relevant candidate files, PDF.js/security/font adapter files and dependency lock match those exact tested blob IDs. This is historical qualifying evidence for the narrow candidate, not a fresh hosted run on the aggregate main tree, a physical Safari/Android result, OCR support, or approval of faithful conversion. No route or release action.

## 2027-01-02: all-page refusal and source-order control

An additional focused test on main `9abd3f03393a15213236495854e7a239563bcc7b`
generates an actual two-page simple selectable PDF, runs the existing
candidate's real PDF.js extraction, and checks all three source lines in
order, both progress events, and unchanged input bytes. It creates a fresh
DOCX and independently reopens the three stored parts using zip.js (the
writer is fflate), verifies exact editable text order and the one explicit
page break in the generated XML. Two separate generated sources have valid
selectable first pages but blank or wholly image-only second pages. Each
rejects the entire extraction rather than returning a partial document;
the progress reaches one page, source bytes remain untouched. This is not
OCR, actual browser download/UI, arbitrary-document admission or Word
rendering evidence; those remain distinct from the earlier actual hosted
browser/independent target-program receipts.

`npm test -- --maxWorkers=1 src/__tests__/pdfDocxCandidate.test.ts`
passed 7/7 locally with the locked dependencies. The isolated browser
refusal suite now includes those two late-page cases before retrying a
supported input. Fresh exact hosted browser tests and ordinary app
candidate exclusion are required; no physical/native or full R4 claim.
Keep #209 open.
