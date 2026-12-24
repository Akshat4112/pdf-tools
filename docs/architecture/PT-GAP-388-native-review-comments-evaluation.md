# Native review comments: synthetic stored-semantics evaluation (#388)

**Research only.** No production entry, user-facing tool, arbitrary PDF input, comment exchange, or document upload. This does not claim support for general review annotations or a release-ready workflow. Keep #388 open.

## Exact tested subset

A two-page PDF generated entirely by the test contains ordinary page text. The existing guarded `loadWritable` loader is called before each write (initial annotation creation and explicit removal after reopening the saved copy). No document-provided script or action is used. The scenario creates:

- One native Text annotation (sticky note), with stable synthetic identifier, author and Unicode contents.
- One native Text reply pointing to that annotation.
- One separate native Text annotation containing a stored Review/Accepted state and a reference to the same parent. The independent reader checks the stored enum values and reply association, **not** an application-specific review status UI or status-history interpretation.
- One separate native Text annotation on the other page.

It then reopens the serialized review copy, removes the three known related annotation references and their corresponding objects from the synthetic document, and saves a second copy. No marks are flattened or drawn into page content. This demonstration is removal of this explicit generated thread only, not a generic deletion utility or a sanitization/hidden-data guarantee. The original source bytes are retained unchanged.

An independently implemented Python/PyMuPDF 1.28.0 reader reopens the in-memory originals and two output buffers. It checks annotation type, identity, author, Unicode comments, reply edges, stored state, lack of document actions on those annotations, other-page note retention, page geometry and text, exact rendered page pixels with annotations suppressed, and visible note presence/removal in its own renderer. No other viewer is certified. The Python process receives only the fixed generated fixture buffers via stdin; no PDF files, document paths, content reports or uploads are created.

## Run locally

Use the existing application installation. In a separate test-only environment, provide Python 3 and the same independent reader pin already used elsewhere in project QA (`pymupdf==1.28.0`). No new application dependency is introduced.

```sh
cd app
npx tsc -p tsconfig.review-comments.json --noEmit
PDF_TOOLS_REVIEW_RESEARCH=1 npx vitest run --config vitest.review-comments.config.ts
```

The default unit configuration, production TypeScript application and route builds do not include this research harness. The dedicated test configuration refuses to run without explicit enablement.

## Defer beyond this evidence

Before a real feature we need conservative import validation and graph semantics for existing annotations (including replies, status histories, popups and references), a preview/confirmation UX, action and signature refusal, supported encodings, interchange format decision and independent import/export roundtrip, clear summaries and selection/removal semantics, bounded local processing, cancellation/reset and native-reader compatibility checks. Review summaries may include sensitive document-derived text and must not be uploaded or logged automatically. Distinguish removal from flattening and from redaction/sanitization. This is separate from editable vs flattened visible mark work in #174.
