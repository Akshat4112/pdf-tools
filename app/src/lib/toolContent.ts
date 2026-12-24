import type { ToolId } from '../registry.ts'

/** Public editorial copy only: never populated from a selected file. */
export const TOOL_CONTENT = {
  compress: {
    intro: 'Try to make a smaller PDF copy locally. Compare the actual byte sizes before downloading.',
    steps: ['Choose an unsigned, unlocked PDF.', 'Start with Preserve PDF content or deliberately choose Image-only and confirm the warning.', 'Compress, compare actual sizes, and optionally review the first-page quality before downloading.'],
    formats: 'One PDF in; a smaller PDF copy if possible, otherwise the unchanged original.',
    limit: 'Up to 50 MiB and 300 pages in Preserve mode. Image-only mode: up to 60 pages, 16 million pixels per page and 100 million pixels total.',
    example: 'An uncompressed PDF with repetitive content may shrink in Preserve mode. An already optimized PDF can stay exactly the same size.',
    faq: { question: 'Does image-only compression keep my PDF interactive?', answer: 'No. The new copy contains JPG page images, not selectable text, forms, links or bookmarks. Detected digitally signed PDFs are not eligible in either mode.' },
  },
  "merge": {
    "intro": "Combine separate PDFs into one reading sequence, such as a cover letter followed by supporting documents. File order determines the order of the combined pages.",
    "steps": [
      "Choose at least two PDFs.",
      "Arrange the files in the order you want and review the merge order.",
      "Select Merge PDFs, then download the verified new file."
    ],
    "formats": "PDF files in; one combined PDF out.",
    "limit": "Each input is limited to 50 MiB and 300 pages. The merged result is limited to 300 pages.",
    "example": "For two synthetic PDFs containing 2 and 3 pages, placing the 2-page file first creates a 5-page PDF in that sequence.",
    "faq": {
      "question": "Does merging change my originals?",
      "answer": "No. The tool creates a separate file. Keep your originals: interactive forms, annotations, bookmarks and metadata may not survive rewriting, and digital signatures can be invalidated."
    }
  },
  "split": {
    "intro": "Separate a PDF into smaller documents for sharing specific sections. Group by ranges, chunk size, odd/even page positions, or one PDF per page.",
    "steps": [
      "Choose one PDF and a split mode.",
      "For Custom ranges, enter at least two ranges separated by commas, such as 1, 2-3. For Every N pages, enter a page count. Review the planned parts.",
      "Split the PDF and download the ZIP containing the new PDFs."
    ],
    "formats": "One PDF in; a ZIP of PDF parts out.",
    "limit": "Up to 50 MiB and 300 pages per input. Every requested page must exist in the source.",
    "example": "With a synthetic 3-page PDF, choosing one file per page produces a ZIP containing three single-page PDFs.",
    "faq": {
      "question": "Can I download just one selected page or range?",
      "answer": "Use Extract pages to save one selected page or range as a PDF. Split puts its results in a ZIP. To save each page as a separate PDF, choose One file per page."
    }
  },
  "rotate": {
    "intro": "Correct sideways pages without rotating the rest of a document. Rotate selected pages in 90-degree steps and review their orientation before creating a copy.",
    "steps": [
      "Choose a PDF.",
      "Select the pages to rotate and use the rotation controls.",
      "Review the preview, create the rotated copy and download it."
    ],
    "formats": "One PDF in; one rotated PDF out.",
    "limit": "Up to 50 MiB and 300 pages. Rotation is in quarter turns; this is not a free-angle deskew tool.",
    "example": "In a synthetic 3-page PDF, rotate only page 2 by 90 degrees; pages 1 and 3 keep their original orientation.",
    "faq": {
      "question": "Can this straighten a slightly tilted scan?",
      "answer": "No. This tool rotates pages in 90-degree steps. It does not deskew scanned text or edit the pixels within a page."
    }
  },
  "delete-pages": {
    "intro": "Remove whole pages from a new copy of a PDF. Review the marked pages carefully, especially when source page numbers differ from printed page labels.",
    "steps": [
      "Choose a PDF and mark pages to remove using thumbnails or ranges.",
      "Review and confirm the deletion selection; keep at least one page.",
      "Create the new copy and download the verified PDF."
    ],
    "formats": "One PDF in; one PDF containing the remaining pages out.",
    "limit": "Up to 50 MiB and 300 pages. Removing every page is not allowed.",
    "example": "Remove page 2 from a synthetic 3-page PDF to produce a copy containing source pages 1 and 3.",
    "faq": {
      "question": "Is deleting pages a redaction tool?",
      "answer": "No. It removes selected whole pages from the new copy. It does not securely redact words, images or hidden information elsewhere in the document."
    }
  },
  "extract-pages": {
    "intro": "Make a focused PDF from selected source pages without changing the original. Page numbers and ranges let you specify the output sequence.",
    "steps": [
      "Choose one PDF.",
      "Enter page numbers or ranges, or select thumbnails, then review the output order.",
      "Create and download the extracted PDF."
    ],
    "formats": "One PDF in; one PDF of selected pages out.",
    "limit": "Up to 50 MiB and 300 pages. Repeated page numbers are included once.",
    "example": "For a synthetic 3-page PDF, the selection 3, 1 creates a two-page copy with source page 3 before source page 1.",
    "faq": {
      "question": "How do I create separate files for each page?",
      "answer": "Use Split PDF with one file per page. Extract pages combines your chosen pages into a single new PDF."
    }
  },
  "organize": {
    "intro": "Arrange a document by reordering, rotating, duplicating or removing pages. Undo lets you reverse layout changes before creating the output.",
    "steps": [
      "Choose one PDF to load its page previews.",
      "Use the page controls to change the order, orientation or included pages; review the sequence.",
      "Create the organized copy and download it."
    ],
    "formats": "One PDF in; one reorganized PDF out.",
    "limit": "Up to 50 MiB and 300 pages. Keep at least one output page and follow the output-page limit shown in the utility.",
    "example": "Move page 3 before page 1 in a synthetic 3-page PDF to review the sequence 3, 1, 2 before saving.",
    "faq": {
      "question": "Does organizing edit the text inside a page?",
      "answer": "No. It changes the arrangement and orientation of whole pages. It does not edit paragraphs, repair scanned text or add OCR."
    }
  },
  "images-to-pdf": {
    "intro": "Collect JPG and PNG images into a PDF with one image per page. Choose page size, orientation, margins and how each image fits on the page.",
    "steps": [
      "Choose static JPG or PNG images and arrange their order.",
      "Set page size, fit and margins, then review the layout previews.",
      "Create the PDF and download the verified file."
    ],
    "formats": "Static JPG and PNG images in; one PDF out.",
    "limit": "Up to 300 images and 50 MiB total, with 16 million pixels per image and 25.6 million pixels across the selection. Animated images are not supported.",
    "example": "Choose two synthetic PNGs to create a two-page PDF. Fit keeps the whole image; Fill crops the center to cover the area inside the margins.",
    "faq": {
      "question": "Will the PDF contain searchable text?",
      "answer": "Images remain images. This tool does not recognize text with OCR. Keep the original images if you need them separately later."
    }
  },
  "pdf-to-jpg": {
    "intro": "Render PDF pages as JPG images for use in presentations or image-based workflows. Resolution and JPG quality affect detail and the encoded download size.",
    "steps": [
      "Choose a PDF and select pages to render.",
      "Set the resolution and JPG quality, then review the conversion settings.",
      "Create images and download them individually or as a ZIP."
    ],
    "formats": "One PDF in; JPG page images and an optional ZIP out.",
    "limit": "PDF up to 50 MiB and 300 pages. Each image is limited to 8192 pixels per side and 16 million pixels; encoded images total at most 50 MiB before ZIP packaging.",
    "example": "Select page 2 of a synthetic 3-page PDF to create a JPG of that page only. A higher DPI needs more pixel memory.",
    "faq": {
      "question": "Does this extract the original photographs embedded in a PDF?",
      "answer": "No. It renders the visible page as a new image. JPG uses lossy compression and cannot preserve searchable PDF text or a transparent background."
    }
  },
  "pdf-to-png": {
    "intro": "Render selected PDF pages to PNG when you want lossless page images or an explicit background choice. The output represents page appearance rather than editable PDF objects.",
    "steps": [
      "Choose a PDF and the pages to convert.",
      "Select resolution and a white or transparent background.",
      "Create PNGs and download individual images or the ZIP."
    ],
    "formats": "One PDF in; PNG page images and an optional ZIP out.",
    "limit": "PDF up to 50 MiB and 300 pages. Each image is limited to 8192 pixels per side and 16 million pixels; encoded images total at most 50 MiB before ZIP packaging.",
    "example": "Select pages 1 and 3 from a synthetic 3-page PDF to generate two PNGs in that selection order.",
    "faq": {
      "question": "Does transparent background remove white objects?",
      "answer": "No. It leaves unpainted page areas transparent. White artwork or backgrounds painted by the source document can remain white."
    }
  },
  "reader": {
    "intro": "Read a PDF without converting it first. Navigate pages, zoom, search the existing text layer, select text and prepare a local print copy.",
    "steps": [
      "Choose a PDF to open in the reader.",
      "Navigate or zoom, and use Search this PDF to find existing text.",
      "Copy selected text or choose a print range and prepare the print pages."
    ],
    "formats": "One PDF in; an on-screen reading view and optional browser print copy.",
    "limit": "Up to 50 MiB and 300 pages. Printing uses 96 DPI and a 64 MB retained-pixel budget; select a smaller print range for long documents.",
    "example": "Search for a word in a synthetic text PDF, choose a matching page, then print only that page rather than the entire document.",
    "faq": {
      "question": "Why can I not find words on a scanned page?",
      "answer": "Search needs an existing text layer. Image-only scans require OCR, which is not provided here. PDF scripts are not run, and the reader is not a form editor."
    }
  },
  "page-numbers": {
    "intro": "Add visible page numbers to selected pages in a new PDF. Choose a starting number, placement and appearance, then inspect the modified preview before applying.",
    "steps": [
      "Choose a PDF and the pages to number.",
      "Set the starting number, position and style; wait for the updated preview.",
      "Review placement, apply page numbers and download the new copy."
    ],
    "formats": "One PDF in; one PDF with visible added numbers out.",
    "limit": "Up to 50 MiB and 300 pages. Numbering applies to selected pages; unselected pages stay unchanged.",
    "example": "For a synthetic 3-page PDF, select all pages and start at 5 to add the visible numbers 5, 6 and 7.",
    "faq": {
      "question": "Does this change PDF page labels or a table of contents?",
      "answer": "No. It adds visible text to the selected pages. It does not update bookmarks, printed cross-references or internal PDF page-label metadata."
    }
  },
  "watermark": {
    "intro": "Add a visible text stamp such as DRAFT or a static JPG or PNG logo to selected PDF pages. Both modes create a separate PDF copy in your browser.",
    "steps": [
      "Choose a PDF and enter watermark text, or select Use image watermark and choose one static JPG or PNG.",
      "Choose the pages, position and opacity. For an image, also set its size and margin, then select Prepare stamped preview.",
      "Review the placement. In text mode, select Apply watermark. Download the separate copy."
    ],
    "formats": "One PDF and optional JPG or PNG in; one PDF with the selected text or image watermark out.",
    "limit": "PDF up to 50 MiB and 300 pages. Image watermark: one static JPG or PNG, up to 12 MiB and 16 million pixels. In text mode, correct unsupported characters or use the offered explicit replacement.",
    "example": "On a synthetic three-page PDF, add DRAFT to every page, or stamp a small PNG logo on page 2 only. Reopen the result to check the selected and unselected pages.",
    "faq": {
      "question": "Does a watermark prevent copying or hide confidential text?",
      "answer": "No. A visible watermark is not encryption, access control or redaction. Underlying text and images remain; do not use a stamp to conceal sensitive information."
    }
  },
  "pdf-to-text": {
    "intro": "Export a PDF’s existing text layer as a UTF-8 text file. This is useful for reading or reusing text when the PDF already contains machine-readable characters.",
    "steps": [
      "Choose a PDF with an existing text layer.",
      "Select Export text, then review the extraction report and any pages without usable text.",
      "Download the UTF-8 TXT file when text is available."
    ],
    "formats": "One PDF in; one UTF-8 TXT file out.",
    "limit": "Up to 50 MiB and 300 pages. Image-only scans need OCR; complex columns and layouts may not retain their visual reading order.",
    "example": "Export a synthetic 3-page text PDF, then open the TXT file to review its characters and page text. Images and original page styling are not included.",
    "faq": {
      "question": "Can this convert a scanned PDF or create a Word document?",
      "answer": "No. It does not recognize text in images and does not create DOCX files. Extraction quality depends on the text and font information present in the source PDF."
    }
  },
  "doc-info": {
    "intro": "Inspect a PDF before deciding how to use it. View metadata, page count, visible cropped dimensions, rotation and document indicators without rewriting the file.",
    "steps": [
      "Choose a PDF and select Inspect PDF.",
      "Review the summary, metadata and document indicators.",
      "Browse the page-dimension table. On eligible PDFs, change title or author and choose which supported metadata to remove."
    ],
    "formats": "One PDF in; an on-screen report and an optional new copy with selected PDF Info fields or the document-level XMP packet removed. This is not full sanitization.",
    "limit": "Up to 50 MiB and 300 pages for normal inspection. Password-protected files show a limited report. Encrypted PDFs and documents with digital signature indicators or unsupported metadata are inspection only. Password entry and certificate validation are not supported.",
    "example": "Inspect a synthetic 3-page PDF to compare each page’s visible size and rotation. Dimensions are shown in points and millimetres.",
    "faq": {
      "question": "Do metadata and signature indicators prove authenticity?",
      "answer": "No. Supplied metadata may be inaccurate or incomplete. A signature indicator is not cryptographic validation of identity, certificate trust or document integrity."
    }
  },
  'fill-forms': {
    intro: 'Fill existing PDF fields or flatten supported form fields and annotations in your browser.',
    steps: ['Open a PDF with supported form fields or visible annotations.', 'Edit field values, or choose to flatten supported appearances into page content.', 'Download a new copy and reopen it to check the output.'],
    formats: 'Unsigned PDF in; interactive form or flattened PDF copy out.',
    limit: 'Up to 50 MiB and 300 pages. Flattening verifies up to 20 marked pages. Links, sticky notes, highlights, redactions, XFA, scripts, locked or signed PDFs are not supported for flattening.',
    example: 'Enter a fictitious name. Reopen the copy to check the result.',
    faq: { question: 'Does flattening lock the PDF?', answer: 'No. It removes form or markup controls but does not prevent PDF editing. The original is unchanged.' },
  },
  'resize-pages': {
    intro: 'Change PDF page sizes, add space at the edges or insert a blank page in a new copy.',
    steps: ['Open a PDF and choose Resize, Add margins or Insert blank page.', 'Enter dimensions in points, choose pages or an insertion position and check the preview.', 'Download the new PDF and reopen it to check the layout.'],
    formats: 'PDF in, PDF out. Encrypted, tagged and digitally signed files are not supported.',
    limit: 'Up to 50 MiB, 300 pages and 14,400 pt per output edge. Page resize rejects interactive objects on the pages being changed.',
    example: 'To keep content size and add space above page 2, choose Add margins and Selected pages. Enter page 2 and a 24 pt top margin.',
    faq: { question: 'Does resizing distort the contents?', answer: 'No. Scale to fit preserves the aspect ratio; Keep current size centers contents without changing their size and requires a large enough canvas.' },
  },
  'print-layout': {
    intro: 'Arrange two or four PDF pages on A4 or US Letter paper, or impose a folded duplex booklet.',
    steps: ['Choose a static PDF.', 'Select two/four pages or Duplex booklet, stock and margin. For a booklet, choose binding and flip edge, then preview both sides.', 'Create and download a printable PDF. Match the paper size and use actual size; for booklet output, print one PDF page per side, double-sided with the selected flip edge.'],
    formats: 'A new PDF from static pages. Forms, annotations, layers, page transparency groups and detected digital signatures are unsupported. Bookmarks and metadata are not copied. Page clipping is layout-only and can retain hidden source content; not redaction.',
    limit: 'Up to 50 MiB and 300 pages. Paper margins can be from 0 to 144 points and the slot gap is 12 points.',
    example: 'A five-page PDF at 4-up makes two sheets. Pages 1 to 4 fill the first sheet left to right, top to bottom. Page 5 occupies just the first slot on the last sheet.',
    faq: { question: 'Does this make a folded booklet?', answer: 'Choose Duplex booklet to arrange front/back pairs for folding, with left/right binding and end padding to a multiple of four. Use landscape, actual size, one PDF page per side and the selected duplex flip edge in the printer dialog. Do not select booklet or N-up printing again. Ordinary two/four-page output stays in source order.' },
  },
  'extract-images': {
    intro: 'Extract Original Images defaults to supported embedded JPEGs without resizing or re-encoding. Optional mixed mode also saves decoded samples of eligible plain Flate images as lossless PNGs, not original PNG bytes. PDF to JPG instead renders complete page images.',
    steps: ['Open a PDF, optionally select mixed JPEG/PNG mode and choose Extract images.', 'Review the count and names of supported images and any skipped objects; mixed mode requires explicit confirmation before download.', 'Download individual images or the ZIP. Inspect the content and any metadata before sharing.'],
    formats: 'PDF in; original unmasked 8-bit RGB or grayscale JPEGs out. Optional mixed mode additionally encodes plain single-filter 8-bit RGB/grayscale Flate samples as PNG. Masks, predictors, overrides, other filters and color spaces remain unsupported.',
    limit: 'Up to 50 MiB and 300 PDF pages. Default JPEG: 300 unique objects, 64 million checked pixels, 25 MiB images (26 MiB ZIP). Mixed: 64 unique image objects, 16 MiB combined encoded image data and attempted PNG scanlines, 12 MiB retained PNGs, 16 MiB complete ZIP. Any limit exhaustion refuses the whole job.',
    example: 'A JPEG used twice on one page and again on another is saved once when all placements reference the same PDF image object.',
    faq: { question: 'Does this return a screenshot of each page?', answer: 'No. The tool reads page and form resources. Inline and annotation images are not scanned. An original can contain metadata or content not shown on the page.' },
  },
  'compare-pdfs': {
    intro: 'Compare visible page content across two PDF versions without uploading or changing either file. The default comparison is view-only; an explicit separate mode can make an image-only aligned visual overlay.',
    steps: ['Choose an original PDF and a revised PDF, then select Compare PDFs.', 'Read the difference summary and browse pages or go straight to the next change. Start over clears both selected files.', 'For a separate visual overlay, explicitly accept the raster-only limitations, choose two ordinary static PDFs, set alignment, scale, offsets, opacity and optional visual colors, then preview every page before consenting to download.'],
    formats: 'Two unlocked PDFs in; default side-by-side view with no output. Optional selectable-text report, or a separate flattened image-only overlay PDF at 96 dpi. The overlay loses selectable text, vector editability and document structure; it is not redaction.',
    limit: 'Default comparison: up to 25 MiB and 40 pages per PDF, previews at up to 1,200 pixels on the long edge. Visual overlay: same 1–4 pages, 10 MiB combined, bounded static sources and render memory; unsupported structures are refused.',
    example: 'If page 2 changed and a third page was appended, page 2 is marked changed and page 3 is marked added in the revised PDF.',
    faq: { question: 'Does this find all changes in a PDF?', answer: 'No. It compares visible rendering at matching page numbers. Inserted or reordered pages may shift matches. It does not compare metadata, hidden content, link targets or interactive behavior.' },
  },
  'sign-pdf': {
    intro: 'Place one or more visible signature images on a new local copy of an unsigned PDF.',
    steps: ['Open an unsigned, static PDF and select the target page.', 'Draw, type or upload your mark. Preview it, add it and position it on the page. Repeat as needed.', 'Review the generated copy, then download it. Use Start over to clear the working file and signature data.'],
    formats: 'PDF in and out. You can upload a static PNG or JPG image for the mark; this is not certificate signing or identity verification.',
    limit: 'Up to 50 MiB and 300 pages. Upload images up to 5 MiB and 4 million pixels. Signed or encrypted files, interactive forms and existing annotations are not supported.',
    example: 'Add a typed mark on page 1 and a drawn mark on page 2. Check both pages of the generated PDF before downloading.',
    faq: { question: 'Does this preserve an existing digital signature?', answer: 'No. Rewriting may invalidate a digital signature. The tool refuses known signature indicators. Keep signed originals and use an unsigned copy.' },
  },
  'edit-pdf': {
    intro: 'Add text, images and marks to a PDF copy.',
    steps: ['Open an unsigned PDF.', 'Place items; use Undo to revise.', 'Review and download the copy.'],
    formats: 'PDF in and out; JPG and PNG images.',
    limit: '50 MiB and 300 pages max. No signed PDFs or interactive annotations.',
    example: 'Add a heading and arrow; check the preview.',
    faq: { question: 'Does this replace or redact existing text?', answer: 'No. Added marks do not remove hidden content.' },
  },
  crop: {
    intro: 'Crop PDF changes the visible edges of selected pages. It saves a new copy and leaves the original alone.',
    steps: ['Open a PDF and choose all pages or enter a page range.', 'Enter margins in points from the visible top, right, bottom and left edges, then check the outline and dimensions in the preview.', 'Crop and download the new PDF. Reopen it and check the visible area on your selected pages.'],
    formats: 'PDF in, PDF out. Files with detected signature indicators are not eligible.',
    limit: 'Up to 50 MiB and 300 PDF pages. At least 1 pt must remain along each dimension on every selected page.',
    example: 'To hide a 24 pt top margin only on pages 2 and 4, choose Selected pages, enter 2, 4 and set Top to 24 while leaving the other margins at zero.',
    faq: { question: 'Does cropping permanently remove information?', answer: 'No. Cropping changes the visible area. Hidden text, images and other content may still be recovered. Do not rely on it for redaction.' },
  },
} as const satisfies Record<ToolId, { intro: string; steps: readonly string[]; formats: string; limit: string; example: string; faq: { question: string; answer: string } }>

