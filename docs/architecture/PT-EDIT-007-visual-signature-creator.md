# Visual signature creator (PT-EDIT-007)

The editor can lazy-load `VisualSignatureCreator` on request. Mount it for one creation session and dismiss it when `onCancel` is called or `onUse` delivers a `VisualSignature`. Restore focus to the control that opened it. The asset contains PNG bytes and physical raster proportions (`width` and `height` in pixels). The caller can adapt it to the editor's existing image asset model and choose a page-space placement with the same aspect ratio. Choosing or previewing a signature does not edit a PDF.

- **Type:** up to 80 Unicode code points in a single line, using available browser fonts. **Draw:** mouse, pen or touch, with an undoable last stroke and Clear. **Upload:** static PNG or 8-bit JPG with a 5 MiB limit, up to 4 million pixels and 8,192 pixels on either side. Use the same format validation as the PDF image engines before decoding.
- Crop only transparent padding; do not remove white pixels. Blank transparent images fail safely. Re-encoding removes input metadata; PNG preview and caller output use the same bytes. An optional short initials/date line shows the user-supplied date, not a trusted timestamp.
- The creator keeps no presets, local storage, or network uploads. Drop the caller's asset reference on clearing or replacing the document. Preview blob URLs are revoked when discarded. The visible mark is not a digital certificate or proof of identity.
- This change deliberately adds no public route or UI entry on its own. Page-space placement, output verification and integration are separate. Do not mark the signing tool live from this component alone.

The unit suite checks alpha trimming and date/text validation. The creator was also exercised in isolated Chromium desktop and Pixel 7 emulation, including a real input touch gesture via Chromium's touch dispatcher, transparent-file limits/recovery, and independently decoded output PNGs.
