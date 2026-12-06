# PT-EDIT-001: PDF editor object model

This is a local editor foundation, not a public tool or a PDF serializer. The objects describe **added content**. They never represent the original page text or modify it. Text/image writing, visible marks, and the workspace are separate tasks.

## Coordinate contract

A page's `PageGeometry` takes the effective visible PDF.js `page.view` (the resolved visible CropBox/MediaBox rectangle in default PDF units), `page.rotate`, and `page.userUnit`. Do not pass an unresolved raw CropBox or its width and height in place of its edges.

- Model coordinates are **top-left physical PDF points, before intrinsic page rotation**. Consequently an existing mark rotates with the page; changing display zoom does not edit the mark. Convert pointer positions through `viewportPointToPage` before storing them. For viewport-aligned drags, use `viewportRectToPage` on the axis-aligned CSS rectangle.
- Use `pagePointToViewport` / `pageRectToViewport` for the preview and `pagePointToPdf` / `pageRectToPdf` for writing. The PDF result is in default user units with bottom-left origin. A font or line width measured in physical points is divided by `userUnit` at writing. `viewportSize` accounts for 90° and 270° width/height swaps. Scale is CSS pixels per physical point; apply canvas backing-store density separately.
- A viewport accepts a positive CSS scale and optional CSS offset. The four corners of a box are mapped and normalized. Affine maps can position off-page points for interaction math, but stored object bounds must be inside the visible page. Writers must clip strokes to their intended page bounds where applicable.
- For `page.view = [30, 50, 210, 290]`, `UserUnit = 2` and rotation 90°, the canonical physical page is 360×480 points. A physical box `{x:80, y:380, width:160, height:40}` becomes PDF box `{x:70,y:80,width:80,height:20}` and at CSS scale .75 becomes `{x:45,y:60,width:30,height:120}`. A CSS offset is added after rotation and scale.

## State and edits

Create state from the ordered page geometries, one-based. Every accepted object has a stable ID, page number, physical rectangle, opacity, and explicit kind: text, image, rectangle, ellipse, arrow, highlight, or freehand. Images hold only a local asset ID: a caller owns those bytes and keeps referenced assets alive for the lifetime of the retained history. Paths use normalized points relative to their current bounding rectangle so resizing transforms geometry without changing physical stroke width. Colors must be six-digit RGB; input validation is not a glyph-coverage promise. The renderer owns font coverage, layout/fitting, and validation of emitted content.

`applyEditorAction` validates additions and edits, then produces frozen state, objects, geometry and history. Objects are ordered back-to-front; reorder takes a zero-based **page-local** slot. A selection change does not add an undo step or change the objects snapshot. The current selection clears when its object disappears. Undo/redo recover the exact prior object-array identity and only retain an existing selection. A new accepted mutation clears redo; no-ops do not. Controls should commit drag moves at gesture end and handle invalid placement without losing the previous good state.

Bounded by 300 pages, 500 objects, 512 points per stroke, 2,000 code units per text object, and an undo depth configurable from 1 to 100 (50 by default). These are editor limits, not sign-off on support for every PDF within file-size/page limits. `hitTestEditorObject` tests object **bounding boxes**, highest first; it is not a shape-pixel hit test.

## Verification

Synthetic PDFs are reopened with the pinned PDF.js reader and compared against its actual viewport across four rotations, three zoom levels, a nonzero CropBox, offset, and UserUnit. Another fixture establishes CropBox/MediaBox clipping. Unit tests cover stack/selection behavior, validated placement, aliases, path scaling, and exact snapshot recovery. No runtime entry point is added, so this foundation does not change the current site or its privacy behavior.
