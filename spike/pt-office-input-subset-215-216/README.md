# #215 / #216 — fixed synthetic simple-table/image and selected-range conversion

**Evaluation only. Both shipping issues remain gated by R4 and #171.** No production dependency, tool route, client file picker, backend, general Office-input support or release is introduced. Existing [#475 Office input/inverse evidence](https://github.com/Akshat4112/pdf-tools/pull/475) already verified plain DOCX paragraphs and an XLSX two-cell row, and refused complex cases. [#546](https://github.com/Akshat4112/pdf-tools/pull/546) concerns the inverse direction (PDF to reviewed XLSX and raster PPTX), not these input cases. This narrow complementary experiment adds a simple DOCX table with an embedded inline raster image and a multi-sheet XLSX with a selected range, date/decimal formatting, pagination and a cached formula. The output uses a new simplified layout, not Word or Excel layout equivalence.

## Frozen original fixtures and runtime

- Four self-authored deterministic OpenXML ZIP fixtures; generated independently under Python 3.12.16 using python-docx 1.2.0, Pillow 13.0.0 and XlsxWriter 3.3.5. Regenerating all four produced exactly equal SHA-256 values. The test only accepts these four known hashes before ZIP extraction, at a 64 KiB input cap and 16 KiB per requested part; this is **not** arbitrary archive-bomb protection or general XML/input admission.
- Local supplementary Chromium 143.0.7499.0 (existing @sparticuz/chromium 143.0.4 native executable, SHA-256 `52bfc7e573cc3d0f1647ef4c10e646c47ae7bf5f9a7e8c0f7832abd961fb5c0c`), Node 24.24.0, exact Playwright 1.58.2, pdf-lib 1.17.1 and fflate 0.8.3 from the app's locked dependency tree. System Chromium launcher was missing its binary; supplementary result is **not** the locked browser matrix, native Safari or device qualification. The writer and ZIP libraries are existing MIT dependencies; no new runtime packages or binaries are introduced.
- The lab loads only a locally generated blank file, injects known local library and probe JavaScript (never scripts from documents) and returns generated PDF bytes to the local harness. No HTTP server, backend, third-party fetch, arbitrary upload or active document content; the page's HTTP/HTTPS routes are blocked and no such request was observed. This is not a full OS-level network, storage or lifecycle audit. Results are actual browser-generated PDF bytes independently saved and reopened, not a real user download or conversion UX test.
- The explicit `confirmed` boolean tests the simplified-layout precondition only; it is not evidence that a production confirmation interface exists. The probe refuses missing confirmation. Only the exact fixed synthetic sheet/range is admitted; changing the selection is refused. The raw synthetic PDFs and source ZIPs remain local, outside Git.

## Observed DOCX subset

Original document contains 3 text paragraphs, a non-merged 2 x 2 table (Item/Count, Widget/42) and a 64 x 32 RGB two-color PNG with a 144 x 72 pt inline placement. The browser resolves its internal relationship, draws the paragraphs, table and embedded PNG sequentially into a newly laid out 612 x 792 pt PDF, using Standard Helvetica. Independent python-docx 1.2.0 recovered those exact source paragraphs, table cells and inline image geometry; PyMuPDF 1.26.6 reopened the actual one-page output with no repair, checked exact selectable word order, every cell's text within its own rectangle, all four vector border rectangles, image dimensions and placement, and expected red/blue rendered pixel samples. Preceding/following paragraphs did not overlap the image. Repeat output after negative cases reopened with identical page raster digest, though PDF byte hashes may differ. The synthetic merged-cell DOCX refused before any output; not a claim about arbitrary merged tables.

## Observed XLSX subset

Original contains two sheets, `Exclude` and `Selected`; only `Selected!B2:D32` (3 columns, header + 30 rows, **93 source cells**) is selected. Shared strings, cached numeric formula output and the exact fixed decimal/date formatting rules (`0.00` and `yyyy-mm-dd`) are decoded. The synthetic formula `=1+1` intentionally has a stale cached value 99.25. Output shows **99.25**, not 2.00: this verifies cached-value behavior and illustrates why cached results may be stale. No formula recalculation, execution or remote query is performed. The generated simplified Letter table repeats the heading and headers on both pages (24 data rows + 6 data rows; **96 rendered cells** including repeated header). It labels cached values as not recalculated.

Independent openpyxl 3.1.5 opened the source with and without cached-value mode, verified sheet names, stale formula/cache, explicit source formats, selected rows, and out-of-range/other-sheet sentinels. PyMuPDF reopened the actual two-page output and independently compared every cell against its source value/formatted representation, every grid rectangle, page geometry, row order/count and repeated header, with no outside-range/sheet sentinel and no out-of-bounds words. The missing-cache variant's independent source readback has no cached formula result; the browser refused it rather than silently computing or losing the value. Repeat output after negative cases yielded identical page raster digests.

All three visual pages were also inspected: table cells/image were visible and in order; repeated XLSX header and page break were intact. No reference Word/Excel visual-equivalence score is claimed; inherent reflow, typography and print settings deliberately differ.

## Actual refusals and limits

Seven expected refusal cases: merged Word table; missing formula cache; changed DOCX bytes; unconfirmed simplified DOCX; unsupported sheet selection; unconfirmed simplified XLSX; empty input. Each returned only the refusal, not PDF bytes. These are bounded research checks, not complete security or privacy tests. Two positive runs plus two repeat runs each reopened and passed the independent source/content/geometry checks. See `receipt.json` for exact SHA-256 values and observed checks.

Reproduce from repository root with the existing locked app dependency tree and already available local browser binary, no new dependency install during the probe. Use new private working directories outside Git, and do not supply user documents.

```sh
python3 spike/pt-office-input-subset-215-216/fixtures.py /tmp/pt-office-fixtures
node spike/pt-office-input-subset-215-216/run.cjs app/node_modules /tmp/pt-office-fixtures /tmp/pt-office-output /path/to/verified/chromium
python3 spike/pt-office-input-subset-215-216/verify.py /tmp/pt-office-fixtures /tmp/pt-office-output
```

The Python independent reader uses PyMuPDF test-only; no browser application import or redistribution. Test-only source/render files are generated in the given output directory, never committed.

## Remaining shipping gates

The two specific missing directions have additional real synthetic browser evidence, not R4 approval. Required work still includes conservative general file admission, explicit unsupported input/relationship/style/feature policy, safe XML/ZIP/expansion/resource limits, comprehensive representative/negative fixtures, Unicode/font and complex table/inline versus anchored-image handling, selection and pagination UX, cache freshness and date-system/format disclosure, user confirmation, actual download/reopen, cancellation/retry/storage and resource lifecycle, cross-browser/physical devices and independent target-program benchmarks. Charts, hidden content, merged cells, external links, formulas beyond cached-value presentation, print areas and native Word/Excel fidelity remain unqualified. Keep #215/#216 and R4 shipping gates open; never advertise this lab as arbitrary Office conversion.
