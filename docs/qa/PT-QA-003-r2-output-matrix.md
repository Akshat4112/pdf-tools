# PT-QA-003: R2 PDF output verification

Use synthetic files only. This matrix covers the supported slice, not every PDF or the full R2 roadmap. Judge the exported bytes, not just the screen preview. The exact candidate SHA and browser job results belong in the pull request.

| Workflow | Independent output checks | Warning or unsupported case |
| --- | --- | --- |
| Edit PDF | qpdf opens the download. PyMuPDF checks original text, cropped/rotated geometry, added text, embedded images and flattened marks. PDF.js renders the reviewed output. | Marks are visible page content, not editable annotations or redaction. Source documents with existing annotations or form controls are refused rather than silently rewritten. |
| Fill PDF Forms and flattening | Reopen the interactive or flattened copy and check filled values, page count, source integrity, rendered appearance and the actual absence of supported interactive objects. Cover annotation-only and mixed form/annotation inputs, plus save twice from the same source name. | Unsupported annotation types or appearances must block flattened export, not silently vanish. No new fields, XFA, scripts or signing. |
| Sign PDF visually | PDF.js renders the actual reviewed copy. qpdf and PyMuPDF verify the clicked download, original text, metadata, rotation and crop, and one visible image placement on each targeted page; synthetic original has no imagery. | Marks are not cryptographic. A structural signature indicator fixture is refused; this does not verify a certificate or prove detection of every real-world signature format. |
| Crop PDF | qpdf and PyMuPDF verify selected bounds, rotation, page count and text in the independent UI suite. | Cropping is not redaction and can leave hidden text or images. |
| Document information | Inspect selected standard Info keys and the catalog XMP packet on the source and result. Verify selected data is absent, unselected metadata and visible page content remain, and the original stays intact. Use independent readers instead of trusting the inspector's display. | Catalog XMP removal is whole-packet, not a way to selectively edit XML or certify a document was sanitized. Unverified metadata structures, encrypted and detected-signed documents are refused for editing. |
| Reader navigation | Reopen saved bookmarks and links independently and verify exact target pages, same-level ordering, removal and retained children. Check local named destinations; never visit an external link to verify its stored target. | Unsafe actions and unverified destinations should not be rewritten. State which editing and preservation cases are supported. |

Use `pdfEditor.spec.ts`, `pdfSign.spec.ts`, `fillForms.spec.ts`, `cropPdf.spec.ts`, `documentMetadata.spec.ts`, `readerNavigation.spec.ts`, and `independentOutputs.spec.ts`. Preserve the native browser download suites in CI. The supplemental download-click observer reads the bytes from the same Blob passed to the actual anchor click; that is not a native filesystem save or real-device test.

For #187, record the candidate SHA, supported subsets of #183, #184 and #186, and the exact command and outcome of each applicable check. Record a skipped or blocked case as such. Never mark a dependency passed based on a neighboring tool, or call a candidate a production release.

## 2027-01-02 evidence index (not release acceptance)

Reviewed main `9abd3f03393a15213236495854e7a239563bcc7b`. The two exact
Chromium project receipts identify the full 900-test partition and report
[440 passed, 10 skipped (desktop)](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809232/job/164301786284)
and [441 passed, 9 skipped (Pixel 7 emulation)](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809232/job/164301786242).
The [exact compatibility job](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809419/job/164301786361)
passed 36 Firefox/Linux WebKit R2 output cases and 62 general cases (3 general
skips). These are aggregate receipts, not physical-device results; the dot
reporter does not enumerate every individual outcome.
The R2 compatibility config matches Crop, Resize, Image Watermark and the
split navigation graph, not the editor, metadata, form or visual-signature
tests. The [exact deployed canary](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809261/job/164302480245)
is not an editor sign-off.

