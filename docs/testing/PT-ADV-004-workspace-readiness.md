# Local OCR workspace readiness contract (#192)

**Unshipped synthetic research, not a released workspace.** Main contains
separate OCR feasibility helpers, not an actual selectable OCR tool. #556
prepares all-or-nothing local TXT coordination and real Node fixtures; #559
adds a real synthetic searchable PDF layer fixture; #408 prepares explicit
token proofreading and region review. These are separate evidence on
different generated fixtures, not a single verified app flow. No route,
catalog entry, user document selection, model assets, downloads or
production deployment are added here.

The standalone typed readiness contract in
`spike/pt-adv-004/workspace-readiness.ts` expresses the missing integration
boundary without building the actual UI. Its fixture-only plan includes
source type, original source digest, explicit ordered page selection,
ENG/DEU selection and explicit preprocessing choice. Automatic deskew and
mixed language recognition are refused. To model the conservative
intersection of the current review and export experiments, the source
has at most 8 pages; at most 2 selected pages, each dimension ≤1,600,
≤1.25M total selected pixels and ≤4,096 recognized tokens. These are
fixture bounds, **not** device or future product limits.

## Adapter protocol and limitations

- Configuration, replacement, reset, cancellation and failure revoke old
  candidate metadata and job freshness. Result/progress events from an
  earlier job token cannot advance a newer run. The real OCR adapter must
  supply its actual cancellation/cleanup behavior. This prototype neither
  invokes nor disposes a native worker; #556 owns that coordination.
- Completed, ordered page outcomes contain only recognized-token counts and
  observed engine scores/status. Empty and unscored are distinct; a scored
  page is not necessarily correct. No confidence threshold is chosen here.
  Partial results cannot advance review; empty-only output cannot proceed.
- `beginReview` binds the identity from the #408 freeze adapter
  (source digest, OCR run digest, exact review plan digest). `recordReview`
  accepts the coordinated `ocr-reviewed-text-v1` receipt shape; every
  recognized token in this deliberately conservative fixture scope must be
  explicitly reviewed before candidate artifact metadata is accepted. A
  changed review or plan invalidates previous output metadata.
- A candidate text/PDF metadata receipt must match the exact same source,
  run, corrected-pages and reviewed-receipt identities and ordered selection.
  TXT checks require independent UTF-8 readback. Searchable-layer metadata
  additionally requires an independent exact-raster and geometry check,
  ≤3 pt fixture alignment, and exhaustive disjoint coverage/skip/blank
  groups. Existing-text skips remain explicit and may contain
  **unsearchable** raster text. The current searchable-layer fixture is PDF
  only; image-to-searchable-PDF is not inferred.
- These receipts are typed adapter attestations, **not verified
  cryptographic signatures or independently computed digests** by this
  contract. Unit tests use fixed synthetic digest placeholders and mocked
  metadata. The real artifact-generating adapter still must compute and
  verify actual bytes/digests; #559 does not yet write #408's corrected
  review text into the same actual OCR result. The contract stores no
  document text, URLs, paths or model data, and offers no download action.
- A view-oriented snapshot reports only counts, phase, synthetic candidate
  metadata readiness and coverage. It explicitly states OCR can be wrong,
  high scores are not probabilities, skipped raster content may be
  unsearchable and searchable text is not an accessibility-conformance
  claim. Public route, release and download flags remain hard false even
  with all mocked evidence present.

## Reproduce

Node 24 runs the TypeScript-stripped test file without installation. A
local existing application TypeScript installation can additionally check
the standalone strict type contract:

```sh
node --test spike/pt-adv-004/workspace-readiness.test.mjs
app/node_modules/.bin/tsc --target es2023 --module esnext --lib ES2023,DOM \
  --strict --noEmit --skipLibCheck --noUnusedLocals --noUnusedParameters \
  spike/pt-adv-004/workspace-readiness.ts
```

All nine local mock state/receipt tests and strict standalone typecheck
passed with the repository's Node24/TypeScript6 tooling. The tests cover
invalid shape, incomplete/reordered results, cancellation and stale events,
partial/changed review, altered artifact identity and invalid coverage,
blank-only and image cases. No browser/UI or actual combined OCR flow was
run by these tests.

## Cross-component receipt smoke (after #561 is present)

A separate explicit command is intended for the combined research tree:

```sh
node spike/pt-adv-004/check-review-adapter.mjs
```

It intentionally refuses to run without the dedicated #408/#561 helper.
On the isolated local combined fixture, using that exact module from #561
head `18373f653ed1c7ab2578ad0eaac0dc6944415e55`, the actual review
producer accepted two injected synthetic tokens (one explicitly corrected),
produced a genuine source/run/plan-bound review receipt and TXT Blob, and
the typed workspace contract accepted its metadata after the local UTF-8
file was written and independently reopened (15 bytes). No unreviewed
tokens, no download permission, no release authorization. The temporary
TXT was removed. This establishes the receipt interface, not real OCR,
browser file download, or complete searchable-layer integration. This
component's standalone hosted workflow runs only the mock lifecycle tests
until the other component exists on the same reviewed tree.

Keep #192 open until #188/#191/#190/#408 are integrated and validated on
the same admissible real local pipeline, R2 release gate is resolved,
pack/font redistribution and lazy loading are reviewed, cancellation and
memory behavior verified on actual browsers and physical devices, document
admission and native UI progress/review/download/reset verified, and
broader recognition accuracy and coverage disclosures are evidenced.
Do not enable a product route or use this contract alone to approve
shipping.
