# Duplex booklet imposition (#373)

The existing Pages per Sheet tool now has a **Duplex booklet (2 pages per side)** choice, in addition to the existing 2-up/4-up sequential layouts. All PDF processing stays local; the source is unchanged. The feature makes a new PDF containing printer spreads, not ordinary reading-order pages, and does not send anything to a printer.

## Layout and print instructions

- A single folded, nested booklet (saddle-stitch arrangement) uses four logical pages per physical sheet, two across each landscape side. Input page count is padded to the next multiple of four; padding is appended logically and emitted as genuinely empty cells, including an entirely blank side if needed. No automatic content removal occurs.
- Left binding means the outer front is `[last padded page, 1]` and back `[2, last−1]`. Subsequent sheets nest inwards by two pages on each end. Right binding reverses the pair within each spread. For 4 pages, left binding emits `[4,1]`, `[2,3]`; for 5, `[blank,1]`, `[2,blank]`, `[blank,3]`, `[4,5]`; for 8, `[8,1]`, `[2,7]`, `[6,3]`, `[4,5]`.
- Landscape short-edge flip keeps all printer spreads upright. Long-edge flip compensates by rotating the **entire back spread** 180° (including left/right positions). No mirror transforms are applied. The front/back preview shows exactly the encoded PDF-side orientation; on a back side, “Preview after turning the sheet” shows the upright physical spread; this toggle does not change the PDF output. This models duplex geometry, not a particular printer's driver or tray behavior.
- Print **one PDF page per printed side**, landscape, matching A4 or US Letter paper at actual size, duplex with the selected flip edge. Do not select Booklet or N-up again in the printer dialog. Disable automatic rotation and blank-side skipping when those choices are available. Test one physical sheet before printing all pages; nest sheets outermost to innermost and fold at the center. Keep the 12 pt slot gap and selected 0–144 pt outer margin; this is not professional bleed, creep compensation, automatic signature splitting, or finishing support. A thick booklet may need a printer/finisher or smaller manually split source PDFs. The app does not set or verify physical printer settings. The visible crop is layout-only: underlying clipped source marks can remain in the PDF, so neither booklet nor N-up is redaction or confidential content isolation.

## Verification

- `printLayout.test.ts` asserts ordinary N-up behavior and booklet 1/4/5/8-page order, every source page exactly once, explicit padding, landscape geometry, left/right binding, and 180° long-edge back transforms.
- `bookletLayout.spec.ts` uses the real Pages per Sheet entry point with synthetic cropped, rotated pages and distinct quadrant colors. It checks each front/back preview and flipped view, both bindings and both flip edges, and each actual clicked download using qpdf plus PyMuPDF (paper geometry, per-slot text, raster samples, blank areas, output-side order). It includes a one-page source that produces an entirely blank back, and checks switching back to ordinary 4-up. Existing `printLayout.spec.ts` verifies original 2-/4-up output and keyboard/reset behavior.
- The generated PDF is still subject to the existing static-document restrictions and output-size limit; A bounded parsed-object guard refuses explicit signature indicators (including orphan or invalid signatures), unresolved/invalid objects, and declared/resolved indirect `/Length` mismatches before embedding. PDF.js independently checks side count/dimensions; for booklet, bounded per-side non-whitespace Unicode character multisets must also match source page evidence. Character preservation does not assert reading order, visible-layout equality, or hidden-data removal; independently rendered fixture checks verify placement and rotations. Interactive or detected-signed PDF and unsupported annotation/layer/group content are refused; document metadata and bookmarks are not copied. No native physical printer or finisher validation is implied.

## Duplex print references

- [Adobe Acrobat Reference, Print booklets (saddle-stitch, first/last page, double-sided printing)](https://helpx.adobe.com/content/dam/help/en/pdf/acrobat_reference.pdf#page=531).
- [Adobe Acrobat Reader, Print PDFs (duplex and selecting the flip edge)](https://helpx.adobe.com/reader/desktop/print-pdfs.html).
- [Brother, Print both sides of paper or a booklet automatically (short- and long-edge printer settings)](https://support.brother.com/g/b/faqend.aspx?c=eu_ot&faqid=faq00002592_001&lang=en&pfs=1&prod=hl5440d_all).

These are printing references, not claims that this candidate has been physically printed on those hardware/printer combinations.
