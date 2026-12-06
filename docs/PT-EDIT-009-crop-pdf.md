# PT-EDIT-009 — Crop PDF

Crop PDF uses PDF.js to read the visible page and pdf-lib to write a separate PDF copy. Cropping changes the PDF CropBox, not the MediaBox or page content streams. The visible bounds are those reported by PDF.js (normally the intersection of CropBox and MediaBox). Margins are measured in physical points (1/72 inch, honoring UserUnit) relative to the displayed top, right, bottom and left edges, after quarter-turn rotation.

Select all pages or enter a 1-based page range. The same margins apply to each selected page. At least one edge must be non-zero, and every selected page must keep at least 1 pt in both dimensions. The preview outlines the kept area and reports its size; unselected pages keep their existing bounds and page order is unchanged.

Crop is not redaction, sanitization, scaling, or content deletion. Cropped content may be recovered. The input file stays intact. The tool refuses encrypted PDFs and detected signature indicators; it does not authenticate signatures or guarantee retention of every interactive PDF feature. It does not regenerate AcroForm field appearances.

Before download, the output is reopened with PDF.js to verify page count, effective boxes, rotation and UserUnit. The browser test uses a synthetic offset and rotated PDF; PyMuPDF independently checks rendered pixels against the corresponding source rectangle, unselected pages, and unchanged content streams.
