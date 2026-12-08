# PT-EDIT-013: Remove supported PDF metadata in a copy

Open **Document information**, inspect the PDF, then use **Edit or remove metadata**. Blank title or author fields keep their former values. Select **Remove title**, **Remove author**, or expand **More PDF Info fields** to remove subject, keywords, creator, producer, creation date and modification date individually. Download the separately named, browser-local copy after verification. The original is unchanged.

When the PDF contains readable, supported document-level XMP, **Remove document-level XMP** is an explicit opt-in before preparing a copy. This removes the **entire** catalog XMP packet, including custom tags and any PDF/A identification, not just common fields. It is not a PDF/A preservation workflow or an XML property editor. The first implementation accepts a single unshared catalog XML stream with direct length and either no filter or a simple Flate filter. Unreadable/unsupported packets, shared metadata references, detected digital signatures and encrypted PDFs are refused.

The writer removes selected Info keys from the dictionary and deletes exclusively referenced indirect strings and the detached XMP stream from the object table, not just their links. It refuses to delete objects referenced elsewhere. Before allowing download it rereads the output with PDF.js and checks page count and geometry, retained standard metadata, retained Info dictionary entries, missing selected keys, and missing removed indirect objects.

**Not full sanitization.** Other Info keys, metadata on individual pages and embedded files, attachments, hidden and visible document content, and other copies of matching text elsewhere are outside this action. Do not rely on it to make a sensitive PDF safe to publish.

Synthetic browser tests use the downloaded bytes and independently verify structure with qpdf and content with PyMuPDF. They cover retained custom Info, page XMP, form values, attachment bytes, page content and geometry and do not infer real device coverage.
