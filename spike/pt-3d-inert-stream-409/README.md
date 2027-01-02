# Inert embedded 3D declarations (#409)

The [geospatial and 3D evaluation](../pt-geospatial-3d-eval/README.md) independently covered a fixed geospatial rectangle using GDAL and an annotation without an embedded model. This separate offline spike extends only the 3D dictionary-inventory boundary; it is not a continuation of coordinate measurement.

Generate six one-page PDFs in memory: declared U3D, declared PRC, missing model, unknown subtype, non-stream model reference, and an activation dictionary declaration. U3D/PRC labels are authored metadata only. Every stream payload is deliberately invalid fictional placeholder text, not model geometry or an executable script.

The pypdf reader examines the known synthetic page annotation and referenced stream dictionaries. It does not call `get_data()` or any 3D decoder; the underlying PDF parser may read serialized bytes. Independent PyMuPDF checks raw xref links, subtype, stream presence and activation/action dictionary keys; no page/annotation load, rendering, stream decompression API, activation, script execution or network call. All six cases explicitly refuse 3D review. The inventory never declares the embedded contents safe or valid based on their label.

## Reproduce

From this directory with Python, pypdf 6.21.4 and PyMuPDF 1.26.6 already installed:

```sh
python probe.py > /tmp/pt-3d-inert-stream-409.json
diff -u report.json /tmp/pt-3d-inert-stream-409.json
```

The report is an observed synthetic-only receipt. No actual 3D model or rights-uncleared document is needed. This is not a generic untrusted-PDF security scanner, valid U3D/PRC decoding, measurement validation, interactive review or production implementation. Keep the existing separate geospatial qualification and the unresolved valid-model and product decision gates. No new dependency or public feature added.
