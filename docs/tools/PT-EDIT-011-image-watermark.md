# PT-EDIT-011 — Image watermark

Open **Text watermark** and choose **Use image watermark**. Select a PDF and one static JPG or PNG, then set the position, size, opacity, margin, and page range. Prepare the preview and review one or more pages before downloading the new copy. **Use text watermark** returns to the unchanged text tool; switching modes clears the current selection.

- One logo of up to 12 MiB and 16 million pixels; PDFs and outputs up to 50 MiB, with up to 300 PDF pages. APNG and images the browser cannot decode are rejected. Selected page ranges are deduplicated and sorted in document order.
- Seven positions, size 5–90%, opacity 1–100%, margin 0–144 physical points. Size caps both axes in the visible area after margins. The image is contained at its original aspect ratio, with its recorded orientation honored. Placement is upright in the viewer on cropped, rotated, and non-default UserUnit pages.
- Preview reads the same verified PDF bytes that the download uses. The writer adds an embedded image only to selected pages and preserves the original input. The output is independently reopened to check page count and geometry. Tests also reopen using PyMuPDF and sample rendered placement and opacity independent of PDF.js.
- Signed-marked and encrypted documents are rejected, and this tool does not verify signatures. Stamping does not redact or sanitize; details behind a stamp or in the embedded image can remain recoverable. There is no upload, account, persistent document storage, or change to the original files.

`imageStampPlan` reuses the visible-page affine transform from text overlays and the EXIF-aware placement from PT-EDIT-002. `imageStampFlow` uses that task's bounded image preparation, plus a browser preflight decode. The workspace is a lazy mode of the existing watermark workspace, not a separately indexed route.
