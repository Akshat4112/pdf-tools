# PT-SP-006: matched browser input and inverse reconstruction probes

**Evaluation evidence only, not a feature release.** [Issue #171](https://github.com/Akshat4112/pdf-tools/issues/171), exact main baseline `cb98380360c39820d626d203d6d38ee0586b8116`, December 23, 2026. Complements the [existing Office feasibility protocol](PT-SP-006-office-fidelity-gates.md) and merged #421/#453–460 lab probes. No public route, runtime import, conversion picker, pricing, registry or dependency change. No arbitrary user-document admission. This work classifies achievable reconstruction limits; it does not certify general Office fidelity, layout-preserving editing, or a full release gate.

## Reproduction

Use Node 24, locked app dependencies, Python 3.12 and these pinned **test-only** tools (not part of the application bundle):

```sh
(cd app && npm ci)
python3 -m pip install python-pptx==1.0.2 python-docx==1.2.0 XlsxWriter==3.3.5 lxml==6.1.1 Pillow==13.0.0 typing-extensions==4.16.0
# Install Poppler CLI and LibreOffice Writer/Calc/Impress using your system package manager.
(cd app && npx playwright install --with-deps chromium firefox webkit)
python3 scripts/generate_office_probes.py
python3 scripts/generate_office_probes.py --check
PYTHONPATH=scripts python3 -c 'from benchmark_office_rendering import complex_docx, CORPUS, DOCX_SLICE; complex_docx(CORPUS / DOCX_SLICE)'
python3 app/spikes/office-reflow/reflow_fixture.py
python3 app/spikes/office-input-inverse/complex_fixture.py
node app/spikes/office-input-inverse/generate-fixtures.mjs
node app/spikes/office-input-inverse/run.mjs chromium /tmp/office-input-inverse
python3 app/spikes/office-input-inverse/compare-layout.py /tmp/office-input-inverse
```

Run the same `run.mjs` and comparison with `firefox` and `webkit` in separate output directories. `PDF_TOOLS_CHROMIUM_PATH` optionally selects an external Chromium for supplementary evidence only. A dedicated path-filtered workflow runs locked browsers separately and uploads synthetic-only outputs, browser JSON and measured independent desktop geometry. The browser only admits known SHA-256 synthetic inputs; a changed fixture is a refusal, not justification to remove the hash gate. O-07 uses `python-pptx` and a deterministic fixed-time archive, then independently verifies its grouped text, chart values (2, 5, 8) and note. O-08 uses the existing permitted embedded PDF Tools Sans font with deterministic `pdf-lib` fixture generation. No real corpus or personal documents enter these runs.

## Executed browser evidence

Supplementary desktop Chromium **158.0.8127.0** (not the locked Playwright Chromium), Node 24.24.0, Poppler 26.05.0. All **seven actual downloads** passed independent readback (four PDFs, three DOCX files including retry). Fifteen refusals did not publish output. The entire probe used one browser context and reused a PDF.js worker with cleanup after each task; the positive embedded PDF succeeded again after complex/scan and changed-byte refusals and returned byte-identical DOCX. Changed Word/XLSX/PPTX/PDF bytes, empty/oversized input, path traversal ZIP, malformed XML ZIP and high-expansion ZIP were refused at known-hash admission. These are fixture-admission controls, **not** tests of safe arbitrary ZIP decompression. No off-origin or blocked request observed; one known same-origin `LiberationSans-Regular.ttf` PDF.js asset loaded during conversion. Worker initialization and imports also use the trusted local loopback server. This is not a full storage audit, cancellation or resource/memory benchmark.

| Direction and specimen | Result and reason to limit | Decision |
| --- | --- | --- |
| DOCX O-01, O-03 | Existing #421 code ran again unchanged. Plain Latin text and wrapped paragraphs, 6 and 35 selectable words; O-03 four lines, three paragraphs, line gaps verified by Poppler. O-02 tables + columns refused. | **Gated plain-text reflow**, not Word layout. |
| XLSX O-04 | Browser parses workbook and sheet relationship, string A1 `Probe`, numeric B1 `42`; independently extracted PDF text in order. New two-column text layout on Letter, not Calc print output. | **Gated simple typed-value reflow**, no general import/print/formula claim. |
| XLSX O-05 and O-05 chart | Browser inspects merge A1:B1, hidden row 3, print area `PrintProbe!$A$1:$B$4`; chart case detects drawing and `ChartProbe!$A$1:$H$20`. Both refuse rather than silently render incorrect content. | **Defer** merged-cell, print/layout, chart, formula and arbitrary workbook fidelity. |
| PPTX O-06 | Browser reads presentation relationship and one text shape; produces a 720 × 405 pt page, correctly maps the source shape x=72, y=72, width=576, height=144 pt; three text words reopened within shape bounds. It deliberately omits theme and exact font/style/shape rendering. | **Gated text-only single-slide reconstruction**, not presentation rendering. |
| PPTX O-07 | Actual package has one group, one clustered column chart graphic frame and notes master; source independent reader confirms chart and notes. Browser detects these and refuses. | **Defer** full PPTX rendering, complex shapes/charts/masters/notes/fonts. |
| PDF F-001 → DOCX | PDF.js extracted 153 words on 3 pages. Independently reopened in `python-docx` and compared against Poppler source: 15 paragraphs exactly match original nonempty source lines; two explicit page breaks; no tables or pictures. New Letter pages, editable text only. | **Gated simple one-column text reconstruction**, not source layout or document semantics. |
| PDF O-08 embedded font → DOCX | Source `PDFToolsSans-Regular-2000` embedded CID TrueType with Unicode map. Two lines including `Grüße aus Köln & Straße` were preserved as text; independently reopened DOCX contains both lines exactly. Retry is byte-identical. | **Gated Latin Unicode text content**, not font retention. |
| PDF O-08 two columns, F-008 scan | Actual PDF.js extraction before refusing interleaved two-column positions (large same-baseline gap) and image-only page (no selectable text). OCR is not performed. | **Defer** multi-column reading-order, scans and arbitrary PDF structure. |
| PDF → XLSX/PPTX | Existing isolated manual/reviewed grid, CSV, worksheet XML and slide image/geometry/package evidence remain unchanged. See [#171 WebKit slide snapshot evidence](https://github.com/Akshat4112/pdf-tools/issues/171#issuecomment-7760437678). | **Gated reviewed text-grid reconstruction / image-only visual slide snapshots**; no editable slide or faithful table inference claim. |

## Independent desktop comparison: six matched cases

LibreOfficeDev 26.8.0.0.alpha0 (`2c87e51eeaa2b413ff4ae097b2705eea1995d8e5`) independently rendered original Office documents and reopened the generated DOCX. All six matched page counts and exact per-page word sequences. The test measures Poppler word-box coordinates without setting an invented pass threshold; the measured layout differences are evidence **against** calling these outputs faithful. Fontconfig emitted cache warnings while the outputs were generated; all six independently opened and passed content checks. This is a desktop development renderer, not Microsoft Office or actual browser Office-layout replication.

| Case | Page count / compared words | Reference vs comparison page size (pt) | Max word-edge displacement (pt) |
| --- | ---: | --- | ---: |
| O-01 DOCX input | 1 / 6 | 612×792 vs 612×792 | 35.07 |
| O-03 DOCX input | 1 / 35 | 612×792 vs 612×792 | 461.59 |
| O-04 XLSX input | 1 / 2 | 595.30×841.89 vs 612×792 | 92.14 |
| O-06 PPTX input | 1 / 3 | 720×405.014 vs 720×405 | 45.31 |
| F-001 PDF inverse | 3 / 153 | 595×842 vs 612×792 (each page) | 33.16 |
| O-08 embedded font inverse | 1 / 9 | 612×792 vs 612×792 | 39.28 |

The wrapped DOCX has an altered wrap boundary; the 461.59 pt maximum is a word-position delta, **not** a percentage, score, or claim that all glyphs moved this distance. In this renderer the Office sources render using embedded Carlito/Liberation Sans and the browser outputs use Standard Helvetica without an embedded font program. In the inverse direction, the custom embedded PDF font and the F-001 original Helvetica were replaced by Carlito in LibreOffice's render of the newly generated DOCX. The text-word checks therefore cannot imply preservation of typography. The six cases compare the same exact fixtures, not a disjoint sample set. Diagnosis of general fidelity requires representative target-app comparisons and larger matched corpora.

The existing six-scenario LibreOffice benchmark was also rerun locally with this renderer; all passed: O-01 basic DOCX, O-04 basic XLSX, O-06 basic PPTX, O-02 distinct Writer table/column placements, O-05 spreadsheet print-area/hidden-row verification, O-05 column-chart raster checks. Its 13/13 geometry unit tests passed. These remain desktop baseline checks, not broader browser renderer approval. Prior PDF-to-Office primitive suite 50/50 passed on the same baseline; no inverse XLSX/PPTX workspace was newly integrated here.

## Outstanding and closure recommendation

The requested classification is now backed by concrete browser input/inverse evidence for all four previously under-evidenced directions; **no fully faithful Office conversion is supported**. The stricter [PT-SP-006 gate protocol](PT-SP-006-office-fidelity-gates.md) still requires full representative fixture/candidate matrix, arbitrary file admission safety, cancellation/retry lifecycle, measured memory, cross-browser and target-program validation. At the time of this initial record, locked-browser CI was pending; only supplementary Chromium was verified locally. See the [subsequent hosted receipts](#locked-browser-hosted-receipts) below. Additional DOCX image anchors/headers/footnotes, XLSX formulas/dates/multiple sheets, PPTX layered images/master themes/hyperlinks, scan OCR, multi-column algorithms, arbitrary ZIP expansion guards and integrated inverse XLSX/PPTX target workbooks/decks remain unverified. Keep #171's stricter existing gate open until these requirements are explicitly satisfied or a reviewed decision narrows it to a completed evaluation-only task. All production conversion shipping issues remain gated. No general file-format support or layout claims may derive from this lab.

## Locked-browser compatibility follow-up

The first dedicated GitHub run passed Chromium and Firefox but WebKit's PDF.js `getTextContent()` failed because its `ReadableStream` lacked the async iteration method (`undefined is not a function ... value of readableStream`). The inverse probe now reads the same PDF.js stream with its standard reader and explicitly disables Unicode normalization. Its regression removes `Symbol.asyncIterator` in each browser test context so the same seven outputs and fifteen refusals require no async-iteration capability. No browser case, independent output check, or scope gate is removed. An exact-head hosted rerun was required and subsequently passed (see below).

## Locked-browser hosted receipts

Verified on December 26, 2026 against GitHub Actions' completed job and step states. The corrected PR #475 head was `fdb6eb8762f5d6dea2e0348ec688319f9ae984e6`, merged as `d5d333f0499aa3071fa08a55b0994006c20c0154`. Both the exact corrected-head check and its integrated push check succeeded.

| Locked Playwright project | Corrected PR [51460476248](https://github.com/Akshat4112/pdf-tools/actions/runs/51460476248) | Integrated push [51491684450](https://github.com/Akshat4112/pdf-tools/actions/runs/51491684450) |
| --- | --- | --- |
| Chromium | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51460476248/job/159024272947) | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51491684450/job/159128822202) |
| Firefox | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51460476248/job/159024272663) | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51491684450/job/159128822072) |
| WebKit (Linux) | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51460476248/job/159024273022) | [Passed](https://github.com/Akshat4112/pdf-tools/actions/runs/51491684450/job/159128821666) |

Each integrated job successfully completed fixture generation, browser synthetic downloads plus independent structural readback, and desktop-layout comparison. The extra complex Writer/Calc benchmark passed on Chromium, and was intentionally skipped by the other two matrix jobs. The exact test runner asserts seven downloads and fifteen expected refusals for each browser, including independently reopened output and the explicit missing-async-iterator regression. Thus these are 21 download checks and 45 refusal checks across the three browser jobs, not distinct documents. The numerical geometry displacements in the preceding table are the earlier local supplementary measurements; the job receipts are not a fresh inspection of retained numerical artifacts.

The corrected-head app/startup/compatibility checks and integrated app/compatibility/deployment workflows also succeeded. The probe remains fixture-hash-gated and excluded from the application build. This updates the earlier pending-cross-browser statement, **not** the closure recommendation: the full representative matrix, resource/cancellation and real-input admission policy, target-program qualification and any native-device release requirements remain outstanding. Keep all shipping tickets gated. #171 can be considered for evaluation-only closure only after a separately reviewed explicit scope decision; no such decision is recorded here.
