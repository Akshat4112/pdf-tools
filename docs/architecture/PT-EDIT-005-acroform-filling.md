# PT-EDIT-005: AcroForm writing foundation

This is a browser-local engine, not a released tool. Issue #176 owns the form-filling UI, accessible labels, preview, and download flow.

## Interface and limits

- `inspectAcroForm({ bytes, displayName })` lists field names, types, current values, and choices. For dropdowns the choice value is the stored export value, and the label is displayed. Unsupported fields are marked read-only.
- `fillAcroForm({ bytes, displayName }, edits)` accepts one explicit edit per writable field and returns a verified, separately named PDF. Omitted fields and their appearances are not regenerated. An explicit empty string clears a text field; `false` unchecks a checkbox. The input bytes are not changed and do not leave the browser.
- Supported controls are plain single-line text, standard checkboxes and radio groups with existing on/off appearances, and non-editable single-select dropdowns. The text and dropdown writer embeds the same small Noto Sans-derived font program used for overlays, and points both the appearance stream and editable field defaults to an unused font resource. It refuses unsupported characters and values too large for the widget. Coverage is limited to the bundled Latin repertoire and selected punctuation; missing glyphs are not silently replaced. Dropdown display labels and underlying export values stay distinct.
- Does not support XFA (including hybrids), signed or encrypted documents, form actions/calculations and known document JavaScript, appearance-dependent forms marked `NeedAppearances`, or specialized controls such as multiline, password, file-selection, combed and rich-text fields. No signing, flattening, redaction or document sanitization. Input is subject to the 50 MiB, 300-page, 300-field and 600-widget limits.

## Verification

The engine regenerates only the edited text and dropdown widget appearances, uses the existing checked/unchecked button appearances, and independently reopens the output using PDF.js to confirm page count, edited field values and number of widgets. Automated synthetic cases cover buttons with custom export states, multi-widget text, dropdown export/display pairs, embedded font streams and resource collisions, unchanged fields and their appearance streams, clearing, and rejection paths. A separate ReportLab-authored input was also checked in pypdf and rendered in PyMuPDF to verify the four supported controls reopen and display. This is not a guarantee of fidelity in every reader or for every real-world PDF.
