# Explicit local OCR raster preprocessing fixture (#188)

**Research only.** This addresses a missing preprocessing and coordinate
contract, not recognition. Existing #594 includes small fixed ENG/DEU text
export, searchable-layer and workspace fixtures; this narrower experiment
neither runs nor installs those language packs, does not requalify them and
does not extend #408 proofreading.

The prototype consumes an exact fixed RGBA8 raster in memory, limited to
1,600 pixels per side, 1.25M pixels per raster and a minimum 2 × 2 pixels.
It snapshots that input, composites alpha onto white before converting to
integer grayscale (nearest rounding with weights 0.299, 0.587 and 0.114),
and applies an explicitly selected clockwise quarter turn (0°, 90°, 180°,
270°) by discrete pixel permutation. It has no resampling, automatic
orientation, deskew, document parser, crop or recognition. The result is a
new grayscale raster; input bytes are not altered. Work yields cooperatively
every 16 input rows in Node, and an abort between work batches rejects the
whole operation without publishing partial pixels. This is not a native
browser worker or an app cancellation guarantee. Per-raster buffers and
validation are bounded; browser decoder/process/whole-job memory or deadline
bounds are separate requirements.

A companion function maps finite, half-open upper-left-origin boxes in the
normalized raster back to the original raster, prior to the existing separate
PDF coordinate-transform stage. It rejects invalid/out-of-bounds boxes and
inconsistent plans. No real OCR box, PDF alignment, reading order or text-layer
accuracy is inferred from this fixture.

## Reproduce

Node 24.24.0 and an existing Pillow 13.0.0 independent reader:

```sh
node --test spike/pt-adv-001/preprocess.test.mjs
node spike/pt-adv-001/fixture.mjs
```

The runner accepts no document paths or external inputs; it generates an 11 × 8
asymmetric colored/transparent source with a dark synthetic rectangle, writes
only temporary fixed raw/PGM cases and position metadata, and cleans them in a
`finally` block. PGM is an independently decodable grayscale image interchange
for this fixture, not a released output format. Pillow independently builds
the exact same synthetic source, composites alpha onto white, converts to
luminance, transposes the image, opens each actual PGM and compares every
pixel (predeclared tolerance ≤1 intensity unit for rounding) plus independent
dark-region bounds. It also checks the returned inverse box against the
source rectangle. The receipt contains only aggregate fixed-fixture counts
and reader version. No model, source figure, OCR content or generated image
is uploaded.

Observed local evidence:
- 10/10 Node tests pass: four actual pixel rotations, alpha-to-white handling,
  all singleton inverse coordinates including bounds, fractional-box, sparse-array and
  malformed/oversize refusal, pre-abort and real inter-turn cancellation,
  no partial result, explicit retry, input snapshot and boundary validation.
- 4/4 independently reopened actual PGM images, 352 pixels compared, maximum
  intensity difference 0 (tolerance ≤1); all 4 transformed and inverse
  region bounds matched. Source hash unchanged; CLI refused a filename.

The dedicated isolated workflow repeats these fixed cases without installing
application packages or any OCR engine/language pack. It uses the same pinned
independent Pillow reader version used by existing fixed image workflows.

Keep #188 open: lazy self-hosted language assets and rights/supply-chain
qualification, meaningful degraded-scan/corpus quality, appropriate
automatic-orientation/deskew strategy (if justified), actual browser worker
admission/cancellation, device resource budget and release review remain.
Keep #190/#191/#192 open for broader independently verified appearance,
search/select/copy, coordinate fidelity and confidence/accuracy coverage,
workspace UX/native acceptance and release gates; #408 remains downstream of
qualified recognition. This prototype does not modify a PDF, install a
language asset, advertise supported OCR, or change any production route.
