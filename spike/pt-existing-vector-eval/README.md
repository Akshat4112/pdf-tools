# #412 — Fixed synthetic existing-vector replacement evaluation

**Research only. Keep #412 open.** Earlier fixed raster-image replacement feasibility
does not qualify existing vector object editing. This separate experiment tests
whether replacing one known existing content stream can change an ordinary visible
rectangle without appending an overlay, while retaining the other page. No app
workspace, editor UI, general object discovery, external PDF intake, production
dependency, release, or removal/sanitization claim is introduced.

## Fixture, selection and write

The existing locked pdf-lib 1.17.1 generates a two-page synthetic source in memory
(200 × 180 pt, unrotated, one indirect content stream per page, no other page
resources or annotations). Page 1 contains a single ordinary red filled rectangle,
x=20, y=30, width=80, height=50, in PDF page points; page 2 contains an unchanged
blue reference rectangle. The synthetic source is deliberately not a user file.

Inspect the known rectangle by the exact stream bytes, the single current indirect
reference, fixed page geometry and specified page keys/empty resources on both
pages. The known before/after record identifies page, geometry and RGB fill.
An independent PyMuPDF render verifies that the old red sample is present and
the future green region sample is initially white. This is a fixed test preview,
not an interactive UI or a visual discovery algorithm. Require an exact
matching reviewed record before replacement; a missing or stale review is refused.
Replace the original referenced stream with one green filled rectangle at
x=70, y=80, width=80, height=50. No extra paint or appended overlay, and no
new page. This is not a general vector parser: an extra paint operation or second
content stream is intentionally refused, not silently dropped or flattened.
Original bytes remain unchanged.

## Independent readback

The candidate PDF and source are passed directly in memory to the independent
Python PyMuPDF 1.26.6 reader. Both open without repair, all page geometry and
rotation match, and the saved first page still references one stream at the original
reference. Its exact decoded contents are the single replacement instruction; no
old rectangle instruction is found among the saved decoded streams. The old
sample is white, the new sample is green, and every pixel outside the union of the
old/new bounding rectangles (allowing a one-pixel boundary) matches. The unaffected
second page has the exact same decoded stream and rendered pixels. Those checks
refer only to the fixture and selected rectangle; the supplemental known-string
scan is not a hidden-data proof or redaction claim.

| Input/policy | Observed outcome |
| --- | --- |
| Exact known rectangle, matching reviewed before/after record | Saved copy verified |
| No explicit confirmation | Refused |
| Stale review geometry | Refused |
| Extra content paint operation | Refused |
| Multiple referenced content streams | Refused |

Source-buffer hashes were unchanged. No PDFs or private data were persisted,
uploaded or supplied to the probe.

## Reproduce the executed probe

Run from the repository root with its locked app installation and the separate
Python test environment (pymupdf==1.26.6):

```sh
node spike/pt-existing-vector-eval/probe.cjs app
```

The argument is the app installation path for resolving the existing pdf-lib,
not a PDF input. The probe generates its own exact source and negative fixtures.
The test-only independent reader receives JSON containing internally generated
reference/candidate bytes through stdin. The observed local runtime is
Node 24.24.0, Python 3.12.16; the exact pdf-lib package matches the main lockfile
pin 1.17.1. report.json is the observed output. No hosted or native-browser result
is claimed.

## Remaining acceptance

- Identify real raster/vector object boundaries and nested graphics state, shared
  resource references, transformed/cropped/rotated geometry, blends, clipping,
  text, paths, marked content, unsupported streams and interleaving. Design
  conservative admission with current app rewrite/permission guards, not an
  arbitrary replacement utility or a relaxation based on this fixed fixture.
- Integrate separate explicit object identity, selection, preview, scope review,
  undo/cancel and saved-output verification; refuse ambiguous or unsupported
  objects/references without silently flattening or losing adjacent content.
- Verify representative independent reader source/output geometry, affected
  appearance and unaffected pages/resources, including real edited-browser outputs
  under qualified limits and native acceptance. Earlier raster replacement evidence
  and this vector experiment are complementary partial feasibility evidence, not
  user-facing object editing support or general case preservation guarantees.
