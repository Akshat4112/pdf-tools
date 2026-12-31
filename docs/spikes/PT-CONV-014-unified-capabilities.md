# PT-CONV-014 / #219: unmounted local conversion capability contract

**Research only.** Baseline main `83628e308f60316338d44ab9a5e3bfe232feded6`.
The current isolated `app/candidates/DocumentConversionWorkspace.tsx` serves
separate hidden TXT/CSV-to-PDF candidates; it doesn't dynamically determine input
formats or authorize the new public workspace. No route, registry, picker,
runtime UI, dependency, production bundle, backend or public claim changed.

## Current eligible existing engine pairs

This table is an allowlist for a proposed workspace **preflight**, not validation
of arbitrary selected bytes or release approval. A proposed pair additionally
requires the matching implemented source registry entry. Never infer supported
directions from extension, similar formats, a ZIP wrapper or the abilities of a
different engine.

| Selection | Choice ID | Exact existing engine/tool | Output and boundary |
| --- | --- | --- | --- |
| 1–300 static JPG/JPEG, PNG photos/images (mixed allowed) | image-pdf | images-to-pdf | One verified PDF, source order; no OCR or original object editing. |
| Exactly one PDF | page-jpg | pdf-to-jpg | Selected raster JPEG images + verified ZIP. No extraction of original embedded image. |
| Exactly one PDF | page-png | pdf-to-png | Selected raster PNG images + verified ZIP; explicit background selection. No editable vectors/text. |
| Exactly one PDF | text-layer | pdf-to-text | UTF-8 text layer only; no text means no download. No OCR, Markdown or layout reconstruction claim. |
| Exactly one PDF | original-jpeg | extract-images | Original supported JPEG streams only; deduplicated and byte-verified ZIP or no output. No general embedded-image extraction or sanitization. |

Each engine already has separate input/settings/output readback and run-job
controls. See current source `app/src/registry.ts`, actual
`app/src/tools/{imagesToPdfFlow,pdfToImagesFlow,pdfToTextFlow,embeddedImagesFlow}.ts`
and [existing release scope](../release/PT-REL-004-r3-acceptance-matrix.md).
Ordinary merge, rotate, compression, edit, fill and page operations are not
format conversions offered by this contract. A generic ZIP option is never
offered. Do not silently flatten or omit a selected page/format.

## Explicitly not offered

