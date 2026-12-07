# PT-QA-003: R2 PDF output verification

Use synthetic files only. This matrix covers the supported slice, not every PDF or the full R2 roadmap. Judge the exported bytes, not just the screen preview. The exact candidate SHA and browser job results belong in the pull request.

| Workflow | Independent output checks | Warning or unsupported case |
| --- | --- | --- |
| Edit PDF | qpdf opens the download. PyMuPDF checks original text, cropped/rotated geometry, added text, embedded images and flattened marks. PDF.js renders the reviewed output. | Marks are visible page content, not editable annotations or redaction. Source documents with existing annotations or form controls are refused rather than silently rewritten. |
| Fill PDF Forms | Reopen the interactive or flattened copy, read supported filled values, confirm page count, and verify that the original file is unmodified. Download-click tests verify two different outputs from the same source name. | Flattening removes supported interactive fields from the new copy. No new fields, XFA, scripts or signing. |
| Sign PDF visually | PDF.js renders the actual reviewed copy. qpdf and PyMuPDF verify the clicked download, original text, metadata, rotation and crop, and one visible image placement on each targeted page; synthetic original has no imagery. | Marks are not cryptographic. A structural signature indicator fixture is refused; this does not verify a certificate or prove detection of every real-world signature format. |
| Crop PDF | qpdf and PyMuPDF verify selected bounds, rotation, page count and text in the independent UI suite. | Cropping is not redaction and can leave hidden text or images. |
| Document information | Existing metadata tests inspect Title/Author on source and exported copies, then exercise refusal on unsupported inputs. | No full metadata cleanup; XMP-bearing, encrypted and detected-signed documents are inspection only. |
| Reader navigation | Existing tests reopen supported saved bookmarks and links; no exterior navigation is needed for evidence. | Navigation edits are limited to the supported subset; unrelated document features are not guaranteed. |

Use `pdfEditor.spec.ts`, `pdfSign.spec.ts`, `fillForms.spec.ts`, `cropPdf.spec.ts`, `documentMetadata.spec.ts`, `readerNavigation.spec.ts`, and `independentOutputs.spec.ts`. Preserve the native browser download suites in CI. The supplemental download-click observer reads the bytes from the same Blob passed to the actual anchor click; that is not a native filesystem save or real-device test.

Full issue acceptance remains open until all dependencies are available and verified: image watermark (#180), broad metadata handling (#183), flattening beyond supported AcroForms (#184), and broader bookmark/link coverage (#186). Never mark those features passed based on neighboring tools.
