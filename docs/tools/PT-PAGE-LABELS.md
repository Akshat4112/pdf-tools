# Edit PDF page labels

In **Page numbers**, choose **Edit PDF page labels** instead of **Visible page numbers**. Labels affect navigation in compatible PDF readers, not the displayed or printed page contents.

Enter each section's first physical page position. The first section starts on page 1; additional sections must be unique and increasing. For example, choose lowercase Roman starting at 1 for the first section, then add a second section on physical page 4 with decimal starting at 1. Decimal, Roman, repeated-letter and prefix-only styles are supported. Add a prefix if desired (up to 32 characters). The app previews every label before creating a separately named copy. A reader or version may display custom labels differently.

The writer replaces only the catalog's page-label number tree, using its current document context rather than copying pages into a fresh PDF. It does not update metadata, regenerate form appearances or stamp text. The independent PDF.js reader verifies the final labels, page count, effective boxes, intrinsic rotations and user units. The signed, encrypted, or unverified inputs cannot be changed here; use a compatible unsigned copy. Files stay in the browser, within 50 MiB and 300 pages.

Test fixtures include an existing nested number tree, mixed rotations/nonzero crop/UserUnit, Roman-to-decimal restart, a prefix and malformed/signed refusal. Independent synthetic rendering verifies unchanged text, page contents, geometry and pixels.
