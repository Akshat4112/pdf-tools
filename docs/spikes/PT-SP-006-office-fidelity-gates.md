# PT-SP-006 — Browser Office conversion fidelity gate (initial evaluation protocol)

Status: **in progress — no browser engine approved**. The synthetic LibreOffice baseline records evidence for selected fixture slices only. It does not enable a browser feature or create a release commitment.

## Scope and constraints

The task evaluates browser-side DOCX/XLSX/PPTX parsing and PDF-to-Office reconstruction. It does **not** authorize shipping conversion tools. Follow [PT-PD-001](../product/PT-PD-001-product-scope.md) and [PT-PD-006](../architecture/PT-PD-006-dependency-decisions.md): keep all document bytes local, reject unapproved copyleft/commercial dependencies, and describe limited reconstruction as limited. Do not advertise arbitrary-file fidelity. Do not enable a tool until its particular format gate passes.

## Reproducible synthetic test matrix

Use generated documents with invented content only; keep originals and expected outputs in a deterministic, versioned corpus. Each fixture needs a source hash, expected text/cells/slides, renderer/version, and acceptance notes.

| ID | Input | Synthetic content | Essential checks |
| --- | --- | --- | --- |
| O-01 | DOCX | Latin + German umlauts, headings, paragraphs, lists | Paragraph order, Unicode, font fallback, page count and line wraps |
| O-02 | DOCX | Table with merged cells, page break, header/footer | Table geometry, pagination, headers and merged-cell fidelity |
| O-03 | DOCX | Two columns, anchored image, footnote | Reading order, anchor placement, image scaling, footnote preservation |
| O-04 | XLSX | Strings, numbers, dates, formulas, multiple sheets | Typed values, evaluated-vs-formula distinction, locale and sheet boundaries |
| O-05 | XLSX | Merged cells, charts, print areas, hidden rows | Print geometry, chart fidelity, hidden content policy, pagination |
| O-06 | PPTX | Title, text boxes, images, grouped shapes | Slide size, layering, clipping and font fallback |
| O-07 | PPTX | Chart, notes, master/theme, hyperlinks | Visual match, unsupported element warnings and link policy |
| O-08 | PDF → DOCX | Selectable text, columns, embedded fonts | Extracted text correctness; disclose layout reconstruction losses |
| O-09 | PDF → XLSX | Ruled table, multiline and merged cells | Cell review/correction, CSV/XLSX injection neutralization |
| O-10 | PDF → PPTX | Mixed vector/text slide pages | Explicit image-per-slide mode versus editable reconstruction |
| O-11 | All ZIP-based Office formats | Oversized entry, path traversal, malformed XML, extreme compression ratio | Bounded uncompressed bytes/entries/depth, reject safely; no network requests |
| O-12 | All | Empty/invalid input, cancel/retry, repeated runs | Actionable error, no stale output, worker/object-URL cleanup and no persistent document bytes |

## Gate procedure

1. **Candidate inventory:** record exact version, SPDX license and transitive dependencies; run the existing supply-chain checks before introducing a runtime dependency. Record maintenance and known advisories at evaluation time. Do not bypass the license allowlist.
2. **Input handling:** reject malformed archives, excessive expansion and unsupported external references before allocating expensive renderers. Do not fetch remote linked media, templates or fonts. Enforce existing input/time/memory budgets or document a smaller measured budget.
3. **Conversion:** run each candidate on the same synthetic corpus in Chromium, Firefox and WebKit, with local network egress blocked. Preserve raw outputs and deterministic logs only when they contain synthetic content.
4. **Independent readback:** use a second parser to inspect DOCX XML text, XLSX typed cells/formulas and PPTX slide structure; use a target-office renderer for visual comparison when available. A ZIP that merely opens is insufficient.
5. **Visual comparison:** measure page/slide count, bounding-box alignment, font substitutions, table row/column breaks, image placement and charts; record per-fixture screenshots and explicit mismatches. Do not invent numeric pass thresholds without a measured baseline.
6. **Privacy/reliability:** exercise cancellation, malformed input, repeat runs and reset; assert no document-bearing storage, telemetry, third-party fetch, leaked object URLs or workers.
7. **Decision:** classify each direction independently as *supported limited local*, *gated*, or *deferred*. Publish only documented passing subsets. No candidate receives a general “faithful Office conversion” claim based on one fixture.

## Decision table (original unverified planning matrix, not approvals)

| Direction | Intended first subset | Current gate |
| --- | --- | --- |
| DOCX → PDF | Plain paragraphs and simple tables | **Unverified** — benchmark and license review required |
| XLSX → PDF | Selected sheets / print areas | **Unverified** — formulas, print fidelity and charts required |
| PPTX → PDF | Simple slides | **Unverified** — shapes, fonts, themes and chart fidelity required |
| PDF → DOCX | Text reconstruction, not faithful editing | **Unverified** — reading order and layout loss must be disclosed |
| PDF → XLSX | User-reviewed table reconstruction | **Unverified** — formula-injection defenses mandatory |
| PDF → PPTX | One rasterized image per page | **Unverified** — explicitly non-editable output |

## Current independent renderer baseline

Generate the synthetic corpus and run the benchmark:

```sh
python3 scripts/generate_office_probes.py
python3 scripts/generate_office_probes.py --check
python3 scripts/benchmark_office_rendering.py
```

