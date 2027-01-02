# Native review comments: synthetic stored-semantics evaluation (#388)

**Research only.** No production entry, user-facing tool, arbitrary PDF input, production comment exchange, or document upload. This does not claim support for general review annotations or a release-ready workflow. Keep #388 open.

## Exact tested subset

Two independent synthetic scenarios (Accepted and Rejected) use a two-page PDF generated entirely by the test containing ordinary page text. The existing guarded `loadWritable` loader is called before each write (initial annotation creation and explicit removal after reopening the saved copy). No document-provided script or action is used. The scenario creates:

- One native Text annotation (sticky note), with stable synthetic identifier, author and Unicode contents.
- One native Text reply pointing to that annotation.
- One separate native Text annotation containing a stored Review/Accepted or Review/Rejected state and a reference to the same parent. The independent reader checks the stored enum values and reply association, **not** an application-specific review status UI or status-history interpretation.
- One separate native Text annotation on the other page.

Each scenario then reopens the serialized review copy, removes the three known related annotation references and their corresponding objects from the synthetic document, and saves a second copy. No marks are flattened or drawn into page content. This demonstration is removal of this explicit generated thread only, not a generic deletion utility or a sanitization/hidden-data guarantee. The original source bytes are retained unchanged.

An independently implemented Python/PyMuPDF 1.28.0 reader reopens the in-memory original and two output buffers for each state. It checks annotation type, identity, author, Unicode comments, reply edges, stored state, lack of document actions on those annotations, other-page note retention, page geometry and text, exact rendered page pixels with annotations suppressed, and visible note presence/removal in its own renderer. No other viewer is certified. The Python process receives only the fixed generated fixture buffers via stdin; no PDF files, document paths, content reports or uploads are created.

## Run locally

Use the existing application installation. In a separate test-only environment, provide Python 3 and the same independent reader pin already used elsewhere in project QA (`pymupdf==1.28.0`). No new application dependency is introduced.

```sh
cd app
npx tsc -p tsconfig.review-comments.json --noEmit
PDF_TOOLS_REVIEW_RESEARCH=1 npx vitest run --config vitest.review-comments.config.ts
```

## Bounded local interchange and summary probe

The fixed generated plan now passes through an explicit in-memory local JSON export/import before native creation. Version 1 accepts only 0–24 entries, 1–8 selected pages of matching integer geometry (20–1,440 pt), 32 KiB UTF-8 encoded input, stable short IDs, bounded plain-text Unicode author and note strings, and integer coordinates with the known 20 pt note rectangle fully inside the page. A root note may have direct same-page replies and at most one stored Accepted/Rejected state; parents must precede children. The parser refuses unknown record fields, duplicate raw object property names (including escaped equivalents; lexical scanning is capped at eight nesting levels), duplicate IDs, dangling/cross-page or non-root reply references, invalid positions, unsupported states, excess input, C0/C1 controls (except LF in note contents), Unicode line/paragraph separators, format and default-ignorable code points, lone surrogates, and mismatched declared page dimensions. It accepts a deliberately small schema, not XFDF/FDF or native annotation dictionaries.

The explicit canonical text export includes only the review entries and page sizes/count (no PDF bytes, filenames/paths, source hashes or automatic persistence). Authors and review text are still sensitive user-entered material; no network, clipboard or filesystem action is provided in this probe. The count-only per-page summary emits only root/reply/accepted/rejected counts and the page index; it does not report author names, note contents or identifiers. Page count and size matching is geometry validation, **not** document identification. This research is applied only to the same fixed project-generated ordinary source and does not provide production import or a general graph-preserving annotation writer.

The pinned independent reader writes annotations from the re-imported plan and checks both the Accepted and Rejected scenarios separately: save/reopen, exact reply relationships, and unchanged/deletion readback; the additional parser tests cover roundtrip, count-only summaries, and refusal cases, including raw JSON duplicate-property detection, escaped key aliases, and conservative invisible/separator rejection. Only LF is permitted as an author/content line break in note contents; author names are single-line. Both native Accepted and Rejected stored state values now pass independent pinned-reader roundtrip; application-specific review status rendering remains unverified. No new runtime or external dependency is added.

The default unit configuration, production TypeScript application and route builds do not include this research harness. The dedicated test configuration refuses to run without explicit enablement.


## Exact-source local version 2 envelope

Separately from geometry checks, the explicit v2 research envelope adds
`{version:2, sourceSha256:<lowercase SHA-256>, review:<validated v1 plan>}`.
The known selected **original source bytes**, not a filename or caller-provided
hash, are hashed locally via Web Crypto; the accepted input size is 1 byte to
8 MiB for this bound research utility. The entire envelope remains within
32 KiB UTF-8. Both import and export require explicit confirmation; unbound v1
JSON is **not** accepted by the exact-source import. There is no persistence,
network action, download, clipboard, or production UI in this probe.

