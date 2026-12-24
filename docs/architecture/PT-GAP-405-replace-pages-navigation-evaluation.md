# #405 — fixed synthetic page replacement preserving slot navigation

**Evaluation only.** No production workspace, route, arbitrary document inputs, generic page-admission API, upload or deployment. The issue stays open until a proper bounded user-facing workflow and acceptance are independently reviewed. This is not a sanitization, redaction, document-compliance or general navigation-preservation guarantee. Old replaced-page streams/resources may remain recoverable in the saved document's object table; never use this to remove sensitive content.

## Why a separate approach is necessary

Ordinary Organize makes a fresh page tree and the existing shared page-copy guard rightly refuses internal destinations because cross-document copying does not reliably remap them. Do not loosen that guard. This probe preserves the target's existing four physical slots, page references and page-tree membership. It copies only the two project-generated static donor pages through the existing guarded copy mechanism, transfers copied contents/resources and explicit effective MediaBox/CropBox/Rotate to the original target page leaves, and discards the temporary unattached copied page references. The original source documents stay unchanged. No general target graph copying or remapping is performed.

The fixed preview-equivalent mapping is target slot 2 ← donor page 2 and target slot 4 ← donor page 1. Both donors have different dimensions and quarter rotations; one cropped donor and one with inherited rotation/default crop. The target has its own inherited crop box, which must not leak into replacement geometry. Target order and count stay unchanged. The fixed generated labels are `i`, `ii`, `Appendix-7`, `Appendix-8`; a three-entry nested outline and two internal links from unchanged pages point to the existing physical slots using direct local `/Fit` destinations. The test requires explicit confirmation, compares pre/post bounded navigation and labels, verifies target page leaf and parent refs unchanged, and rejects a different mapping, a coordinate-specific destination, a link on a replaced target slot, a donor containing a link, and unconfirmed operation. These are known generated simple-fixture cases, not supported arbitrary-document claims.

## Independent evidence

The project-owned two source buffers and saved output are passed via stdin in memory to a separate Python PyMuPDF reader. It checks all four page labels and their preserved number-tree data, nested outline hierarchy and exact underlying direct `/Fit` destination references; links' page targets, unchanged rectangles and exact direct references; page references, order, rotation, MediaBox/CropBox/dimensions, selectable text and existing page instructions. Rendered pixels are compared exactly for each of the four output pages against the expected independently reopened original target/donor page, with annotation appearances suppressed (link semantics checked separately). PyMuPDF 1.26.6 presents direct `/Fit` link entries as a named-view representation; the check resolves the actual destination reference to a unique physical page and requires the reader's view and page to agree, rather than treating the reported representation as a name-tree reference. This is not native viewer interaction or arbitrary-document fidelity evidence.

Run from the existing dependency installation with Python and the project's independent PyMuPDF reader available:

```sh
cd app
npx tsc -p tsconfig.page-replacement.json --noEmit
PDF_TOOLS_REPLACEMENT_RESEARCH=1 npx vitest run --config vitest.page-replacement.config.ts
```

The research config requires explicit opt-in and is separate from ordinary app tests, TypeScript production configuration and site entry. Local evidence uses PyMuPDF 1.26.6; hosted/pinned reader verification remains separate. No PDF files, personal documents, or proof buffers are persisted/uploaded.

## Prerequisites before a real feature

A narrowly supported target admission graph must be explicitly specified and tested: label number tree, direct `/Fit` outline/link references, static page resources, no link/annotation on replaced slots, no coordinate-specific destinations into changed geometry, named destinations, action chains, signatures/encryption, forms, optional content, tagged structure or unsupported references. Existing navigation inspection is useful readback but does not itself enforce every one of these restrictions. Validate the donor separately through unchanged source and page-copy guards, with no imported donor navigation. Preserve page identities and effective inherited properties, and independently compare every label, outline and link destination plus unchanged/replacement page geometry, text and pixels after reopening the exact saved output. Use explicit mapping preview with donor order, target labels, navigation effects and geometry, cancellation/reset, local processing, and refuse rather than silently remap. A native-reader/accessibility and lifecycle/release gate remains outstanding. Do not extend public Organize until this has been separately implemented and verified.
