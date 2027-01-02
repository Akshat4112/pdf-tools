# Scan capture, manual cleanup and multi-page PDF fixture (#202/#201)

**Research only.** Prior #423 is already on main: browser fake-camera
lifecycle and explicit preview gesture, denial, delayed stream cleanup and
track termination. This adds distinct generated-raster cleanup, reviewed
page-stack management and actual independent PDF readback. It does not
mount a product route or access a real camera, media device, user file,
network service or document upload. R2/R3 prerequisites remain closed to
production shipping.

## Scoped fixture

The standalone stack reuses the existing camera lifecycle helper with
**injected mock** video and stream/permission callbacks; no browser camera
API is called. No open occurs until explicit simulated confirmation; audio
is false, denied mock permission can retry, exiting detaches/stops and a
late grant is stopped rather than attached. This is mock state/cleanup
evidence, not a physical permission or OS behavior claim.

Generated RGBA8 frames are accepted only from a confirmed active fixture
preview, independently bounded before allocation: 1,600 pixels per side,
1.25M per raster, up to 4 pages and 3M stored pixels across original +
reviewed buffers. Manual corners must be in explicit TL/TR/BR/BL order,
within the source raster and form a nondegenerate clockwise convex
quadrilateral with a bounded projective denominator. The test rectifies
the homography using inverse sampling with bilinear interpolation (including
an independent projective-center/diagonal-intersection oracle). Exposure
adjustments are explicit grayscale, brightness ±64, contrast 0.5–1.5;
transparent RGB is composited on white. No automatic document boundary,
orientation, blur, shadow/lighting removal, dewarping or quality claim.
A wrong corner order is not guessed or auto-corrected. After manual rectification,
the fixture now accepts a declared clockwise rotation of 0, 90, 180 or 270
degrees; the caller's width/height describe the rectified raster before rotation.
For 90/270 degrees the output dimensions swap. This is an explicit quarter-turn,
not automatic orientation detection. Final pixels are written directly to
rotated coordinates with the same pixel count and no second rotation raster.
All other angles/types are refused before output allocation.

The caller supplies output dimensions within the same raster budget.
The stack retains original/clean copy separately; each review must be
explicit, re-review/retake invalidates the old cleaned result, order accepts
an exact permutation of page IDs, and a missing review refuses preparation.
Stopping preview retains the selected pages for review; exiting stops
the mock camera and clears owned buffers and page state. Owned discarded
arrays are overwritten then released, **not** a secure erasure or browser
memory guarantee. Preparation returns distinct reviewed copies whose
caller owns the lifecycle. The synthetic writer clears those copies
after the independent PDF check. There is no OCR in this fixture.

## Reproduce

Use Node 24, the existing isolated spike package lock and PyMuPDF 1.28.0.
Dependency installation is separate; the image/PDF fixture reuses the
locked installed `@napi-rs/canvas` and `pdf-lib` libraries (no new
dependencies or actual OCR/model initialization).

```sh
node --test spike/pt-adv-013/scan-cleanup.test.mjs
npm ci --prefix spike/pt-sp-005 --ignore-scripts --no-audit
# Activate isolated Python environment containing pymupdf==1.28.0.
node spike/pt-adv-013/scan-pdf-fixture.mjs
```

Local observed Node v24.24.0 and PyMuPDF 1.28.0 results:

- All 9 manual geometry, raster/stack bound, exposure, mocked consent/denial/
  late-grant, retake/reorder/remove/reset tests passed.
- Three different generated rasters underwent explicit perspective cleanup,
  one page was retaken and re-reviewed, order was changed from 1,2,3 to
  3,2,1. The mock preview stopped and captured stack became empty before
  PDF writing. A separately saved actual synthetic PDF was reopened.
- Independent PyMuPDF checks found exactly 3 ordered pages of the expected
  different geometry, one local image on each, exact RGB render equality
  against each reviewed raster, no native text or widgets/annotations.
  The PDF was removed and temporary reviewed-copy buffers cleared.
- Example synthetic PDF SHA-256
  `1852ff81370b1e27ef85d8a9336eb4bd16514c1405285d9399d77c8a8881d91a`
  (metadata/serialization hashes may vary). No personal content or output
  PDFs are retained or uploaded.

## 2027-01-02 bounded rotation follow-up

Application-independent synthetic reference only, based on main
`9abd3f03393a15213236495854e7a239563bcc7b` and the existing merged #594 cohort.
The existing camera mock, review/retake and PDF writer remain unchanged in
scope; no new dependencies, camera access, product route or output compression.

- On Node 24.24.0, **11/11** cleanup/stack tests passed, including a non-square
  four-color independent corner permutation oracle for all four quarter-turns.
  Six invalid rotation values are refused, the source pixels remain unchanged,
  and invalid re-review withdraws the previous result. Storage pixel count
  remains unchanged for a valid quarter-turn.
- Installed the original spike lock (SHA-256
  `36f7908515939a601fbf582e3bb09b29f8188a0c6e1c230137906405bf288178`)
  without scripts, using its pinned canvas 1.2.1 and pdf-lib 1.17.1.
  No OCR model was initialized.
- The actual generated local three-page PDF now has the first reviewed page
  manually rotated 90° clockwise and dimensions 96 × 140 points, followed by
  100 × 75 and 120 × 90 points in order 3,2,1. Independent PyMuPDF 1.28.0
  reopened it without repair, verified exact rendered RGB hashes for all
  pages, and checked a fixed independent corner-color oracle: the dark green
  marker is at the rotated page's top-right, while three other corners retain
  their distinct expected background. Each page contains one image and no
  native text/widgets/annotations. The mock track stopped, stack cleared, and
  temporary PDF and reviewed copies were discarded.
- Example local PDF SHA-256
  `cab786877ba329e11bf4da60c65f479555c0f68fcb17c88ce21e8329e5061333`
  (metadata/serialization hashes may vary). This is synthetic saved-file
  verification, not physical-phone capture, product UI, deployed download,
  OCR, scan-quality or secure-erasure evidence.

Keep #202/#201 open for native device permission prompts and interruption,
real capture/retake and manual corner controls, keyboard/accessibility,
camera switching, bounded browser memory and resource cleanup, wider real
scan quality, output size/DPI and page-size choices, actual mobile local
download/reopen, error/reset and privacy audits, optional OCR integration
only after #188/#191/#190/#192 acceptance and R2 release gate. This is one
synthetic image-only PDF path, not a camera-to-PDF product workflow.
