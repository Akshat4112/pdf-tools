# Independent TXT/CSV structural layout research (#208/#211)

**Gated research only.** #367 and #368 are already on main; their opt-in
TXT/CSV candidates share the bounded embedded Latin font, measured wrapping,
local cancellation and PDF.js per-page content check. They are not public
routes and remain gated on R4 and preceding release/native acceptance.
Prior tests already cover general wrapping, all supported glyph markers,
large/continued cells, repeated headings, 120-page cap, malformed input,
literal formulas and browser cancellation. This addition does not duplicate
those broad browser suites. It focuses on the gap between a non-whitespace
codepoint readback and **structural whitespace/cell layout**.

The only writer change is to fail closed in the shared measured-line wrapper
on nonfinite/nonpositive available width, negative/nonfinite glyph advances
or cumulative nonfinite width. Both prototype writers already use that
helper. The shared unit test preserves all source characters (including
internal and trailing spaces and supported NBSP) across wrapping and rejects
invalid measurements; no font, glyph policy, page geometry, output text or
production route is changed for valid input.

## Synthetic independent readback

A local Node fixture invokes the current prototype writers directly and
sends only synthetic PDF bytes to a pinned independent PyMuPDF 1.28.0 reader
over stdin. Four actual generated PDFs are checked, not browser downloads.
No arbitrary user file input, network, document artifact output/upload or
publication.

- **TXT A4/Letter:** independently extract every non-whitespace character in
  order, including accented text, NBSP-bearing input, euro sign, literal
  formula/link-looking strings and 56 ordered markers. Inspect actual glyph
  baseline origins: the deliberately blank physical line yields 32 pt
  baseline spacing (2×16), and the rendered tab gap matches the explicit
  four-space reference within 0.03 pt while exceeding the one-space
  reference. Check font metric boxes and actual raster ink within printable
  margins; the independent font's 40.896 pt heading ascender metric box
  extends slightly beyond its nominal line box, rather than indicating
  clipping. Exact visible ink is checked separately.
- **CSV A4 portrait/landscape:** independent parser readback reconstructs
  the actual four-column rectangle grid from PDF drawing objects, groups
  contiguous row bands and assigns each visible non-whitespace glyph to its
  physical cell with cell boundaries. All 69 source data records in order,
  including an entirely empty record and trailing/whitespace-only cells,
  match independently predeclared records; headers repeat on every page,
  even where cells are empty. The quoted three-line cell with a deliberately
  blank middle line retains 28 pt separation and 54 pt cell height.
  Embedded tab placement matches the explicit four-space reference within
  0.03 pt and exceeds the one-space reference. Both column text placement
  and actual rendered grid/ink stay in bounds.
- **Both:** independently check embedded font and ToUnicode, no page links,
  annotation/form objects, embedded attachments, catalog OpenAction/AA,
  AcroForm or Names tree. Only literal strings are drawn, including
  formula-leading =, +, -, @ and reserved-domain URL/mailto-looking
  examples. This verifies absence of those active PDF structures on the
  fixtures, not a guarantee about external viewers that heuristically
  autolink visible text. CSV is not evaluated as spreadsheet data; no
  arbitrary Unicode, exact whitespace extraction, tagged semantic
  table/accessibility or layout guarantee for other inputs.

Repeated header/cell and blank/tab checks use actual independent layout
coordinates, not just emitted non-whitespace sequence. Existing candidate
page-level PDF.js readback remains unchanged; standalone evidence is not
a comprehensive production independent structured-output verification gate.

## Reproduce

Use the already locked application dependencies, Node24 and PyMuPDF 1.28.0
in a separate Python environment. From `app/`:

```sh
npx tsc -p tsconfig.converter-layout.json --noEmit
PDF_TOOLS_CONVERTER_LAYOUT_RESEARCH=1 npx vitest run --config vitest.converter-layout.config.ts
npx vitest run src/__tests__/textPdfPrototype.test.ts \
  src/__tests__/csvPdfPrototype.test.ts src/__tests__/converterCandidateReadback.test.ts
```

All 5 new checks, 17 existing tests and strict research typecheck passed
locally. All synthetic output bytes stay in memory; no browser/device
interaction, arbitrary text, actual downloads, external reader UI, screen
reader or production release verified. Keep both issues open pending the
existing gated browser candidates, R4 dependencies and native-device/
assistive-technology and broader acceptance evidence.