The Office probe workflow runs these commands using LibreOffice and Poppler.
The report records each generated source's SHA-256, the renderer version, PDF text readback and text geometry. The bounded O-05 spreadsheet slice independently checks that the source contains merge A1:B1, hidden row 3 and print area A1:B4. The PDF must contain the merged heading, both visible-column markers and the marker on the print boundary, omit the hidden-row and outside-print-area sentinels, and fit on one landscape page with no extracted words outside its bounds. The workflow fails if this readback or geometry capture fails. This verifies one print-area and hidden-row case; visual merged-cell geometry, typed formula fidelity and browser conversion remain unverified.

The O-02 Writer slice uses the existing synthetic two-cell table and explicit column break. The renderer probe now requires a single portrait page, unique and in-bounds words, table cells arranged on the same row, and a distinct right-column marker that starts at or above the left column’s post-table marker, allowing up to 2 pt for font placement. LibreOffice 26.2.7.3 rendered both marker tops at the same measured height in the hosted reference; the horizontal separation remains required. Normalized coordinates and individual checks are reported. This tests that four markers keep meaningful placement; it is not visual table styling, arbitrary column reading order, browser behavior, or a full fidelity claim.

The separate O-05 chart slice prints one synthetic clustered column chart while leaving the source cells outside the print area. The PDF must be one page and show the chart title and all three category labels. Poppler also rasterizes page 1 at a bounded resolution, and the benchmark checks for three orange bars with comparable widths, a shared baseline, and relative heights matching the source values 2:5:8 within eight percentage points. The tolerance is specific to this synthetic baseline; it is not a general fidelity threshold. A missing or flat placeholder chart cannot pass on text alone. This slice does not cover other chart types, fonts, themes, formulas, general visual fidelity, Microsoft Office compatibility or a browser candidate.

## Remaining mandatory PT-SP-006 work

Implement/generate O-01–O-12 fixtures and candidate-specific browser harnesses; record actual license/version/security evidence; run cross-browser tests and independent target-program readback; quantify fidelity and memory; document final supported-versus-deferred decisions with reproducible results. Until those checks exist, keep PT-SP-006 **In progress**, and do not change the public feature catalog.

## December 23 evidence and interim decisions (after isolation merges)

**Historical snapshot:** these entries record the evidence before the subsequent #475 Office input/inverse experiment. For the newer matched-fixture classification and its successful locked-browser receipts, see [PT-SP-006 browser input and inverse reconstruction probes](PT-SP-006-browser-input-inverse-evidence.md#locked-browser-hosted-receipts). The experiment narrows local reconstruction possibilities, but does not approve any arbitrary-input parser, shipping feature or native-device release.

On main `cb98380360c39820d626d203d6d38ee0586b8116`, isolated prototypes from #421 and #453–460 are merged; no Office conversion route was enabled by those merges. The following evidence narrows the product decisions but is not a full release sign-off:

| Direction | Evidence | Classification / remaining limitation |
| --- | --- | --- |
| DOCX → PDF | [#171 matched fixture evidence](https://github.com/Akshat4112/pdf-tools/issues/171#issuecomment-7688708126) and [#421](https://github.com/Akshat4112/pdf-tools/pull/421). A plain paragraph retained six selectable words in Chromium and Linux WebKit; independent Writer comparison found maximum per-word edge displacement 34.30 pt. Wrapped O-03 had 35 words in four lines; complex O-02 was refused. | **Gated plain-text reflow only**, not layout preservation; complex DOCX and normal file admission unverified. |
| XLSX → PDF | [Writer/Calc/Impress benchmark run](https://github.com/Akshat4112/pdf-tools/actions/runs/48421310194) independently checked simple cells, print area, hidden rows and a synthetic chart in LibreOffice; no browser candidate on those fixtures. | **Deferred**; do not imply desktop reference proves browser parsing or layout, formula or chart reconstruction. |
| PPTX → PDF | Same desktop LibreOffice reference has a basic PPTX fixture; no browser PPTX-input parser/renderer on comparable slides, font, chart or theme checks. | **Deferred**; no browser rendering claim. |
| PDF → DOCX | Existing gate lacks a validated independent browser extraction/reconstruction and target-document readback matrix (multi-column ordering, embedded fonts, scans). | **Deferred** until tested; do not assume editability from selectable source text. |
| PDF → XLSX | #456–459 isolate manually reviewed grids, CSV output and worksheet XML. Current Node tests pass on the merged primitives; this does not assemble and independently open general XLSX output or infer table boundaries. | **Gated user-reviewed text-grid reconstruction**; workbook packaging, reading-order/table accuracy, sample types, formula and independently reopened workbook still required. |
| PDF → PPTX | [#171 WebKit issue evidence](https://github.com/Akshat4112/pdf-tools/issues/171#issuecomment-7760437678) used the #453 placement module with a synthetic shell, independently opened six decks, each slide containing exactly one image and no editable text/chart. #454/#455 and #460 subsequently merged isolated package/graph/shell primitives, not an integrated browser workflow. | **Gated visual slide snapshots only**, not editable reconstruction; target PowerPoint/native Safari and integrated assembly remain untested. |

Current exact-main rerun: `python3 scripts/generate_office_probes.py && python3 scripts/generate_office_probes.py --check` verified five synthetic structure probes. `node --test app/spike/pt-conv-004/*.test.mjs app/spike/pt-conv-005/*.test.mjs spike/pt-conv-005/*.test.mjs` passed 50/50. The December 23 environment did not contain locked Playwright browser executables, qpdf, or LibreOffice; a supplementary Chromium 158 became available for the independent format-admission smoke test. Earlier Office browser/desktop measurements are identified explicitly as historical, not rerun. The independent [RTF/ODF/EPUB/ZIP evaluation](PT-CONV-010-011-format-admission.md) likewise does not replace the required Office-input and inverse-direction matrix. #171 must remain open; no broad Office fidelity or public route is approved.
