# PT-EDIT-014: Reader navigation workspace

After opening a PDF in Reader, the Bookmarks and links button loads a separate workspace on demand. It lists supported entries in groups of ten, jumps only to local pages, and can add a top-level bookmark, rename or retarget one, add an explicit rectangular link, or change the destination of an existing link. Website addresses remain plain text in the app. A new link rectangle is specified in visible-page percentages, starting from the top left. PDF.js maps these coordinates through the original page rotation and crop. The rectangle diagram is schematic, not a document preview.

Edits accumulate in a separate in-memory copy, independent from the displayed original. Each edit must pass structural and navigation checks, and PDF.js must independently reopen it with the original page count, before it can be downloaded. Replacing the document or starting over discards this session's local edited copy. Closing the workspace keeps the copy in the current session.

Supported explicit destinations and refusals are in the [engine note](pt-edit-014-pdf-navigation.md). Links are never activated on the user's behalf. This is not a PDF sanitizer or signature tool. It does not expose bookmark hierarchy reordering, deletion, advanced named destinations, external destinations beyond HTTP(S), or freeform/drag link placement.
