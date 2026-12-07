# PT-EDIT-014: PDF navigation editing engine

This is an engine-first implementation, not a public reader feature. Browser-local APIs:
- `inspectPdfNavigation` returns the page count, supported nested bookmark titles and explicit destinations, and explicit link destinations/rectangles.
- `editPdfNavigation` adds a top-level bookmark, changes a bookmark title or destination, adds a rectangular link, or retargets an existing link. Each edit produces a new internally verified PDF. The source remains untouched.
- Page destinations support explicit local page references and the standard Fit/XYZ display arguments. External destinations support only well-formed absolute HTTP(S) byte-string URLs with no credentials. The engine never opens them; the PDF reader already disables external navigation from documents.

Bookmark edits keep the hierarchy, open/closed state, font flags and color; link retargeting leaves the rectangle and appearance settings intact. Link creation takes unrotated PDF coordinates inside the visible page and sets a borderless rectangle. Untouched page content and per-page geometry are not rendered or reconstructed. No support claim is made for removing actions from files or for sanitization.

The engine refuses named or remote destinations, URL base dictionaries, chained or unsupported navigation actions, complex quadrilateral links, malformed or aliased structures, plus write attempts on encrypted, signed/certified, XFA, or automatic-action documents. Editing is not a digital signature workflow.

Remaining before closing the issue: connect the engine to an accessible, lazy reader or editor workspace, teach the workspace to show unsupported-file states without implying there are no bookmarks or links, implement interactive link positioning using the PDF viewport transform against the visible CropBox, and verify export and the unchanged reader/network policy on desktop and mobile. No public catalog entry or reader metadata is changed by this patch.
