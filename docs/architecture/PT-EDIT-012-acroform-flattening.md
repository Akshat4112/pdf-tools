# PT-EDIT-012: Flatten standard form appearances

This is a browser-local engine slice, not a released tool or export option. The separate form screen and UI integration are tracked in #176. General annotation flattening and the broader #184 acceptance remain separate.

## Behavior

- `flattenAcroForm({ bytes, displayName }, edits?)` exports a verified, separately named PDF. Optional edits use the same validated AcroForm writer as interactive exports. Without edits, the engine flattens the existing displayed appearances; it does not regenerate them from hidden field values.
- The engine accepts supported plain single-line text, standard checkboxes and radio groups, and single-select dropdowns with complete normal appearance streams. It reuses existing signing, XFA, encryption, field and widget safeguards. It refuses documents with other annotations, tagged form structure, optional content, inconsistent/unavailable appearances, externally referenced form objects or unsupported widget flags. Nothing is silently removed from these unsupported documents.
- For each eligible widget, the existing appearance Form XObject is painted in page annotation order. Its transformed bounding box is fitted to the widget rectangle, including nonzero origins and non-identity normal appearance matrices. Page boxes, intrinsic rotation and original input bytes are unchanged. The output has no AcroForm or on-page widget annotations.
- The existing 50 MiB and 300-page limits apply; this first slice checks up to 20 affected pages. No PDF text matching, privacy sanitization, redaction, tamper-resistance or uneditability is promised. A PDF editor can still modify page content, and alternative appearance assets may remain in the file.

## Verification

The browser independently reopens both documents with PDF.js, confirms geometry and no surviving fields/annotations, and compares exact rendered pixels on all affected pages at a bounded scale. It fails instead of returning a download when presentation differs. Node unit tests assert the serialized structure and re-read text and geometry; the browser path adds mandatory pixel verification.

Separate synthetic fixture readbacks used a ReportLab-created form with all four supported control types plus a two-page form with a repeated logical field, page rotation, nonzero crop origin and a non-identity appearance matrix. Desktop and Pixel 7-emulated Chromium runs completed with no external requests. pypdf found no form fields in either flattened copy, and PyMuPDF produced identical pixels at 1× and 2× and the same page boxes/rotation. These are sample-based proofs, not a claim that untested readers or forms work.
