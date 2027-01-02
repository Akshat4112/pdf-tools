# #412 — fixed synthetic image-placement discovery → replacement bridge

**Research only. Keep #412 open.** This distinct fixture-only experiment
joins bounded placement discovery and preview to a source-bound, confirmed
underlying replacement in one flow. Previous main
[shared-image replacement](../pt-existing-shared-image-412/README.md)
and [fixed vector replacement](../pt-existing-vector-eval/README.md) already
prove their scoped mutations. The separately held [#616 image inventory](https://github.com/Akshat4112/pdf-tools/pull/616)
covers one-page discovery and PNG preview; it is not modified or imported here.
This bridge has no arbitrary PDF intake, production editor, user documents,
redaction or sanitization claim, UI, route, upload or dependency change.

## Scope and guard

Generate two fixed ordinary 100 × 80 pt image-only pages internally. The same
4 × 4 RGB image XObject and resource dictionary are shared across both pages;
page 1 draws it twice and page 2 once. Two fixture variants use different
resource names and reversed draw order on page 1. Discover each exact
placement from parsed q/cm/Do/Q sequences, not a hardcoded invocation index.
The fixture admits only hashes of internally authored variants. Strict parsing
requires private page content streams, two ordinary unrotated pages, one
bounded unfiltered plain RGB resource per page, integer aligned positive
rectangles without overlap, and known synthetic pixel bytes. Unsupported
rotation, skew, shared content streams, extra operators and overlap are
explicitly refused; these are not generic PDF parser safety guarantees.

For each selected occurrence, the receipt binds the source SHA-256, page and
content/resource/image references, actual operator index, resource name,
rectangle, original pixel SHA-256, and PNG preview SHA-256. The actual preview
PNG must match the independent MuPDF render crop exactly. The identifier is a
deterministic fingerprint, not an authorization credential. Confirmation and
exact re-inventory of the *whole* receipt (including the preview bytes) are
mandatory. A stale selection from another generated source, altered ID,
rectangle, operator, preview bytes, absent confirmation, unadmitted bytes and
editing the second page outside the fixed scope are all refused with no
candidate returned.

Use pypdf to create a fresh synthetic candidate: a new image and page-local
resources retaining the original shared resource, and replace only the
dynamically selected Do operand. No extra paint operation, global replacement
or new page. The old image intentionally remains for the two other placements:
this is not redaction or private-data removal.

## Actual independent verification, 2027-01-02

From this directory, in an already prepared research environment:

```sh
python probe.py
```

Local Python 3.12.16; pypdf 6.21.4, PyMuPDF 1.26.6, Pillow 13.0.0. Two runs
produced byte-identical aggregate JSON ([report.json](report.json)).
Python compilation passed and external filename arguments were refused.
No source, preview, output or negative-control PDFs/images are persisted.

- Both source variants passed all three independent PNG/placement matches
  (six total). One selected 24 × 24 pt image changed from red to green
  (same geometry, exact **576** changed RGB pixels), identified at different
  operator indexes rather than a fixed selection position.
- Strict pypdf reopens each generated output and checks that every parsed
  operation except the chosen Do operand is unchanged. Independent MuPDF
  reopens without repair, checks actual distinct new and retained shared image
  references, exact image bytes, private edited-page resources, unchanged
  unselected placement pixels and exact outside-selection pixels, and exact
  unaffected second-page decoded content and raster; unchanged source hashes
  were verified. No overlay or extra draw accepted.
- Explicit negative control appends a visible cover using the same green
  image. Its selected-page raster is byte-identical to the actual replacement,
  yet the independent structural check refuses because the original invocation
  remains and an extra draw exists. Visual equivalence is insufficient.
- All **13** fixed no-output refusal cases passed, including stale/tampered
  selection, missing confirmation, out-of-scope page and unsupported geometry.

This completes a narrow discovery→preview→confirmation→replacement experiment
only. A maintained approved production engine, broader safe input scope,
vector discovery, general document and geometry/alpha/profile/mask handling,
undo/cancel/privacy lifecycle, actual browser output and native-device
accessibility, and release review remain open. No production editing or
security guarantee is made.
