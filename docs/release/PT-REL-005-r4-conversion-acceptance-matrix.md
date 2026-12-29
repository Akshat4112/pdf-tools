# PT-CONV-013 — R4 format and acceptance scorecard

**Review-only. No format newly approved.** Issues [#221](https://github.com/Akshat4112/pdf-tools/issues/221) and [#220](https://github.com/Akshat4112/pdf-tools/issues/220) remain open. Baseline main `83628e308f60316338d44ab9a5e3bfe232feded6`. This records observed evidence from exact draft descriptions, existing merged candidate documentation and exact-head workflow statuses at review, not a new experiment or a deployment. All inputs in the cited experiments are authored synthetic fixtures; none establishes arbitrary-file safety, target-program general fidelity, or native-device release approval. Do not equate opening an output with meeting the input format's full conversion semantics.

## What is actually offered

The exact baseline `app/src/registry.ts` supports JPG/PNG → PDF; PDF → JPG/PNG page snapshots (ZIP), selectable text → UTF-8 TXT, and original JPEG extraction (ZIP). No TXT/CSV/HTML/Office/OpenDocument/EPUB/ZIP-to-PDF registry entry, PDF→Office entry, or replacement of original PDF text runs is registered. Existing Edit PDF adds overlays, not original-text replacement. Supported browser conversions and existing per-tool QA stay separate from R4 new-format approval. #574's capability intersection is unmounted and does not add a route. Existing 50 MiB/300-page general quotas are not automatically suitable for a new parser; each candidate needs measured smaller bounds.

## Every literal dependency of #221

| Issue / direction | Evidence executed (or explicitly missing) | Remaining required output/claim gate |
|---|---|---|
| #208 CONV-001 TXT→PDF | Merged #367 bounded UTF-8 layout; #571 actual A4/Letter PDFs independently verify lines, margins, blank baselines and tab spacing. Dedicated exact layout workflow 52400192347 success. | Embedded font coverage/explicit unsupported glyph refusal, actual user download/reopen, device/AT/cancel/retry and measured corpus. Gated. |
| #211 CONV-002 CSV→PDF | Merged #368 literal grid; #571 actual portrait/landscape independent reconstruction 69 data records, four columns, empty/trailing cells and row, repeated headers; checks no active artifacts. | Browser job with independent actual download, delimiters/quoting, multi-page rows and readable widths; treat labels as literal data. Gated. |
| #209 CONV-003 PDF→DOCX | Merged #485 exact dedicated 51460894514: 6 units + 28 actual browser downloads/tests, python-docx, Poppler and Writer readback; #569 says 19 relevant blobs match baseline. Simple selectable text only. | OCR prerequisite, corpus reading order/font/layout limitations, native Office/device acceptance. Explicit reconstruction, no faithful layout. Gated. |
| #210 CONV-004 PDF→CSV/XLSX | #569 actual reviewed UTF-8 CSV bytes, independent stdlib 9 values incl whitespace/long IDs/blank; 32 local tests. Worksheet XML checks not workbook. #546 actual downloaded text-only XLSX independently reopened; locked Chromium/Firefox/Linux WebKit success. | Real PDF region inference, editable/source-linked review, immutable approval, exported cell verification and target spreadsheet typing behavior; no unreviewed/formula execution or perfect tables. Gated. |
| #212 CONV-005 PDF→PPTX | #546 actual image-slide downloads independently reopened, exact decoded pixel equality corrected locked browsers; initial intermittent WebKit mismatch unresolved. #572 22 local Node plus 4 actual synthetic packages at 96/150 DPI, independent python-pptx/geometry/LibreOffice re-export. | Physical/device/PowerPoint open, selected page order/resolution and resource/cancel/privacy qualification. Image slides, not editable reconstruction. Gated. |
| #215 CONV-006 DOCX→PDF | #475 narrow plain text; #576 actual synthetic browser-generated PDF paragraph, 2×2 table and PNG independently checked by python-docx/PyMuPDF. Bytes returned to harness, not actual user download. | Approved local parser/license, representative source files, unsupported constructs, visible simplified-layout approval and target output readback. Gated. |
| #216 CONV-007 XLSX→PDF | #576 selected cached-value range B2:D32: 93 cells, 96 rendered with repeated headers, two pages; stale 99.25 cache preserved, not recalculated; independent openpyxl/PyMuPDF. Browser harness bytes only. | Real selected-sheet/range workflow, cached/formatted values, fit/pagination, native spreadsheet reference and resource limits. No print equivalence. Gated. |
| #214 CONV-008 PPTX feasibility | #577 actual local three in-memory output PDFs rendered from an independent fixed source plan: source text/geometry/PNG/layers checked. Dedicated locked browser workflow 52402927905 queued; actual browser parser/download/Impress test not yet observed. | Compare actual parser output and source reference on selected slides, fonts/shapes/charts/effects; clearly refuse beyond subset. Gated. |
| #213 CONV-009 HTML→PDF | #573 local authored fixed inputs: two PDFs, three pages, 25 lines; independent qpdf/Poppler/PyMuPDF and 11 expected refusals. Controlled isolated network clients, no arbitrary browser input or execution. | Approved inert subset parser and actual UI/device/limits/resource tests; no arbitrary URL capture or HTML fidelity. Gated. |
| #217 CONV-010 RTF/ODF feasibility | Closed feasibility decision only; merged admission docs explicitly defer formats. #575/#578 strengthen limited fixture readback (below). | Closed evaluation does not authorize routes. |
| #218 CONV-011 EPUB/ZIP/HWP/Pages feasibility | Closed feasibility decision only; current merged literal stored-archive EPUB two-chapter reflow and ZIP two-TXT separated output smoke; HWP/Pages not admitted. #579 fixed images ZIP evidence below. | Each real parser, rights/security, representative exported input and device integration gate separately. |
| #222 CONV-012 original text editing | No verified replacement evidence in reviewed cohort; overlay/covered text is not original-text removal. | Actual verified selected-run deletion/replacement, font/glyph support and reflow refusal; independent text/raster readback. Deferred. |
| #219 CONV-014 unified Converter | #574 unmounted allowlist intersection with current registry; 64 local units and 7 actual existing-route Chromium tests. No dispatcher or new output. | Every offered pair actual download/reopen, explicit unsupported pair, no silent fallback/upload; accessible local workflow. Gated. |
| #223 CONV-015 RTF→PDF | #575 two authored 24-paragraph source formats (RTF and ODT), each two pages, 32/16 lines, qpdf/Poppler/PyMuPDF; 11 fixed refusals jointly. | General supported styles/Unicode/objects and approved local parser. Deferred. |
| #224 CONV-016 ODT→PDF | #575 exact plain-paragraph reflow only, source package limited grammar. | Real compressed exporter packages and styles/lists/tables/images/font support; parser/license and verified output. Deferred. |
| #226 CONV-017 ODS→PDF | #578 24 rows/72 string cells one text-list PDF, exact leading-zero strings. | Selected sheets/ranges, typed/cached values, real grid layout/repeated headings/fit. Text list is not spreadsheet rendering. Deferred. |
| #227 CONV-018 ODP→PDF | #578 **failed required slide geometry**: three source slides yield ONE 612×792 text-list page despite valid PDF readback. | One page per selected slide with actual geometry/text/images/shapes; no text-only substitution. Deferred. |
| #225 CONV-019 HWP→PDF | No parser or independently verified output in reviewed cohort. | HWP/HWPX/version detection, approved local engine and target-output corpus; no relabeling or backend fallback. Deferred. |
| #228 CONV-020 EPUB→PDF | Merged #218 literal two-chapter spine ordering; not approved normalized book rendering. | DRM-free supported source, images/styles/fonts, spine order/pagination and external resource refusal; no fixed-layout claim. Deferred. |
| #230 CONV-021 ZIP batch | #579 current known-hash stored ZIP three approved JPG/PNG members and two inert not-offered types; creates three separate PDFs, Poppler geometry/12 marker checks, 4 tests. | Real bounded archive admission, selection/order, no filesystem extraction/recursive unapproved input, independent every-output check; no generic ZIP converter. Gated. |
| #232 CONV-022 Pages→PDF | No approved proprietary document parser/output in reviewed cohort. | Actual supported document versions and text/fonts/images/tables/page layout; embedded preview is not conversion. Deferred. |
| #229 CONV-023 PPTX→PDF workspace | Uses #577 as prerequisite only; no actual product workspace or general PPTX-input admission. | Verified selected-slide output, geometry, explicit fonts/shapes/image limits; no claim of faithful rendering if test fails. Gated. |

## Immutable review receipt

Exact workflow states below are point-in-time. A queued workflow is not a pass; generic preflight/compatibility alone is not target-output acceptance. Dedicated #546 (52395375951) and #571 (52400192347) passed; #577 (52402927905) and #569 (52399825354) were queued. Other draft local evidence is attributed to its own review, not silently upgraded to hosted output. Recheck exact heads before integrating.

| Draft | exact head | workflow runs |
|---|---|---|
| [#546](https://github.com/Akshat4112/pdf-tools/pull/546) | `dfec867566a8096ace0a8af1d2da7af704f35f7c` | 4/4 success; 0 queued/running |
| [#569](https://github.com/Akshat4112/pdf-tools/pull/569) | `aef88ce2c396f3367ac7da6821131dd75c98495a` | 2/4 success; 2 queued/running |
| [#571](https://github.com/Akshat4112/pdf-tools/pull/571) | `32004d0eb7c038f7184b6f596c2d2c1a9bfa8d32` | 18/24 success; 6 queued/running |
| [#572](https://github.com/Akshat4112/pdf-tools/pull/572) | `3932edbaf539b7c465db70a18ebe66a01e969735` | 1/3 success; 2 queued/running |
| [#573](https://github.com/Akshat4112/pdf-tools/pull/573) | `f5ce868945e0887ea708b93659fa115922cdece9` | 2/3 success; 1 queued/running |
| [#574](https://github.com/Akshat4112/pdf-tools/pull/574) | `9074b8748d2a78b6f3f3ab184d27dc150c784c74` | 2/11 success; 9 queued/running |
| [#575](https://github.com/Akshat4112/pdf-tools/pull/575) | `d833520ac735ed48f88af048d7aece14cd69cbfe` | 0/3 success; 3 queued/running |
| [#576](https://github.com/Akshat4112/pdf-tools/pull/576) | `58a8e67de55f6b2eb46d9ce33b16a86423458fb6` | 0/3 success; 3 queued/running |
| [#577](https://github.com/Akshat4112/pdf-tools/pull/577) | `6d7aecc27260c745288f9c516cd43bca34221092` | 0/4 success; 4 queued/running |
| [#578](https://github.com/Akshat4112/pdf-tools/pull/578) | `1721923b4890bad0176c84fdf4d73cc7002dcfe9` | 0/3 success; 3 queued/running |
| [#579](https://github.com/Akshat4112/pdf-tools/pull/579) | `57eae46a8463eae548782bbf00dc5e0360ba384d` | 0/18 success; 18 queued/running |

## Release decision

- **No new R4 pair is approved for the public site now.** Existing isolated evidence is valuable, but #204 advanced release, #171 Office fidelity, #221 output matrix, device/privacy/security/runtime/rights gates remain outstanding. Feasibility issue closure is not shipping.
- For each intended pair, record source format/version, exact approved subset, fixture SHA-256, parser/engine version/rights, resource measurements, actual browser job/download SHA, independent parser/target-program and visual readback, repeat/error/cancel behavior, and corresponding visible limitation copy. Test the frozen candidate with exact Chromium/Firefox/WebKit, physical supported devices and accessibility controls. Distinguish reference-renderer evidence from browser engine evidence and native target programs from Linux substitutes.
- Where unsupported features are encountered, refuse clearly before release: no partial misleading output, hidden backend/upload, silently reduced fidelity or universal format claim. Publish exact supported examples only after reviewer approval and verified deployed artifact/route. Failed formats stay unavailable.
- Use existing [Office fidelity gate](../spikes/PT-SP-006-office-fidelity-gates.md), [format-admission evidence](../spikes/PT-CONV-010-011-format-admission.md) and [PDF-to-DOCX candidate](../tools/PT-CONV-003-pdf-to-docx-candidate.md) as reproducible starting points. Follow their documented commands and exact scope. This scorecard does not change those implementation or release gates, close issues, enable routes, or rerun CI.

## 2026-12-29 hosted receipt refresh (UTC)

The previous snapshot represents December 28 evidence; it remains intact. These are exact-head hosted workflow counts at the later review, not independent target-format or physical-native acceptance; a green general workflow is not evidence that a specific format is accurate.

| Candidate | Exact head | Hosted workflow runs | Disposition |
|---|---|---|---|
| [#546](https://github.com/Akshat4112/pdf-tools/pull/546) | `dfec867566a8096ace0a8af1d2da7af704f35f7c` | 4/4 succeeded | Isolated research evidence; no shipping approval |
| [#569](https://github.com/Akshat4112/pdf-tools/pull/569) | `aef88ce2c396f3367ac7da6821131dd75c98495a` | 4/4 succeeded | Isolated research evidence; no shipping approval |
| [#571](https://github.com/Akshat4112/pdf-tools/pull/571) | `32004d0eb7c038f7184b6f596c2d2c1a9bfa8d32` | 24/24 succeeded | Isolated research evidence; no shipping approval |
| [#572](https://github.com/Akshat4112/pdf-tools/pull/572) | `3932edbaf539b7c465db70a18ebe66a01e969735` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#573](https://github.com/Akshat4112/pdf-tools/pull/573) | `f5ce868945e0887ea708b93659fa115922cdece9` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#574](https://github.com/Akshat4112/pdf-tools/pull/574) | `9074b8748d2a78b6f3f3ab184d27dc150c784c74` | 11/11 succeeded | Isolated research evidence; no shipping approval |
| [#575](https://github.com/Akshat4112/pdf-tools/pull/575) | `d833520ac735ed48f88af048d7aece14cd69cbfe` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#576](https://github.com/Akshat4112/pdf-tools/pull/576) | `58a8e67de55f6b2eb46d9ce33b16a86423458fb6` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#577](https://github.com/Akshat4112/pdf-tools/pull/577) | `6d7aecc27260c745288f9c516cd43bca34221092` | 4/4 succeeded | Isolated research evidence; no shipping approval |
| [#578](https://github.com/Akshat4112/pdf-tools/pull/578) | `1721923b4890bad0176c84fdf4d73cc7002dcfe9` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#579](https://github.com/Akshat4112/pdf-tools/pull/579) | `57eae46a8463eae548782bbf00dc5e0360ba384d` | 18/18 succeeded | Isolated research evidence; no shipping approval |
| [#581](https://github.com/Akshat4112/pdf-tools/pull/581) | `51333db30cd15fb3f24d18630e6b2965023f03ce` | 2/3 succeeded; PT-QA-002 browser compatibility failure | Held due failed compatibility and scope gates |
| [#582](https://github.com/Akshat4112/pdf-tools/pull/582) | `acb376c91b2afb9e9e3351434d920e7fe1928388` | 3/3 succeeded | Isolated research evidence; no shipping approval |
| [#584](https://github.com/Akshat4112/pdf-tools/pull/584) | `96b3f9796ae9fb2b034f2379419498cca2e51807` | 3/3 succeeded | Isolated research evidence; no shipping approval |

Later isolated #584 shows an actual fixed synthetic text replacement with independent visual/readback and an overlay-only negative control; it does not qualify arbitrary PDF original-run editing or the unapproved engine. #582 demonstrates fixed in-memory EPUB spine reflow and metadata refusals, not general EPUB compatibility. #581 documents HWP/HWPX/Pages deferral and remains withheld because existing locked Linux WebKit R2 crop verification failed despite documentation-only changes. No replacement capability, format, backend, or parser is approved by these receipts. The release decision, ODP negative result, rights and native-device gates remain unchanged.

Subsequent exact candidate #591 `2ec029863198186ecc88a38bbe5c1d823db55b92` failed the same locked Linux WebKit crop Download-visibility assertion ([run 52499910212](https://github.com/Akshat4112/pdf-tools/actions/runs/52499910212)). It remains **unmerged/held**. Stacked draft [#592](https://github.com/Akshat4112/pdf-tools/pull/592) `3d07da8a55c66b886f75d3e309cd70d0f3b5ceee` is diagnostic-only, with unchanged quick-path output assertions and an additional settled-preview control; hosted result pending at review. No fix is claimed. Keep native sign-off and feature release separate.
