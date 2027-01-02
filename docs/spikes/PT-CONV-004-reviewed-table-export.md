# PT-CONV-004 — reviewed table export feasibility

Refs [#210](https://github.com/Akshat4112/pdf-tools/issues/210). This is an isolated source-level feasibility check, not a publicly mounted conversion feature. Keep the issue open.

## Existing evidence

- Merged [#456](https://github.com/Akshat4112/pdf-tools/pull/456) groups selectable, horizontal text in a **supplied** grid with strict bounds; it does not detect every table. [#457](https://github.com/Akshat4112/pdf-tools/pull/457) captures immutable current-cell review and revokes approval on edit/selection changes. [#458](https://github.com/Akshat4112/pdf-tools/pull/458) emits only inline-text worksheet XML. Existing CSV serialization quotes the literal subset and refuses unsupported formula-like/punctuation-leading values, not silent prefix insertion.
- #210 discussion records earlier synthetic actual browser CSV/XLSX downloads parsed independently by Python CSV/openpyxl and LibreOffice; these are targeted prior harness receipts, not proof of arbitrary PDF recovery or spreadsheet desktop import semantics.
- Separate still-draft [#546](https://github.com/Akshat4112/pdf-tools/pull/546) at exact head `dfec867566a8096ace0a8af1d2da7af704f35f7c` wraps the approved worksheet in an owned workbook package for known synthetic PDF fixtures. [Its hosted feasibility workflow](https://github.com/Akshat4112/pdf-tools/actions/runs/52395375951) passed on locked Chromium/Firefox/Linux WebKit; independent openpyxl/ZIP readback verifies nine text cells including benign formula-like labels, no formulas, no external links, and refusal of stale review/unsupported sources. It remains separate; no workbook packager is duplicated by this candidate.

## Small new durable boundary

`reviewed-csv-export.mjs` composes the existing immutable review gate and CSV serializer. A caller prepares a CSV only after explicit comparison approval; `readBytes()` validates the same approved snapshot immediately before returning fresh UTF-8 bytes. Edits and reselections revoke prior preparations. A future UI must recheck immediately before publication and must not cache or publish stale bytes. The adapter does not provide a download UI or prove that a user visually reviewed the source.

Three integration tests exercise a fixed synthetic grid of selectable spans, not PDF.js extraction. Python standard-library CSV independently parses the exact returned bytes; comparison includes multiline text, quoted content, decimal commas, leading-zero/long identifiers, genuine empty cell and reviewed date-like edit. Formula-like benign labels are refused by CSV without mutating cells; independent XML parsing verifies the same approved strings as inline worksheet text and no formula element. This XML is not itself a workbook; #546 provides separate actual workbook evidence.

Run from repository root with Node 24 and Python 3 (no package installation):
`node --test app/spike/pt-conv-004/*.test.mjs`

CSV readers may infer types, dates or numbers; quoting is not a universal spreadsheet type or formula interpretation guarantee. Formula-like labels can stay literal in the qualified inline-text XLSX path or be refused in the CSV subset; never silently alter values. Native desktop Excel, real selection/region mapping and manual review UI, ruled/borderless/merged/scanned mixed tables, representative corpora, abuse/resource qualification, and R4 dependencies #171/#204 remain open. No arbitrary-page table conversion, native device acceptance or release claim.

## 2027-01-02: explicit Unicode line-boundary refusal

The reviewed CSV prototype previously accepted otherwise letter-leading
values containing U+2028 LINE SEPARATOR or U+2029 PARAGRAPH SEPARATOR,
including text followed by a formula-like literal label. Only LF/CRLF
have explicit field-internal line semantics in this conservative CSV
profile. Refuse the ambiguous Unicode separators without rewriting the
approved value; this does not assert that a particular spreadsheet
executes such a field or establish universal CSV formula safety.

The new integration test edits a reviewed synthetic cell to a literal
value containing both separators and formula-like labels. The CSV exporter
refuses the exact cell without echoing or modifying it. Independent Python
XML parsing confirms that the same approved value remains an exact
inline-string worksheet value, with no formula element. This XML is not
an XLSX workbook; the separate held #546 workbook evidence remains outside
this change, as are actual PDF source region/review UI, native Excel and
R4 gates. `node --test app/spike/pt-conv-004/*.test.mjs`: 33/33 passed
locally, all previous tests preserved. No new dependency, route or
publication claim.
