# PT-ADV-016: byte-exact embedded JPEG feasibility

The initial probe was internal. The first public JPEG-only workflow is described below; neither scope changes the existing PDF to JPG/PNG page renderer. PDF-to-image rendering rasterizes full page appearances; this probe examines existing image resource streams and never renders pixels from page content.

## Supported by the original probe

- Existing in-app MIT-licensed pdf-lib parser and JPEG header reader; no new package, remote service, upload, WASM or MuPDF licensing change. The separate PT-SP-004 MuPDF/AGPL findings are not approval to add it to this application.
- Direct 8-bit DeviceRGB or DeviceGray DCT JPEG Image XObjects reached through page or nested Form resources. Exact original compressed JPEG bytes are returned. Header dimensions and components must agree with the PDF declarations. The standard synthetic JPEG fixture has asymmetric corner colors so a rendered page, rotation, scaling or replacement stream cannot pass byte equality.
- Repeat draws, repeated references in different pages, and nested reuse of an image object produce one output. Independent image objects remain independent even if their encoded bytes match. Names use the filename sanitizer and fixed-width deterministic image-object indices; the recorded first page means resource reachability, not confirmed paint or coordinates.
- Input and result byte limits, page/image count, resource walk and form depth limits, and per-image pixel limits apply; explicit cancellation is checked before parsing and between traversed objects. pdf-lib still parses the input before walking resources. Its parser budget and worker/timebox requirements need separate browser validation before shipping.

## Deliberate limits of the original probe

Alpha and color-key masks, stencil masks, DeviceCMYK/ICC/indexed/custom colorspaces, PDF-level Decode/DecodeParms transforms, external references, non-DCT or chained filters, and invalid headers are not converted. Encountered Image XObjects in those classes are counted by reason, not silently flattened or replaced. Inline/annotation images are not inventoried. Unused resource entries can be encountered; this is not a paint-operation census. No ZIP or download flow is exposed. Header checks and byte equality are not a general entropy decode or antivirus guarantee.

Unit tests synthesize a PDF with visible text outside differently scaled JPEG draws, shared image references, and separate fixtures for a masked PNG and a true synthetic CMYK JPEG. Before release, choose a separately approved lossless/decoded-image path for supported filters, correctly composite masks and honor PDF colorspaces/Decode transforms, test inline/annotation handling and actual browser decoding independently, bound parsing/worker lifecycle, establish the final output and partial-results contract, and verify supported routes only after review. Keep PT-ADV-016 open until those gates are resolved.

## First supported public workflow

**Extract Original Images** (/extract-images/) uses this same resource scanner to copy
supported unmasked 8-bit RGB or grayscale baseline/progressive JPEG streams without
re-encoding or resizing. It decodes supported streams one at a time for readability
and dimension checks, closes each bitmap and never renders the PDF page. Output includes
individual JPEGs and a verified stored ZIP, or an explicit no-download result if none
are supported. The browser reopens the ZIP and validates member names, counts, CRCs
and exact bytes. Both page and nested Form XObject resource dictionaries are scanned.
The result is a resource inventory, not a reconstruction of what was painted; an
original may include metadata or image content never visible on the page. Unreferenced
content, inline images and annotation appearance images are not scanned.

The supported slice maintains the 50 MiB / 300-page input limit, checks at most 300
unique image objects and 10,000 resource references, limits form nesting to 24 and
individual decode size to 16 million pixels (64 million across checks), and bounds exact output to 25 MiB JPEGs
and 26 MiB ZIP. Repeated references to one image object are saved once; distinct
objects with identical bytes remain separate. Masked, externally stored, CMYK/other
color spaces, PDF decode overrides or unsupported filters, and unreadable images are
reported as skipped. An encrypted or over-budget result is refused. No promise is
made for other image types, mask composition, or preserving rendered page appearance.
Use PDF to JPG/PNG for whole-page rendering. Broader format/mask acceptance remains
tracked separately in #205.

## Non-JPEG acceptance baseline

The synthetic browser corpus in `app/e2e/embeddedImageScope.spec.ts` paints
asymmetric 2×2 FlateDecode RGB and grayscale images, an RGB image with a real
8-bit grayscale soft mask, and a DeviceCMYK image. It also draws a single image
object repeatedly across both pages and uses two independent JPEG objects with
identical bytes. The browser test requires separate skipped-reason counts:
ordinary FlateDecode images are skipped as unsupported filters, the masked
image as a mask, and DeviceCMYK as an unsupported color space. A non-JPEG-only
document offers no download. In the mixed case only the two JPEGs appear in the
ZIP; repeated references do not create more entries, skipped objects can leave
numbering gaps, and contents match the original JPEG bytes.

