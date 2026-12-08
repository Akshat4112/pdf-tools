# PT-EDIT-014: PDF navigation editing engine

The Reader uses two browser-local APIs:
- `inspectPdfNavigation` returns the page count, supported nested bookmark titles and destinations, and link locations/destinations.
- `editPdfNavigation` adds a top-level bookmark, changes a bookmark title or destination, moves a bookmark and its descendants among siblings, removes a bookmark subtree, adds a rectangular link, retargets a link, or removes a link rectangle. The edited bytes are independently reopened by the Reader; the source is unchanged.

Local destinations support explicit page references with standard Fit/XYZ display arguments. A supported existing local named destination can be resolved through a legacy destination dictionary (name object) or a bounded destination name tree (byte string), with unambiguous definitions and valid local page rectangles or zoom parameters. Leaving the destination unchanged preserves the original named reference. New and changed destinations use explicit page references or absolute HTTP(S) byte-string URLs without credentials; URL values are never opened by the app.

Bookmark movement does not reparent entries. It preserves their children, title style, color, open/closed state, and destinations; deletion removes the selected subtree from the outline. Link removal detaches one ordinary annotation from its page; unrelated annotations and page content are unaffected. Linked/related or tagged annotation deletion is refused. A removed outline or link entry is not necessarily physically scrubbed from PDF objects anywhere else in the output.

Unsupported cases include unresolved/ambiguous names, remote PDF destinations, URL base dictionaries, chained or unsupported navigation actions, complex quadrilateral links, malformed or aliased structures, plus write attempts on encrypted, signed/certified, XFA, or automatic-action documents. This is not a PDF sanitizer or signature workflow.
