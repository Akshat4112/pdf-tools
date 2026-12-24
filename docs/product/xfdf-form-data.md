# Local form-data interchange (issue #377)

The Fill PDF Forms workflow supports a deliberately small **XFDF 1.0-style XML fields subset**. Open an existing unsigned, non-scripted AcroForm first. Choose Form data exchange (XFDF), select the local data file, review every mapping and explicitly apply matching values. The ordinary Prepare PDF workflow validates appearance and saves an independent copy. Neither the XML nor the PDF is uploaded. An XFDF download contains answers and field names, **not** the PDF; it can still contain personal information.

## Interchange contract

- UTF-8 XML, Adobe XFDF namespace, optional XML declaration and `xml:space="preserve"`, one `fields` container, hierarchical `field name="..."` nodes, each leaf with a single text `value`.
- 256 KiB UTF-8 bytes; 300 leaf fields; depth 12; 500-character qualified names and 1,000-character single-line values. Document-specific max length, font and widget appearance constraints still apply. XML declarations are restricted to UTF-8; DTDs/entities, external links/document references, processing instructions, rich/multivalued text and annotations are rejected. The standard XML escapes are allowed.
- Qualified names match exactly; no fuzzy mapping. Duplicate source names or unknown, read-only and unsupported controls never modify the form. Unknown checkbox on-value and unavailable choice export tokens are skipped. The preview shows type, imported value and disposition; XFDF does not declare field types, so a literal text value may look like a checkbox token and the user must review mappings.
- Export includes current editable single-line text, checkbox on/Off states, and selected radio/dropdown export values. Read-only and unsupported controls, unset radio/dropdown states are excluded; no URI, PDF filename, annotation, action or PDF bytes are included.
- Supported checkbox on-state is read from the validated PDF appearance. Choice mappings use export values, not labels. Imported values never mutate the original source or replace unmatched form controls.

## Scope decisions

FDF uses PDF object syntax, can contain document references and other structured values; it would need a separate bounded parser/validator. This release candidate deliberately supports XFDF only. No FDF MIME or picker claim. Flat spreadsheet CSV is a poor default: duplicate column headings, leading zero and formula coercion, checkbox/radio representation and multiple related records can silently change field meaning. A later mapped CSV import could use an explicit schema with one qualified field and typed token per row, robust quoting, formula-injection prevention on export and duplicate/type preview. Not implemented here. Neither format is claimed interoperable beyond the supported subset.

Verification: unit tests exercise duplicate import names, type/choice mismatches, custom checkbox tokens and independent PDF.js value readback. The browser regression exercises preview-before-mutation, download/reimport, hostile DTD and multiple value rejection, Python ElementTree independent XML read, PyMuPDF independent output PDF readback and privacy/session reset checks. Native browser acceptance remains separate; no promise that all third-party PDF editors accept this limited subset.