The narrow next candidate is **lossless PNG export of decoded samples**, not
original PNG recovery, for direct 8-bit DeviceRGB and DeviceGray Image XObjects
using one FlateDecode filter with no predictor, Decode override, mask or
external stream. The synthetic expected samples are checked independently
before proposing this scope. No non-JPEG exporter is enabled by this change.
Before exposing one, prove browser bounds on decompressed byte length and
memory, cancellation, correct PNG dimensions and pixel samples, mixed-format
ZIP verification, and parity with the existing byte-exact JPEG path. A soft
mask must remain skipped rather than returning misleading opaque pixels, and
DeviceCMYK must remain skipped rather than receiving an unverified RGB
conversion. Keep #205 open for those constraints and broader acceptance.

To reproduce from the repository root, build the app, capture the browser
fixtures, and run the independent readback with PyMuPDF and Pillow installed in
a separate Python environment. Neither package is an application dependency.

```sh
(cd app && npm run build && npx playwright test e2e/embeddedImageScope.spec.ts --output ../browser-output)
python scripts/verify-embedded-image-scope.py browser-output
```

## Unwired Flate PNG feasibility

The isolated helper accepts only a single FlateDecode image stream with 8-bit DeviceRGB or DeviceGray samples and a minimal image dictionary. It rejects masks, filters declared as arrays, decode parameters (including predictors), color transforms, external sources and extra dictionary entries. It checks declared dimensions before allocation (2 million pixels, 8 MiB compressed input per object), bounds retained decompressed bytes to the declared sample length, and requires that exact length before producing a lossless PNG. It returns new PNG bytes, not original bytes or page-rendered pixels. It does not change the public JPEG-only extractor.

Node tests read PNG scanlines independently via zlib from both RGB and grayscale synthetic PDFs saved and reparsed through pdf-lib. A local Chromium harness also downloaded the RGB PNG, and Pillow independently checked the dimensions, CRCs and every pixel. Future integration still needs aggregate document/ZIP budgets, worker and cancellation acceptance, capability gating, mixed-format naming and parity, and native browser/device verification.

The draft also exercises a separate batch helper for already enumerated candidate objects. It refuses more than 64 candidates before decoding, charges at most 16 MiB each of encoded input and declared PNG scanline bytes across attempts (including failed decodes), and retains at most 12 MiB of completed PNG bytes. Budget refusal or cancellation does not return a partial batch. Repeated references to the same parsed stream are decoded once; independent streams with identical bytes remain separate. This does not bound the PDF parser, cap a final ZIP, or measure actual browser memory. The public workflow remains unchanged.

One mixed synthetic PDF now provides a byte-exact JPEG and decoded RGB PNG to the existing ZIP writer in tests. It checks stable names, order, uncompressed storage and CRC validation when reopened. Independent Python ZIP/Pillow readback checks every PNG pixel and compares the JPEG with the original fixture bytes. This is packaging evidence, not a released mixed scanner, aggregate ZIP-limit proof, or a native device test.

## Combined mixed archive candidate

The opt-in module `mixedEmbeddedImageCandidate.ts` reuses one existing resource walk.
It counts unique Image XObjects (up to 64), dispatches only declared single
FlateDecode streams to the bounded PNG batch, and preserves the exact JPEG
validation path for other candidates. Neither the public JPEG-only workflow
nor any route imports the combined module. In the combined ZIP, the
extensions identify copied JPEG bytes versus newly encoded lossless RGB or
grayscale sample pixels. The names and order retain the original encounter
index; repeated references collapse, independent identical objects do not,
and refused objects can leave gaps.

The final stored ZIP has a 16 MiB ceiling including headers and directory.
Dimension, count or output budget overflow returns no partial archive, and a
cancelled operation does not expose a late result. These are candidate and
output bounds, not a pre-parse memory or decompressor guarantee. Masked,
transformed and other unsupported Flate sources remain skipped. Native
browser/device validation and release approval remain separate.

In `app/`, set `PDF_FLATE_RECEIPT_DIR` to an existing directory and run
`npx vitest run src/__tests__/mixedEmbeddedImageCandidate.test.ts` to retain
the synthetic input and mixed ZIP for an independent readback. The four-entry
archive has an exact copied JPEG, an RGB PNG, a distinct duplicate RGB image,
and a grayscale PNG. The test verifies per-entry CRC and every PNG sample,
then forces a one-byte-below refusal and retries at the exact limit.
