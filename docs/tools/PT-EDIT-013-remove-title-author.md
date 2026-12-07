# PT-EDIT-013: Remove title and author in a PDF copy

Open **Document information**, inspect an eligible PDF, and select **Remove title**, **Remove author**, or both under **Edit title and author**. Leaving a field blank without selecting Remove keeps the value. Setting one field and removing the other is supported. Download the separately named, browser-local copy after verification. The original does not change.

This removes only selected entries in the standard document Info dictionary. The writer also removes any exclusive indirect string object for the deleted entry rather than serializing it as an orphan. Shared or unsupported references are refused instead of changing unselected properties. Encrypted PDFs, PDFs with digital signature indicators, and PDFs with document-level XMP or permissions remain inspection-only.

This is not sanitization. Other Info properties, XMP, attachments, annotations, page content, and other copies of matching text elsewhere in a PDF are outside this action. Broader Info/XMP removal remains separate acceptance for #183.

The engine rereads the output with PDF.js (page count, visible page geometry and retained standard values) and reinspects the output object table for the removed keys and object references. Synthetic desktop and mobile-emulated browser tests independently read the downloaded PDF with PyMuPDF and check every emitted xref object, decoded stream, and the original export bytes for unique direct/indirect Unicode value tokens. The fixture also tests original bytes, unchanged page text/geometry, and retained custom Info.
