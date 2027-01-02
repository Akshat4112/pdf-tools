# PT-SP-006: conversion evidence disposition (2027-01-02)

**Research and qualification record, not release approval.** Reviewed main
`9abd3f03393a15213236495854e7a239563bcc7b`. This is a classification of
existing evidence, not a new experiment or a change to the original
[O-01–O-12 Office fidelity gates](PT-SP-006-office-fidelity-gates.md).
All fixture evidence below is synthetic. No general native Office or browser
fidelity, user-document admission, engine/licence approval or release is inferred.

| Direction | Demonstrated subset / classification | Remaining gate |
| --- | --- | --- |
| DOCX → PDF | Fixed text/paragraph reconstruction. O-01 word-edge displacement 35.07 pt, O-03 wrapped text 461.59 pt against LibreOffice: not faithful. Further fixed input evidence in #598. | Arbitrary ZIP/XML admission, headers/footnotes/anchors, font and layout comparison in target software. |
| XLSX → PDF | Fixed simple text/spreadsheet reconstruction, O-04 displacement 92.14 pt and different page sizes. Further fixed input evidence in #598. | Multiple sheets, dates/formulas, print styling and chart fidelity; no silent omitted cells. |
| PPTX → PDF | Fixed text slide O-06 displacement 45.31 pt; separately qualified known two-slide image/rectangle/text subset with ordering and sampled colors. | Theme/master, wrap, charts, grouped objects, rotation, fonts, target-app qualification; explicitly not faithful slide rendering. |
| PDF → DOCX | Selected text reflow, independent reopen; F-001 33.16 pt, O-08 39.28 pt displacement. Not faithful layout reconstruction or OCR. | Broader reading order, columns, images, scans, typography and native target app. |
| PDF → XLSX/CSV | User-reviewed grid reconstruction only; approved CSV readback and separate historical workbook/package receipts. No automatic arbitrary table extraction or editable source reconstruction. | Independent integrated workbook gate, cell types/layout, formula-safety and target app; broader inverse Office still held. |
| PDF → PPTX | One raster image per slide candidate; no editable text/chart output. Fixed image-slide plan/package evidence is not qualification of the inverse browser path. | #546/#596/#597 held: repeated Linux WebKit inversion was measured before PNG packaging; no diagnosed cause or fix, no native Safari or PowerPoint acceptance. Do not retry until rejection disappears or weaken orientation checks. |
| TXT → PDF / CSV or TSV → PDF | Explicit local bounded candidates, merged #367/#368. UTF-8 supported glyph subset, documented wrapping and pagination; literal CSV cells, repeated headings, and independent layout/readback on generated PDFs. | Not a public route; full release/device/AT qualification and candidate approval. Runtime text comparison disregards layout whitespace, so exact source whitespace and cell geometry are separate independent-layout checks, not implicit runtime guarantees. |
| HTML, RTF, ODT, ODS, ODP, EPUB and ZIP batch | Fixed synthetic selective evidence only. In particular ODP slide fidelity **failed** (three source frames became one text page). | Separate parser/security/semantic/layout/resource gates per approved direction; no arbitrary archive or universal converter claim. |
| HWP/HWPX → PDF, Apple Pages → PDF | No approved engine/format variants; remain hidden/deferred under [existing decision proposal](PT-CONV-019-022-hwp-pages-deferral.md) (#581). | Keep #225/#232 open until explicit scope/acceptance decision; do not install engines, expose routes or treat deferral as implicit completion. |

Primary receipts: [#475 matched input/inverse evidence](PT-SP-006-browser-input-inverse-evidence.md),
[#598 independent cohort](https://github.com/Akshat4112/pdf-tools/pull/598)
(exact hosted head `6fa47c282f021a766e75a47678956c4d626f18b7`, 26 green workflows),
[fixed PPTX subset](PT-CONV-008-023-pptx-render-subset.md),
[independent TXT/CSV layout](../testing/PT-CONV-001-002-independent-layout.md),
[approved table export](PT-CONV-004-reviewed-table-export.md).
The #598 cohort excludes the held integrated inverse Office paths and does not
qualify their outputs. The original source word displacement measurements
quantify positional differences, not quality scores or acceptance thresholds.

The bounded TXT/CSV candidates share a one-job local worker and a strict
PDF.js readback. A candidate may refuse files above its existing 256 KiB,
100,000 normalized/rendered units or 120 page/source-shape limits, as well as
unsupported font glyphs, malformed quoting and invalid layout. Transport
validation is an additional fail-closed boundary, not a public capability or
change to the source/layout limits.

Keep #171 open under the stricter full representative matrix, resource,
cancellation, admission and target-program criteria until satisfied or an
explicit reviewed scope decision. #219/#220/#221 remain gated by actual
advertised-pair verification and deliberate hidden/deferred dispositions; one
synthetic receipt is not enough to close any implementation/release issue.
No new route, registry entry, backend, upload, locale promotion or deployment.
