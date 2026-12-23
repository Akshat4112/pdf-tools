# PT-CONV-002: CSV to PDF (nonproduction prototype)

The isolated writer parses local synthetic fixtures and draws a selectable-text
table. There is no public registry entry, UI, route, upload or new dependency.
This draft builds on the unmerged TXT candidate (#367) for shared font layout,
worker lifecycle and verified download controls.

- Strict UTF-8, optional initial BOM, explicit comma, semicolon or tab; no
  delimiter guessing. Standard double-quoted fields, doubled quote escaping,
  embedded newlines and trailing empty cells. Normalize CRLF/lone CR to LF,
  including quoted line breaks. Refuse ambiguous quoting and records with
  column counts not matching the header. Require a non-empty first header row
  and at least one data record.
- Limit 256 KiB, 100,000 normalized text units before and after tab expansion,
  1,000 records including the header, 12 columns, 4,000 text units per cell,
  120 generated pages. Embedded tabs become four spaces for the PDF only, not
  before delimiter/quote parsing. Unsupported glyphs generate an error with
  code point and cell coordinates, not substituted text. Same compact OFL-1.1
  PDFToolsSans font as the TXT prototype, limited to supported simple Latin.
- Give wider columns more space while maintaining a minimum width, measure
  each line, preserve long tokens by wrapping, and repeat headers across A4
  portrait or landscape pages. Keep an ordinary row together; split an
  overheight row at line boundaries without dropping text. Oversized headers
  that leave no body space and over-page-limit tables are refused.
- Treat all cell contents as data. Formula-looking text is not evaluated,
  formatted as a spreadsheet, turned into links, or added as document actions.
  No XLS/XLSX, automatic type conversion, custom fonts, RTL/complex scripts,
  tagged-table, or semantic-layout claim.

Independent PyMuPDF extraction and raster checks verify the headings on each
page, dimensions, clipping bounds, exact long-cell content, all 76 ordered data
rows and accented/literal formula-like fixtures. A production workflow still
needs accessible controls, explicit delimiter/preview decisions, cancellation,
real-device checks and return-file verification.

```sh
export PDF_TOOLS_CSV_PROOF_DIR="$PWD/proof-output"
(cd app && npx vitest run src/__tests__/csvPdfPrototype.test.ts)
python scripts/verify-csv-pdf-prototype.py proof-output  # PyMuPDF and Pillow
```

## Local release candidate

This stacks on TXT candidate #367 for the bounded font and line layout,
worker lifecycle, local PDF.js page-count check and verified download controls.
Use the same commands in the TXT candidate documentation, then open
`/pdf-tools/candidates/csv-to-pdf.html` in the candidate preview. The candidate
supports UTF-8 CSV or TSV with a header, explicit comma/semicolon/tab, and A4
portrait or landscape. Field delimiters inside quotes and escaped quotes stay
as data, and formula-like cells are printed literally. The original source
never changes. Input tabs inside parsed cells are shown as four spaces.

Browser tests exercise a real twelve-column landscape download over multiple
pages and independently check the ordered cells, repeated headings, dimensions
and text bounds in PyMuPDF. A second check covers malformed quoting, unsupported
glyphs and recovery with a TSV download. These are synthetic desktop and mobile
Chromium emulation tests, not native device or screen-reader sign-off. The app
registry, deploy build and sitemap contain no CSV route. Keep #211 open pending
#208, the normal R4 release gates and native browser/AT verification.


The portrait boundary check independently reopens a real 12-column PDF to verify
that reconstructed cells remain exact and every wrapped fragment stays inside
its column. A 13-column input is refused. A separate landscape test accepts a
120-page download, reopens it to check every repeated header and ordered record,
and then verifies that a 121-page input shows the page-limit error without a
partial or prior download. These are synthetic browser checks, not device sign-off.

## Dec 23 refreshed-main stacked content readback

The CSV draft has been refreshed non-force atop the updated #367 TXT
candidate. Its relative changes remain CSV-only and neither converter is
in the production registry, normal build or sitemap. The CSV writer now
provides the shared verifier with its intended page-specific text sequence,
including every repeated header and each wrapped/continued cell fragment in
actual drawing order. The independently reopened PDF.js page count and
non-whitespace code point sequence must match before publishing a local
Download PDF link; a valid page count with missing/substituted text fails closed.
This check is page-level text integrity, not a structured cell-extraction,
whitespace-preserving or semantic layout guarantee. Independent tests continue
checking every column's geometry, record order and text bounds.

Supplementary Chromium 158 (desktop and Pixel-emulated profiles) exercised
actual CSV and TXT downloads from the same opt-in build. In addition to the
existing 12-column portrait/landscape, 780 ordered cells, 120/121-page boundary
and invalid quote/glyph recovery checks, CSV tests independently reopen a
continued landscape table containing a 3,000-character cell, escaped quotes,
embedded line breaks, accented Latin, euro sign and formula-like `=5+7` and
`@SUM(7)` literals. All long-cell fragments remain present, repeated headers
are intact, spans stay within page bounds and no actions/links/widgets are
present. The deliberate content-manifest mismatch test keeps PDF bytes and
page count intact while requiring verification rejection. The CSV-specific
cancel-during-verifier regression verifies no stale output, then retries the
same selected CSV in landscape and independently reopens its actual contents.

The shared candidate CI introduced by #367 now runs the stacked CSV-specific
units when present and both isolated candidate browser suites in locked
Chromium, Firefox and Linux WebKit. The normal custom-domain build remains
50 pages with no candidate routes. Native mobile Safari/Android downloads,
screen readers/zoom, #367 integration and preceding R4 release dependencies
stay open. No route release, issue closure or broad Unicode claim is implied.

### Locked-browser compatibility follow-up

The first stacked hosted run exposed the same WebKit PDF.js async-stream iterator issue and Firefox retry-focus timing issue as #367. The stack now inherits #367's standard stream reader and post-commit focus fix; no CSV logic or original test is removed. All browser-download, page content, repeated-header, continuation, page-limit, cancellation and no-stale-download checks remain defined and enabled, including the Firefox retry-focus assertion. Exact-head hosted rerun is required.