export const LOCAL_PROCESSING = 'Document processing happens in this browser; files are not uploaded for conversion. The site and its assets are downloaded from the host, which can receive ordinary connection information such as your IP address. This is not a promise of anonymity. Use Start over or leave the tool to clear its working state; downloads you save remain on your device.'
export const REWRITE_WARNING = 'Keep your original PDF. Rewriting can invalidate digital signatures, and interactive forms, annotations, bookmarks and metadata may not be preserved.'
const escape = (value: string) => value.replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]!))
/** Same escaped, file-independent article for static HTML and the interactive view. */
export function toolArticleHtml(id: ToolId, title: string): string {
  const c = TOOL_CONTENT[id]
  const paragraph = (s: string) => `<p>${escape(s)}</p>`
  const rewrite = ['merge','split','rotate','delete-pages','extract-pages','organize','page-numbers','watermark'].includes(id)
  return `<section class="tool-article" aria-label="${escape(title)} guide"><h2>About ${escape(title)}</h2>${paragraph(c.intro)}<h3>How to use this tool</h3><ol>${c.steps.map(s => `<li>${escape(s)}</li>`).join('')}</ol><h3>Formats and limits</h3>${paragraph(c.formats)}${paragraph(c.limit)}${rewrite ? paragraph(REWRITE_WARNING) : ''}<h3>Example with a synthetic file</h3>${paragraph(c.example)}<h3>Common question</h3><h4>${escape(c.faq.question)}</h4>${paragraph(c.faq.answer)}<h3>Local processing and privacy</h3>${paragraph(LOCAL_PROCESSING)}</section>`
}
