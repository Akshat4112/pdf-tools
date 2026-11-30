# PT-ADV-016: byte-exact embedded JPEG feasibility

This is an internal feasibility slice, not a shipped extractor or a release claim. The application route registry, site content, and existing PDF to JPG/PNG page rendering are unchanged. PDF-to-image rendering rasterizes full page appearances; this probe examines existing image resource streams and never renders pixels from page content.

## Supported by the probe

- Existing in-app MIT-licensed pdf-lib parser and JPEG header reader; no new package, remote service, upload, WASM or MuPDF licensing change. The separate PT-SP-004 MuPDF/AGPL findings are not approval to add it to this application.
- Direct 8-bit DeviceRGB or DeviceGray DCT JPEG Image XObjects reached through page or nested Form resources. Exact original compressed JPEG bytes are returned. Header dimensions and components must agree with the PDF declarations. The standard synthetic JPEG fixture has asymmetric corner colors so a rendered page, rotation, scaling or replacement stream cannot pass byte equality.
- Repeat draws, repeated references in different pages, and nested reuse of an image object produce one output. Independent image objects remain independent even if their encoded bytes match. Names use the filename sanitizer and fixed-width deterministic image-object indices; the recorded first page means resource reachability, not confirmed paint or coordinates.
- Input and result byte limits, page/image count, resource walk and form depth limits, and per-image pixel limits apply; explicit cancellation is checked before parsing and between traversed objects. pdf-lib still parses the input before walking resources. Its parser budget and worker/timebox requirements need separate browser validation before shipping.

## Deliberate limits

Alpha and color-key masks, stencil masks, DeviceCMYK/ICC/indexed/custom colorspaces, PDF-level Decode/DecodeParms transforms, external references, non-DCT or chained filters, and invalid headers are not converted. Encountered Image XObjects in those classes are counted by reason, not silently flattened or replaced. Inline/annotation images are not inventoried. Unused resource entries can be encountered; this is not a paint-operation census. No ZIP or download flow is exposed. Header checks and byte equality are not a general entropy decode or antivirus guarantee.

Unit tests synthesize a PDF with visible text outside differently scaled JPEG draws, shared image references, and separate fixtures for a masked PNG and a true synthetic CMYK JPEG. Before release, choose a separately approved lossless/decoded-image path for supported filters, correctly composite masks and honor PDF colorspaces/Decode transforms, test inline/annotation handling and actual browser decoding independently, bound parsing/worker lifecycle, establish the final output and partial-results contract, and verify supported routes only after review. Keep PT-ADV-016 open until those gates are resolved.
