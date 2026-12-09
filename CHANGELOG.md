# Changelog

This file tracks user-visible changes and documented limitations. See [GitHub releases](https://github.com/Akshat4112/pdf-tools/releases) for versioned history and [Pages workflow runs](https://github.com/Akshat4112/pdf-tools/actions/workflows/deploy-pages.yml) for deployment evidence.

## Unreleased

Merged since the current tagged release; this section is not a deployment receipt.

- [#356](https://github.com/Akshat4112/pdf-tools/pull/356): Put search and four common actions at the top of the mobile homepage. Made the Fill Forms workspace more compact, preserved edits on cancelled replacement, and separated Prepare PDF from Download PDF.
- [#356](https://github.com/Akshat4112/pdf-tools/pull/356): Edit PDF adds visible text, images and flattened marks. Visual signing places drawn, typed or uploaded signature images without creating or validating a digital certificate.
- [#358](https://github.com/Akshat4112/pdf-tools/pull/358): Compare PDFs shows rendered pages side by side and flags changed, added or missing pages. It matches by page number, not by content alignment, and does not detect metadata-only changes. Limits: 25 MiB and 40 pages per input.
- [#361](https://github.com/Akshat4112/pdf-tools/pull/361): Flatten supported forms and markup appearances into a new copy. Unsupported appearances, including imported highlights, sticky notes, links and redactions, are not flattened.
- [#361](https://github.com/Akshat4112/pdf-tools/pull/361): Remove selected PDF Info fields or explicitly remove a supported document-level XMP packet. This does not sanitize a file or remove every kind of metadata.
- [#361](https://github.com/Akshat4112/pdf-tools/pull/361): Reorder bookmarks among siblings or remove bookmark subtrees and supported links. Supported local destinations are preserved; remote actions and reparenting are out of scope.
- [#360](https://github.com/Akshat4112/pdf-tools/pull/360): Compress PDF compares actual before-and-after sizes. Preserve mode keeps the original when the candidate is not smaller. Image-only mode rasterizes pages and can remove selectable text, forms and other interactive features.

## v1.0.0

See the [v1.0.0 tag](https://github.com/Akshat4112/pdf-tools/tree/v1.0.0) for the first release snapshot.
