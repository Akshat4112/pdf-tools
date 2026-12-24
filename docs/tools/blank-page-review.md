# Conservative blank-page review (#383)

## User workflow

1. Open **Organize PDF** and choose a PDF. The source stays untouched.
2. In **Blank page review**, explicitly choose **Find blank page candidates**. The check lists candidate **output** positions and marks the corresponding thumbnails. It does not change order, selection, or the document.
3. Review the thumbnails using the existing page navigation. **Select only blank candidates** is a separate, optional selection action; any candidate can be deselected, and any non-candidate can be reviewed and manually selected.
4. **Delete selected pages** edits only the draft output plan; Undo restores it. Keeping at least one output page is mandatory. The existing final preview lists removed source pages and requires the explicit review checkbox before creating the new PDF. The existing page-copy guard may refuse output for unsupported annotated or page-linked structures, even where candidate review succeeds. The saved copy is reopened and checked against the frozen plan by the existing Organize workflow.

The EN and DE Organize workspaces share these rules. Rotate does not expose the feature. Nothing is sent outside the browser.

## Deliberately conservative scope

This version uses a **zero-content structural threshold**, not a grayscale, contrast, percentage-white, or thumbnail heuristic. A candidate has no `/Contents`, an empty content array, or a small unfiltered whitespace-only stream with no dictionary entries except `/Length` (up to 32 streams, 4 KiB each); it has no annotations or additional unknown page-level keys. A second parser (the open preview PDF.js document) must agree on the source page reference, return no annotations and no rendering operators. Ambiguous, unreadable, malformed, filtered, or otherwise unsupported streams are not candidates. No arbitrary streams are decoded for this check.

Faint text, low-contrast or edge marks, translucent content, annotation-only pages, visually white or near-white scanned raster pages, and unknown page data are intentionally retained. A non-candidate is **not proof** that a page is nonblank. For images or PDFs that use compressed/enclosed blank content, use the normal thumbnail review and manual deletion. This intentionally prefers false negatives to risking disappearance of faint material. No claim is made about arbitrary hidden data, document-level navigation preservation, or signed-document validity; existing Organize warnings still apply.

Whitespace auto-trimming is a different geometry operation and is **out of scope**. This feature never crops or rasterizes a page, and does not change retained page content intentionally.

## Synthetic regressions

`app/e2e/helpers/blankPageFixtures.ts` makes 12 uniquely sized pages: visible text, empty pages, extremely faint text, a low-contrast edge line, a scan with an almost-white margin mark, a translucent rectangle, a hidden note annotation, an all-white scanned image, compressed whitespace, raw whitespace, and unknown page metadata. Only source pages 2, 8, and 11 are suggested. Unit checks also include dangling references, malformed annotation data, parser disagreement and cancellation. The export fixture replaces the unsupported hidden note with a faint visible mark; the separate annotated fixture demonstrates preview and explicit refusal, with no output. The supported export path excludes only the explicitly chosen pages and reopens the result to check the retained order, page sizes, and text; browser regression tests cover keyboard selection, pagination, final confirmation, download readback, German labels, single-page protection and replacement reset. The focused browser spec also runs in the Chromium/Firefox/WebKit compatibility matrix. Physical-device or native screen-reader signoff is separate. A local independent PyMuPDF readback of all nine retained output pages matched the source order, dimensions, text, and exact 2× raster pixels; this is synthetic evidence, not a guarantee of fidelity for every PDF.
