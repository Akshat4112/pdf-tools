# Rotated/cropped searchable-layer fixture (#190)

**Research only.** Current main already contains the upright #170 searchable
OCR probe, the #461 quarter-turn/translated-crop word-matrix helper and the
fail-closed text preflight. This adds a reproducible **end-to-end fixed
synthetic** fixture with independent checks for every quarter turn and a
byte-identical repeat-pass refusal. The app, public assets, dependencies,
release gate, user-facing OCR and region/proofreading workflow are unchanged.

Each English or German input is generated in memory with six pages: four
raster-only pages at 0°, 90°, 180° and 270° with 400×270 pt offset crop inside
a 600×500 pt media box, a mixed page (selectable native header over a raster
body), and a pure white raster page. Embedded image orientation is deliberately
known, not discovered by OCR. PDF.js renders exact rotated/cropped viewports
at 144 dpi, validates integer dimensions before canvas allocation against the
previous 1.25M-pixel/1,600-side limit, and releases canvases/pages/documents.
The worker selects one existing local ENG/DEU model, checks the exact
compressed file SHA-256 and uses the existing locked dependencies and local
fonts. No model or document selected by the user, no HTTP fallback, no
persistent model cache or artifact upload.

Run the existing fixture-only text preflight before each page. The mixed page
is conservatively skipped, explicitly **not** searchable for its raster
body. Only an exactly opaque-white raster skips blank recognition. The
fixture compares actual OCR to independent predeclared synthetic references,
refuses mismatched/empty/over-budget OCR or uncovered font glyphs, then uses
the existing matrix helper to place recognized words into PDF user space.
The actual layer consists solely of invisible Unicode text mode 3; no masking,
image replacement, flattening or visible overlays. The text writer validates
word bounds and font measurements via that helper. No claim is made for
arbitrary text/other fonts, text-region decisions or automated duplicate
detection.

Reopen outputs in PDF.js, Poppler and PyMuPDF. Check exact extracted references
including Unicode, unchanged page geometry/crop/rotation, exact unchanged
visible render pixels in each reader and independent rotated word width and
vertical-center placement against OCR raster boxes (3 pt maximum tolerance).
Repeat the same preflight on the output; all formerly OCR'd and native-header
pages skip existing text, the blank still skips, no rewrite occurs and output
bytes remain identical. This is an exact fixture idempotence check, not a
general PDF sanitization or duplicate-layer proof.

## Reproduce

Node 24, Poppler command-line tools and PyMuPDF 1.28.0 are required.
Run from the repository root, with the pinned Python environment already
active:

```sh
node --test spike/pt-sp-005/word-matrix.test.mjs spike/pt-sp-005/page-disposition.test.mjs
cd spike/pt-sp-005
npm ci --ignore-scripts --no-audit
node searchable-layer-fixture.mjs
```

Dependency installation is separate from the fixture. The real local
Tesseract.js 7.0.0 model packages remain 1.0.0,
`4.0.0_best_int`; exact compressed ENG SHA-256
`45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91`
and DEU SHA-256
`306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`
are checked. Exact existing lock SHA-256
`36f7908515939a601fbf582e3bb09b29f8188a0c6e1c230137906405bf288178`
is checked. This identifies the local fixture materials, not redistribution
authorization. Synthetic PDF pairs written for independent readers are
removed in a finally block; only aggregate receipts and hashes print.

## Observed local results (Node 24.24.0, Poppler 25.03.0, PyMuPDF 1.28.0)

- 18 existing placement/preflight tests passed.
- 8/8 real OCR pages exact against predeclared normalized references, 22
  recognized words (11 each language); all four rotations exercised.
- All 12 reopened pages: PDF.js, Poppler and PyMuPDF exact visible pixels;
  geometry preserved in PDF.js and PyMuPDF. Both native headers remain once;
  mixed raster body stays unsearchable. Both blank pages remain empty.
- Independent MuPDF alignment max 1.904 pt (ENG), 1.960 pt (DEU).
  Both repeated passes returned byte-identical PDFs without reserializing.
  No document or output files retained.

The synthetic source and output hashes are recorded per execution; PDF
metadata/serialization can vary between runs. This records no general OCR
accuracy, browser Find/select/copy, mobile/device budget, mixed-region OCR,
prior-text reliability or production release claim. Browser stock WebKit Find
limitations were separately reported in issue #190; the fixture neither tests
nor fixes them. Before shipping, complete #188/#191 and R2 release gate,
review the local pack/font licenses and supply chain, and validate wider
degraded/mixed layouts, independent viewer interaction, explicit user
disclosure/coverage, cancellation, real devices, document safety and
proofreading/region review (#408). Keep issue #190 open.