| Workflow | Evidence in exact-main test sources and scoped historical artifacts | Warning/remaining limitation |
| --- | --- | --- |
| Edit PDF, flattened marks, overlay font and image | `pdfEditor.spec.ts`: actual native download plus click-Blob modes, rotation/crop, added text/image/marks, qpdf and MuPDF. [Deployed font/image replay](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7608852243) used Poppler, MuPDF, FontTools and qpdf on an exact older artifact in desktop Chromium. | Existing annotations refused. Retained text and subset checks do not certify every font/Unicode script or redaction. |
| Native shape annotations | `nativeEditorShapes.spec.ts`: actual native and flattened shape downloads distinguished by MuPDF; not the visual-signature mode. | Only scoped rectangle/ellipse objects; no generalized annotation preservation. |
| Fill, flatten and editable forms | `fillForms.spec.ts`: rotated controls, same-name saves, XFA/unsupported refusal, annotation-only and mixed flattening, independent filled output, XFDF. `formAuthoring.spec.ts`: independent reader fill/reopen and cropped rotations. [Historical form-to-sign output](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7617578392) includes six actual downloads, qpdf, Poppler and MuPDF, desktop and Pixel 7 emulation. | Flattening removes supported interactivity by explicit choice; not signing or a write lock. Existing unsupported markup may refuse output. |
| Visual signatures | `pdfSign.spec.ts`: typed/uploaded marks verified through actual click-Blob, qpdf/MuPDF; structural flag refusal. [Historical drawn actual downloads](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7629032691) in desktop/Pixel 7 emulation used qpdf, Poppler and MuPDF. | No certificate, identity verification or native-device result. The current bounded test extension checks real download events for drawn marks separately from click interception. |
| Crop | `cropPdf.spec.ts`: rotated/offset visible area, actual download and MuPDF, signed/over-limit refusal. [Older crop widget recovery](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7632223256) confirms cropped-out field data remains editable, Poppler/MuPDF/qpdf. | Cropping is not redaction. [Historical WebKit timeout](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7646450446) and later held PR failures must not be erased by the green main receipt. |
| Resize, margins, blank page | `resizePages.spec.ts`: actual files, independent geometry/content readback, keep-size/fit, annotated-page and signature refusal. [Older two-browser emulated form recovery](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7702528987) retained the untouched editable field. | Preserve interactive content on unmodified pages; refuse unsafe selected annotated-page change. |
| Image watermark and page numbers | `imageStamp.spec.ts`: actual image stamp output and independent geometry/text/position; `overlays.spec.ts`: actual page-number/text-watermark output and browser-side PDF inspection; [covered-text warning proof](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7658400775) and [rotated field page-number proof](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7642442265) used qpdf, Poppler and MuPDF. | Covered text may still extract. WebKit canvas colors remain intermittently missing; downloaded bytes and preview are different outcomes. |
| Metadata | `documentMetadata.spec.ts`: selective Info/whole-catalog XMP removal, strict refusal and qpdf/MuPDF. [Older marker replay](https://github.com/Akshat4112/pdf-tools/issues/187#issuecomment-7627335363) verified retained text/page XMP/attachment/field in independent readers. | Not full sanitization, redaction or signature validation; unverified structures/locked documents stay inspection-only. |
| Reader navigation | `readerNavigation.spec.ts`: actual copy with exact bookmark destinations and order, placed/removed links verified by MuPDF/qpdf without visiting an external link. | Unsupported/unverified navigation remains refusal or inspection; no generic trust or preservation claim. |

### Bounded drawn-mark candidate test

The candidate changes the existing drawn-mark gesture test to also exercise the
actual filesystem download, without replacing the typed/uploaded click-Blob
test. On the exact-main application source and changed test, an isolated
`npm run build` and `npx tsc -p tsconfig.e2e.json --noEmit` passed. The focused
command `npx playwright test pdfSign.spec.ts --grep 'can draw' --reporter=list --workers=1`
passed 2/2 (desktop Chromium and Pixel 7 emulation, 23.8 s). The pinned
Playwright 1.58.2 browser CDN returned HTTP 403 here; the fallback explicitly
used an external, npm-packaged Chromium 158.0.8127.0 executable, not the
canonical bundled browser. No project dependency was changed.

Each run verified the non-certificate warning, cancel/undo/draw/review, actual
download event and suggested filename, independent MuPDF 1.26.6 non-repaired
readback, identical source text/crop/rotation, no form or annotation objects,
unchanged control-page pixels, and a single visible image whose changed pixels
were confined to its rotated bounds (2 px tolerance). Reset hid the download.
Local qpdf was unavailable; this is independent MuPDF readback, not a local
qpdf pass. Canonical hosted CI is still required.

Do not close #187 solely on these receipts. Exact current native macOS Safari,
iOS Safari, Android, assistive interaction, broader warning/loss cases and
unresolved Linux WebKit issues still require evidence. Native Safari Compress
(#450) is a different workflow from the Crop download failure.