The dedicated test creates synthetic source A, copies its exact bytes (A'),
and generates different source B with the same page count and dimensions.
A' accepts the exchange; B rejects it despite identical geometry. A single
changed byte also rejects. The original source is unchanged. The two
independent native stored-semantics probes then create and remove known review
threads using only the source-bound re-imported plan. Native note, reply and
Review state, unrelated-note retention, unchanged page pixels with annotations
suppressed and nonflattening removal are independently checked for both states.

A digest tests exact bytes only. An incrementally edited/re-saved, normalized or
otherwise differently encoded copy is **not** considered equivalent, even if it
looks identical. The digest is not a signature, authenticity proof,
authorization, semantic equality test, redaction or hidden-data claim. Digests
may themselves enable linking the interchange to a known file: authors, contents
and digest should be treated as potentially sensitive and included only in an
explicit user-controlled export. A caller must first admit the selected source
through the guarded loader and derive page geometry from those same selected
bytes. Current harness creates only fixed synthetic documents. No arbitrary
existing annotations or third-party comment import is supported.

This is a constrained local JSON research format, **not** Acrobat, Nitro or
PDF-XChange interoperability or XFDF/FDF support. PyMuPDF readback validates
stored PDF objects and pixel behavior in that one renderer; it does not
demonstrate another application's thread UI, imported status history, exchange
acceptance, or compatibility. A production gate still needs conservative
document admission, graph-preserving native import/export, preview and explicit
user selection, signature/action and size checks, browser/device acceptance,
and independent reader/application roundtrips for a chosen public exchange
format. Keep #388 open.

## Defer beyond this evidence

Before a real feature we need production document identity/geometry confirmation and review-safe source admission, conservative import validation and graph semantics for existing annotations (including replies, status histories, popups and references), a preview/confirmation UX, action and signature refusal, supported encodings, a public interchange format decision and independent cross-reader import/export roundtrip, clear summaries and selection/removal semantics, bounded local processing, cancellation/reset and native-reader compatibility checks. Review summaries may include sensitive document-derived text and must not be uploaded or logged automatically. Distinguish removal from flattening and from redaction/sanitization. This is separate from editable vs flattened visible mark work in #174.

### Isolated local draft-session candidate (not shipped)

The local research page now admits a deliberately narrow unannotated original through the existing guarded writer, then exposes explicit note creation, a draft list, thread removal and `reviewed-copy.pdf` download. Each copy is generated from a retained in-memory copy of the original. Removing a root removes its draft replies/status and regenerates the next copy from that original, not from already downloaded files. No bytes are overwritten, annotations are not flattened into page content, and this is not redaction or secure deletion. The core session can create the existing bounded reply/status records; the candidate UI deliberately exposes root notes only. Reopening checks the generated native annotation graph, page count, size and rotation before allowing output; this is not independent verification of arbitrary source content or rendered geometry. The independent content and pixel comparisons below apply only to the fixed invented fixtures. The UI cannot import an arbitrary previously annotated PDF. The source must have unrotated, origin-zero, same MediaBox/CropBox integer geometry, 1–8 pages, no unsupported interactive structures or existing annotations, and be no larger than 8 MiB. Keep using invented PDFs only. The restrictive admission resolves indirect Type/Subtype names and refuses ambiguous type values, orphan dictionaries with known annotation subtypes or rectangular subtype dictionaries, including cases with omitted annotation Type. This limited graph rejection is not a PDF sanitizer or a general rewrite warranty.

From `app/`, with the locked JavaScript dependencies and the existing pinned PyMuPDF 1.28.0 reader available:

```sh
PDF_TOOLS_REVIEW_RESEARCH=1 npm exec -- vitest run --config vitest.review-comments.config.ts --maxWorkers=1
npm exec -- tsc --noEmit -p tsconfig.review-comments.json
PDF_TOOLS_REVIEW_RESEARCH=1 npm exec -- vite build --config vite.review-comments.config.ts
python3 -m http.server 4179 --bind 127.0.0.1 --directory dist-review-comments
# In a separate shell, with an installed Playwright Chromium:
PDF_TOOLS_REVIEW_RESEARCH=1 node research/review-comments/candidate-smoke.mjs
```

Open only `http://127.0.0.1:4179/research/review-comments/index.html`; this build is not included in the production registry or distribution. The browser smoke script selects generated PDFs, adds two notes, downloads both, confirms removal of one, downloads again, checks no off-origin page requests and independently checks document contents and annotation-disabled pixels. Remaining gates include native browser/device acceptance, independent general annotation/third-party interoperability, page rendering/placement preview and accessibility, re-opening arbitrary imported annotation graphs, UI reply/status interaction, and a public interchange format decision. The fixed synthetic source-bound JSON format remains research-only and is not exposed by this page. #388 remains open; no public capability or sanitization claim.

Local candidate receipt (2027-01-02, base `9abd3f03393a15213236495854e7a239563bcc7b`): 8/8 focused research tests, TypeScript review check, isolated Vite build, and the synthetic browser download/remove smoke passed. The pinned Playwright browser download was blocked in this environment, so the browser smoke used a temporary npm-packaged Chromium 158.0.8127.0 (not a project dependency or canonical browser matrix) with the pinned independent PyMuPDF 1.28.0 reader. This does not satisfy native Safari or broader compatibility acceptance.

Admission follow-up (2027-01-02): one additional focused regression checks five synthetic orphan/ambiguous dictionary forms (indirect annotation Type, omitted Type, indirect annotation Subtype, non-name Type and invented rectangular subtype); the previously missed indirect Type admitted case is now refused. No general source-content proof is inferred from this stricter candidate gate.