| Format / direction | Current evidence and gate |
| --- | --- |
| TXT→PDF, CSV→PDF | Hidden bounded local candidates [#208](https://github.com/Akshat4112/pdf-tools/issues/208), [#211](https://github.com/Akshat4112/pdf-tools/issues/211); [TXT](../tools/PT-CONV-001-text-to-pdf-prototype.md), [CSV](../tools/PT-CONV-002-csv-to-pdf-prototype.md). These are not public entries. |
| PDF→DOCX | Gated selectable-text-only candidate [#209](https://github.com/Akshat4112/pdf-tools/issues/209), [evidence](../tools/PT-CONV-003-pdf-to-docx-candidate.md); no OCR or layout fidelity. |
| PDF→CSV/XLSX | Gated reviewed/manual grid and worksheet evidence, [#210](https://github.com/Akshat4112/pdf-tools/issues/210); no general automatic tables/formula/layout claim. |
| PDF→PPTX | Gated one picture per slide, [#212](https://github.com/Akshat4112/pdf-tools/issues/212), [draft #572](https://github.com/Akshat4112/pdf-tools/pull/572); not editable PDFs or shipping/browser/PowerPoint approval. |
| HTML→PDF | Gated local subset, [#213](https://github.com/Akshat4112/pdf-tools/issues/213); no remote web rendering. |
| DOCX/XLSX/PPTX→PDF | Distinct [office feasibility](../spikes/PT-SP-006-office-fidelity-gates.md) results and still-open [#214](https://github.com/Akshat4112/pdf-tools/issues/214), [#215](https://github.com/Akshat4112/pdf-tools/issues/215), [#216](https://github.com/Akshat4112/pdf-tools/issues/216), [#229](https://github.com/Akshat4112/pdf-tools/issues/229). Narrow text reflow/research only; no faithful office renderer. |
| RTF, ODT, ODS, ODP, EPUB→PDF and ZIP→batch PDFs | [#217/#218](../spikes/PT-CONV-010-011-format-admission.md) evaluations closed, but explicit case-specific shipping gates [#223](https://github.com/Akshat4112/pdf-tools/issues/223), [#224](https://github.com/Akshat4112/pdf-tools/issues/224), [#226](https://github.com/Akshat4112/pdf-tools/issues/226), [#227](https://github.com/Akshat4112/pdf-tools/issues/227), [#228](https://github.com/Akshat4112/pdf-tools/issues/228), [#230](https://github.com/Akshat4112/pdf-tools/issues/230) remain open. No arbitrary archive input. |
| HWP/HWPX, Apple Pages→PDF | No approved parser; [#225](https://github.com/Akshat4112/pdf-tools/issues/225), [#232](https://github.com/Akshat4112/pdf-tools/issues/232). |
| Markdown/PDF, email→PDF | [Structured feasibility #406](../architecture/PT-GAP-406-structured-conversion-feasibility.md) fixed synthetic proofs only. No real mail, attachment or universal Markdown handling. |
| WebP and other raster formats; broader embedded image PNG | Existing [R3 gates](../release/PT-REL-004-r3-acceptance-matrix.md) #199/#205; current JPG/PNG-only public input, JPEG-only original extraction. No animation/HEIC/TIFF/GIF/BMP coercion. |
| OCR, redaction, protect/unlock, scan-to-PDF, offline app | Separately gated R3 functionality, not conversion pairs. |
| Everything else (including PDF→PDF, image→image, URL→PDF, arbitrary ZIP/Office output) | Unsupported by this contract; no substitution/fallback or upload. |

## Bounded contract

`app/research/converter-workspace/capabilities.ts` accepts a candidate selection
of byte views only for explicit local preflight. Count and aggregate bytes
(300, 50 MiB) checked, suffix allowlist matched against existing byte validator,
encryption sniff refuses early, image metadata and current 16M single/25.6M
aggregate pixel bounds enforced. Mixed PDF/image and multiple-PDF selections
are refused. This is intentionally narrower than general PDF tools. It emits
only bounded counts, input class, fixed choice IDs and fixed explanations, not
filenames, bytes, URIs or output data. Every resolution rechecks the supplied
selection; it never caches the previous result. A PDF header/encryption sniff
is NOT full parsing, and image metadata does not establish decoded-pixel
integrity. The strict existing engine must fully validate the exact source
snapshot and independently verify each output before any future download;
the resolver does not dispatch jobs.

Future integration must retain local-only copies scoped to the active job,
explicit settings and action, bounded worker/timeout and memory/output limits,
progress/cancel/reset/retry, source-change invalidation, no stale result,
revoke object URLs, independent output readback for every selected pair, and
native keyboard/AT/physical device review. No document, filename, text or
result in network/storage/telemetry; no provider fallback. To change the
allowlist, require a separate release decision and complete #221 / #220 /
PT-REL-004 / PT-UI-005 gates. Use specific unsupported explanations and no
universal-converter label; no user data or hidden output is sent anywhere.

## Verification

Run the contract and existing related unit tests from app:

    npx vitest run src/__tests__/converterWorkspaceCapability.test.ts src/__tests__/imagesToPdf.test.ts src/__tests__/pdfToImages.test.ts src/__tests__/pdfToText.test.ts src/__tests__/embeddedImageArchive.test.ts --maxWorkers=2

Five files / 64 tests passed locally, including 5 new contract cases. All test
inputs are existing or generated synthetic fixtures. Standalone strict
TypeScript and lint passed. Some previous engine unit tests use mocked render
or metadata functions: these are not evidence of full rendering on a new
workspace. The contract is not imported by the app and has no job or output
dispatch. #219 stays open until actual workspace pairing, download, privacy and
release acceptance.

Fresh locked production build passed (static locale verifier: 50 pages, 9 German,
zero errors) and the unique research contract marker was absent from the output.
Current local desktop Chromium 143.0.7499.0 ran seven selected existing-route
browser tests successfully (7/7): mixed JPG/PNG image-to-PDF actual export,
PNG actual downloads and matching ZIP, JPG encoded image and DPI/quality
switches, exact Unicode TXT output and scan-only no-download, original JPEG
byte-exact extraction/deduplication and unsupported-only/encrypted no-download.
This verifies those existing routes on the synthetic test corpus, not the
unmounted workspace. Native Safari/Android, physical assistive technology and
new unified browser flow are not claimed.
