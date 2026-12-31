# Local OCR-to-TXT coordinator fixture (issues #188 and #191)

**Research only.** No new application route, user-selected documents, public
model files, searchable PDF layer, dependency, release or change to the R2
shipping gate. The existing #444 and #452 research work is already on main.
This advances the missing all-or-nothing orchestration step by composing the
existing worker owner, raster preflight, exact-white check and TXT formatter.

The coordinator validates each declared shape before calling an injected local
raster provider, permits only explicit ENG or DEU selection, at most eight
synthetic pages, 1,600 pixels per side, 1.25M pixels per raster, 5M pixels across
the selection, and 65,536 bytes including the final labeled text output.
One raster and worker-at-a-time is the intended adapter contract; declared
bounds are not a browser memory guarantee. A renderer must independently honor
the requested shape and abort signal and release its own resources. An
unresolved renderer/worker cannot publish after its job is canceled or exceeds
the total deadline. A raster that arrives late still gets disposed.
Completion reports monotonic per-page counts; partial output never publishes.
Blank-only jobs provide no blob; exact opaque white pages skip OCR, but faint,
transparent, near-white or malformed rasters do not silently become blank.
Before each request/reset the callback clears stale result state; a future
download adapter must revoke old URLs and handle browser storage separately.

Confidence is the raw engine score when supplied, or unscored. No threshold
is enabled by default; a research-only explicitly supplied threshold labels
low confidence without modifying UTF-8 bytes. Scores are not probabilities
and **all** recognized text needs review. No automatic orientation or deskew,
resampling, broad recognition accuracy, mixed content, or confidence
calibration is inferred.

## Reproduce the isolated fixtures

Use Node 24, installed lockfile dependencies and no user documents.

```sh
node --test spike/pt-adv-002/ocr-text-export.test.mjs \
  spike/pt-adv-002/ocr-export-job.test.mjs
cd spike/pt-sp-005
npm ci --ignore-scripts --no-audit
node ocr-export-fixture.mjs
```

Dependency installation is explicitly separate. Runtime selects local
`@tesseract.js-data/{eng,deu}` 1.0.0, variant `4.0.0_best_int`; the
fixture requires exact compressed traineddata SHA-256 and exact existing
lockfile SHA-256, with local Tesseract.js 7.0.0. Caching is disabled.
Provenance is to the existing pinned npm package archive plus the exact
installed file; this does not establish approval to redistribute the
traineddata or a production browser bundle. The local fixture has no file
picker, URL, external OCR service or publish action, and it does not fetch
language assets at runtime. The previous loopback browser asset allowlist
and selected-language-only checks stay in place; this Node run is not an
independent browser network/storage audit.

## Evidence on Node v24.24.0

- All 8 new orchestration tests passed alongside all 8 original formatter
  tests. Canceled worker startup rejects before readiness; a hung renderer
  times out; late raster disposal, stale publication refusal, explicit retry,
  malformed shapes, language and text bounds, exact-white skip, blank-only
  result, preserved selection order and invalid confidence are covered with
  deterministic **mock** adapters, not real native cancellation.
- The exact locked real Node Tesseract engine recognized four distinct typed
  reference blocks (two English and two German) exactly under NFC/whitespace
  normalization, plus two exact-white controls skipped before engine
  allocation. The requested page order 2,3,1 is preserved. Each run used two
  worker allocations and three progress events. Each generated UTF-8 TXT file
  was opened separately and matched its exact expected packaged bytes,
  including German characters; temporary synthetic files were removed.
- English 135 bytes; German 141 bytes. The local runner reports aggregate
  counts and exact synthetic output hashes, not raw predictions or inputs.
  This tiny clean synthetic sample is not a general accuracy result.
- Model archive SHA-256 ENG
  `45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91`;
  DEU
  `306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b`.
  Lock SHA-256
  `36f7908515939a601fbf582e3bb09b29f8188a0c6e1c230137906405bf288178`.

Retain #188/#191 open: actual browser wiring, app-level cancellation during
asset loading and page recognition, lazy self-hosted pack supply-chain
review, user-facing progress and low-confidence wording, degraded/mixed
document accuracy, physical-device memory/save/reopen, broader corpus and
R2 release authorization are still required. This fixture uses images, not
PDF raster admission; earlier isolated PDF.js/image-only evidence remains
separate. Searchable-layer work (#190), other transformations and later
issues are separate and not accomplished.
