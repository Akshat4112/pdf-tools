# PDF editor visual marks (PT-EDIT-003)

The editor can add rectangles, ellipses, arrows, rectangle highlights and freehand paths. These are **flattened visual marks** in the PDF page content, not interactive PDF annotations. A highlight or cover never removes the underlying text or images and is not redaction. Source files are not changed; the editor's output pipeline is responsible for emitting a new copy, source gating, and result verification.

## Shared preview and export paint

`app/src/editor/marks.ts` takes the page-space `EditorMark` from the editor model. `compileEditorMark` returns the canonical path, fill, stroke, round caps/joins, opacity, and physical-point stroke width. `markPathData` serializes the same commands as SVG. The preview applies the current editor geometry's page-to-viewport transformation and clip; use both `fillOpacity` and `strokeOpacity` separately. No PDF text is used as markup, and there is no remote asset or runtime service.

`paintEditorMark(page, geometry, mark)` appends the equivalent operators in a scoped graphics state in the original PDF units. The supplied `geometry` is the effective reader crop/view, including nonzero origins and UserUnit. Intrinsic page rotation is retained and applied by the PDF viewer; toolbar zoom has no effect on document coordinates. The page space is clipped to the effective view; strokes and arrow wings can extend slightly beyond the object bounds but not outside the original visible page. Call the writer sequentially in the editor's back-to-front order, including when marks overlap text or images.

Rectangles and ellipses can be outlined or outlined and filled; arrows have an open head scaled to length and stroke width. Highlights fill their rectangle at the chosen opacity with no border; stroke width is not used for a highlight. Freehand points are normalized inside the object rectangle, repeated adjacent points are coalesced, and degenerate and over-bound paths are rejected. Stroke widths are 0.1–72 physical points; colors are six-digit RGB; opacity is above zero and at most one. A stroke remains the same width when its containing object is resized, independent of browser zoom and PDF UserUnit.

## Checks

Unit tests exercise shared path syntax, arrowhead geometry and invalid or degenerate inputs. A synthetic PDF with an offset CropBox, UserUnit 2 and pages rotated 0/90/180/270 is exported with all five marks and independently re-opened in PDF.js for original geometry, selectable text and absence of native annotations. The opt-in fixture outputs allow a separate PyMuPDF and pypdf check of visible mark positions, transparency over source artwork, unchanged out-of-mark pixels and original page properties. A Chromium SVG preview generated from the same plan is independently compared with those PDF-rendered sample pixels. The standalone marks model and writer do not add a public route; the toolbar integrates them separately.
