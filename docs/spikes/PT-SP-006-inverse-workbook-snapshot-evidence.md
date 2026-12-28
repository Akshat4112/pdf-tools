# PT-SP-006: inverse workbook and slide snapshot feasibility

Scope: #171 research-only, extending #413 and #475. This is not a production route, a general document parser, an Office renderer, or a full-fidelity promise.

| Direction | Demonstrated or evaluated approach | Fidelity classification |
| --- | --- | --- |
| DOCX → PDF | #475 single-column text extraction/reflow; complex tables/columns refused | Simple reconstruction, not original layout |
| XLSX → PDF | #475 basic cell layout only; hidden rows, merged ranges, chart and print area refused | Simple reconstruction, not print fidelity |
| PPTX → PDF | #475 basic text box only; groups/charts/notes unsupported | Simple reconstruction, not slide fidelity |
| PDF → DOCX | #475 selectable text single-column reflow, independent desktop-reference geometry measurements | Text reconstruction, not original pagination/fonts |
| PDF → XLSX | This probe uses a synthetic manually specified grid with an explicit approved text snapshot | Text-only table reconstruction; no typing, formula, merged-cell or visual preservation |
| PDF → PPTX | This probe renders each PDF page to one PNG and fits it into a fixed widescreen slide | Raster snapshot, not an editable presentation |

## Scope and reproducibility

Run `node --test app/spikes/office-inverse-snapshots/packages.test.mjs` after the locked app install. Then use `node app/spikes/office-inverse-snapshots/run.mjs chromium synthetic-snapshot-output` (or firefox/webkit) with the locked Playwright engines and the independent Python reader versions in the dedicated workflow. The browser report records exact source and output digests, browser version, refusal reasons, geometry and independent readback. The fixture generated from PDF-lib is synthetic; the scan-like case is the existing repository's generated test PDF. All source bytes are gated by fixed SHA-256 before PDF.js is called. No source raw data or personal documents enter these tests.

- O-09: manually supplied boundaries and test fixture truth stand in for source review (not human acceptance testing). Nine cells, multiline text, leading zero, date-looking and formula-like text. The workbook emits strings, not executable formulas or inferred types; any edit or source change invalidates approval. A merged-boundary example and scan are refused. No table auto-detection or OCR.
- O-10: two mixed-geometry vector/text pages and one scan-like page; 72 DPI canvas snapshots, max 6 pages, 2 MiB input, 2048 side, 2M pixels/page, 4M total pixels, 12 MiB stored PPTX output. Picture graph construction packages the project-owned shell without source Office templates. Independent python-pptx/Pillow reopening checks dimensions, positions, one picture per slide, SHA-256 and nonblank pixels. No semantic text/shape/chart preservation. Aspect-fit introduces whitespace on portrait pages.
- Browser request observation permits only enumerated local PDF.js worker/font assets once conversion begins. Changed bytes refuse before parsing. Cancellation prestart and worker lifecycle are exercised. These tests are not a general PDF/ZIP security audit or broad cancellation, mobile memory, native Office or device qualification.

Previous #475 independently evaluated outputs against LibreOffice desktop reference; the desktop renderer is not a browser Office implementation. This new experiment does not claim Microsoft Office or LibreOffice rendered the generated workbook/deck, only independent structural readback. No visual parity or print fidelity benchmark has been established. Keep faithful Office conversion unpromised and shipping gated on production UX, arbitrary-input validation, privacy, security, native device verification and representative fidelity benchmarks. The original issue remains open for review.

## Observed supplementary local browser result

Chromium 143.0.7499.0 (pinned supplemental research-only executable, not the locked Playwright engine) completed three actual browser downloads: the reviewed 3×3 text workbook and two raster decks (two mixed-page slides, one scan-like slide). All eight specified refusals occurred, including crossing-column in the merged grid, unsupported scan-grid geometry, stale review, changed fixture and pre-cancelled rendering. Independent openpyxl/python-pptx/Pillow readback passed, all cells were strings and each slide held exactly one nonblank PNG, centered without aspect distortion. No requests were blocked or external after conversion admission. The captured synthetic report is in `PT-SP-006-inverse-snapshot-chromium-local.json`. This supplementary run does not replace the dedicated locked three-engine hosted checks; those remain pending until GitHub reports success.

## Hosted retry qualification

The initial hosted workflow 52394256278 passed locked Chromium and Firefox, but Linux WebKit failed the overly strict repeated PNG-byte digest equality, before its downloads were saved. Encoding and rendering stability are distinct from correct geometry and structural reopening. The revised test downloads the repeat deck separately, independently verifies it against the same source geometry, known painted regions and PNG structure, and reports exact decoded changed-pixel counts plus PNG-byte equality instead of claiming deterministic bytes. Require exact decoded-pixel equality for same-engine repeats (zero tolerance), retaining the comparison before failure so any raster instability blocks qualification. A repeated rendering is not certified identical unless the independent comparison says so. The initial local receipt remains explicitly the original three-output run. Await the corrected three-engine workflow.
