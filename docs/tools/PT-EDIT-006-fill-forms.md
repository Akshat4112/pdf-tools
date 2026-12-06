# Fill PDF Forms (interactive slice)

The English `/pdf-tools/fill-forms/` workspace uses the browser-local AcroForm engine. Use the field list to edit single-line text, toggles, radio choices, or dropdowns. Clicking a visible preview widget focuses its named field; keyboard users can navigate the same fields directly in document field order. Widgets repeated across pages share one edit per qualified logical name. Preview shows the original PDF; review edits in the field list and reopen the saved copy.

Preview targets use the exact PDF.js rendering viewport. Transform the four corners, intersect with the visible viewport, and express the resulting rectangle as proportions of the displayed canvas. This keeps placement intact for rotated or offset crops, UserUnit scaling, responsive resizing and pixel density. Off-page, invisible and noneditable widgets are not clickable. Document strings are rendered as plain text, never HTML or executable annotation content.

Text is limited to the bundled font characters and each field’s limit. Other form features may be read-only or unsupported. This release does not add fields to scans or fill XFA, locked, signed and scripted forms. Saving applies only explicit changed supported values, preserves the original and produces an independently checked interactive copy. Flattened export is separate (#184), not an option in this slice.
