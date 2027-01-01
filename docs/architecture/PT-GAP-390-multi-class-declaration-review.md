# #390 — Multi-class hidden-data declaration review (research only)

The earlier [hidden-data review prototype](../../app/prototypes/hidden-data-review/README.md) is limited to fixed current Info values and attachment declarations. The [desktop feasibility spike](../../spike/pt-hidden-data-eval/README.md) independently evaluated richer synthetic hidden content and a narrowly scoped rebuild, and #410 has a production declaration inventory that expressly is not a hidden-data audit. This addition tests the **review boundary** for more classes, using browser-compatible PDF-lib logic exercised in Node and independently reopened synthetic fixtures. It does not duplicate #183 selected Info/XMP editing, #393 attachment editing, or #200 redaction-dependent scrubbing.

Three tiny authored PDF specimens (ordinary, richer declarations, and incrementally revised richer declarations) are deterministically generated with pinned pypdf. Only the exact three frozen SHA-256 digests are admitted before PDF-lib parses a local copy. The input is capped at 8 KiB, one page, 50 indirect objects and at most eight entries per supported collection. No file picker, viewer, production route, network, download of documents, decompression/extraction of embedded contents, action execution, arbitrary source values in reports, or PDF modification.

| Finding | What is observed and reviewable | Still not assessed |
| --- | --- | --- |
| Info, catalog XMP, page metadata | Declaration counts and known metadata-stream type/subtype | Values, XML contents and all other object metadata |
| Annotation | One Text comment dictionary declaring Contents | Contents, appearance, actions and other forms/comments |
| Layer | Registered optional-content group | Actual visibility, hidden/cropped text, painting and nested groups |
| Embedded file | One named file and the matching associated-file declaration | Payload, filenames, aliases outside this fixture |
| Script name tree | Empty named declaration in the richer fixture; **no script entry, action or payload is created** | Arbitrary script/action trees, content, behavior or source |
| Prior revision | Exact synthetic classic-xref fixture contains multiple end markers and matching Prev pointer | General revision chain, previous contents and unreachable objects |

An explicit selected/kept plan is review-only: it lists observed declaration classes, refuses duplicate/unknown/unassessed or absent classes and stale reports, and never authorizes or applies removal. The original source SHA remains unchanged. The ordinary fixture's missing declarations are not general evidence of absence. Reports preserve an explicit unassessed list even for the known source.

## Observed local results

2/2 focused unit tests passed under Node 24. PyMuPDF 1.26.6 independently confirmed the structural declarations in all three specimens, and independently reopened the earlier exact prefix in the incremental case to verify that the earlier title differs from current title, without revealing either value in the output report. No attachment contents were extracted and no script exists or executes in these fixtures. The report excludes synthetic content sentinels. Local evidence receipt: `PT-GAP-390-multi-class-declaration-receipt.json`.

Reproduce from repository root after locked app dependencies:

```sh
python3 -m pip install pypdf==6.21.4 PyMuPDF==1.26.6
python3 app/spikes/hidden-inventory-390/fixture.py synthetic-hidden-inventory
HIDDEN_RESEARCH_FIXTURES=synthetic-hidden-inventory node --test app/spikes/hidden-inventory-390/inventory.test.mjs
python3 app/spikes/hidden-inventory-390/verify.py synthetic-hidden-inventory
```

Dedicated hosted Node/readback workflow pending until verified. No actual browser/UI run, physical-device, memory isolation, generalized parser or hidden-data certification claim. #390 stays open for user-facing review, arbitrary-document declaration handling, independently verified explicitly scoped removal and refusal of unsupported structures. Universal sanitization, forensic guarantees, legal compliance and secure deletion are not asserted.
