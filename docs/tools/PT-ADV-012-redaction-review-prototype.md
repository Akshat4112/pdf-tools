# PT-ADV-012: review-state prototype (synthetic only)

Open the standalone page at `app/prototypes/redaction-review/index.html`
through a local static server. It is not in the app route registry or production
build. The page has a fixed synthetic illustration, no file input, no attached
removal engine, and no document export.

- Numeric rectangle controls and a native keyboard-accessible review list add,
  remove and undo pending marks. A dashed outline leaves the sample content
  visible; the text explicitly says **Not redacted**. Coordinates are display
  points from the top left of one fixed, unrotated sample page. This isn't a
  coordinate implementation for arbitrary PDFs.
- The separate confirmation dialog explains removal to a fresh copy, unchanged
  original, on-device intent for a future approved workflow, content outside
  marked areas, and image-only loss of selectable text, forms and structure.
  A checkbox is mandatory, its state resets each time, and Escape or Back returns
  to review without requesting a copy.
- The current synthetic request always refuses. Cancellation leaves the marks
  pending, announces that no copy was created, restores keyboard focus, and
  ignores a late completion. Even an unexpected adapter result cannot enable a
  download in this prototype.

The separate #200 local test proved a narrow raster method on synthetic
documents, not a release or an approved runtime engine. This demo neither
invokes that proof nor accepts real documents. A shippable #198 workflow
still requires an approved production engine, reviewable geometry, validated
output, refusal policies, cancellation, accessibility and real-device QA.
The default must remain no downloadable output until the new copy is
independently verified.

Playwright is exercised on desktop and mobile-emulated Chromium. These tests
do not establish physical-device or screen-reader support.

## Additional refusal evidence (2026-12-28)

The synthetic-review browser suite now explicitly passes a success-shaped adapter return, which is not independently verified evidence, and checks that an old cancelled request cannot change a newly pending request. Both remain refusal-only: no file input, download, redacted output or hidden content processing. All 12 desktop/mobile-viewport Chromium synthetic tests passed (six in each configuration), and E2E typecheck passed. Native device/assistive acceptance is not claimed.

[Independent fixed-fixture research](../../spike/pt-sp-004/independent-redaction-gate.md) uses a locally available maintained engine solely for invented data; it rejected opaque overlays, incomplete metadata cleanup, no-garbage-collection rewrites and incremental save negatives. It does not authorize or connect an engine to this demo. Until the actual production engine and exact output verification gate are approved and implemented, a success-shaped result (even if it says verified) must never enable a download.

The 2027-01-02 [shared nonvisible XObject negative](../../spike/pt-sp-004/independent-redaction-gate.md#2027-01-02-shared-nonvisible-image-xobject-refusal)
demonstrates why a successful-looking output is insufficient. The fixed
local candidate cleared known text and metadata and passed independent
visual controls, but an off-page shared image reference retained the
selected image's exact decoded bytes. Independent verification refused the
copy (10/11 checks were not enough). Keep visual marks pending/no download
on this or any unverified result; do not silently broaden redaction to
other references outside user review. No UI/engine integration is added.
