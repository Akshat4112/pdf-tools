# #393 — synthetic attachment editing feasibility

The existing Document Information panel already implements a bounded read-only named-attachment list and explicit uncompressed UTF-8 download, and reports a collection indicator separately from pages. This experiment extends only the omitted **add/remove verification**. It is not integrated into the product or the previous browser prototype.

The authored research session admits only three deterministic, tiny PDFs by frozen SHA-256 before parsing. It limits input to 64 KiB, output to 128 KiB, 50 parsed indirect objects, exactly two pages, two initial named flat text entries and 256-byte content. The exact ordinary fixture alone supports separate consent for adding one fixed text file, removing one fixed text file, or extracting one fixed text file. No source-controlled download name, arbitrary inputs, binary content, compressed attachments, attachment preview, auto-open, execution, or general PDF edit API. No file picker, network calls or persistent state. Consent is current-view/action-bound, one-use and invalidated by new source, reset or cancellation. The original source is unchanged. For removal, the selected private file-spec and raw stream objects are deleted as well as the name-tree entry; the other entry remains.

The separate collection fixture is reported as a portfolio and edit/extract are refused; an ordinary two-page fixture with attachments and a two-page pages-only fixture are separately identified. No comprehensive portfolio classification, general object-graph deletion, secure erasure or standards/fidelity claim. The fixed source is known to have no aliases or associated-file references; arbitrary inputs would need substantially broader graph preservation and safety checks.

## Actual independent local evidence

Three focused tests passed on Node 24, including source digest gating, classification, no-consent refusal, stale/reset/cancel refusal, exact extraction and immutable source. PyMuPDF 1.26.6 independently reopened the five synthetic PDF specimens and checked each named attachment's byte count and SHA-256, one active embedded stream per named entry, and two pages' dimensions, extracted text, original raw page-content stream digests and complete 72-dpi raster digests, all equal across source, add, remove, portfolio and pages-only. The removed original payload was absent from the rewritten specimen. The separate text output exactly matches independently extracted original bytes. See `PT-GAP-393-synthetic-edit-receipt.json`.

Reproduce from repository root after locked app installation:

```sh
ATTACH_RESEARCH_OUTPUT=synthetic-attachment-output node --test app/spikes/attachment-edit-393/edit.test.mjs
python3 app/spikes/attachment-edit-393/verify.py synthetic-attachment-output
```

Dedicated hosted Node/PyMuPDF verification remains pending until CI confirms. This is actual local Node engine and independent desktop library evidence, not a browser download run, not native device acceptance, and no production add/remove or arbitrary exposure. Keep #393 open for broader graph-safe edits, associated-file/portfolio support and browser/device integration.
