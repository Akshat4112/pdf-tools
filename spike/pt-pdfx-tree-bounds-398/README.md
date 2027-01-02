# Synthetic multi-level page-tree inventory (#398)

This supplements [the PDF/X profile evaluation](../pt-pdfx-eval/README.md) and [the one-level inheritance probe](../pt-pdfx-inheritance-398/README.md). It is an offline, fixture-only geometry probe, not standards preflight or a production browser parser.

Generate two in-memory PDFs with the same four-node leaf-to-root chain, a nonzero MediaBox origin, nested CropBox declarations, a rotated leaf and a nearest-ancestor/explicit-leaf override. The raw pypdf parent chain is inspected before accessing flattened pages. The fixture accepts only direct numeric box arrays with positive area and CropBox within MediaBox, and explicit local TrimBox/BleedBox/ArtBox within crop. Its bounded policy refuses cycles, missing parent before the catalog root, excessive depth, reversed or out-of-media crop boxes, and a 45-degree rotation. Refusal is a conservative probe limit, not a normative finding of nonconformance.

Independent PyMuPDF readback validates explicit source dictionaries, effective MediaBox, rotation and displayed page extent (250 × 160 for rotated and 150 × 240 for overridden). Fixture-specific assertions independently encode the expected ancestor/source identity and box fallback values.

## Reproduce

From this directory, in an isolated offline evaluation environment with Python, pypdf 6.21.4 and PyMuPDF 1.26.6 already installed:

```sh
python probe.py > /tmp/pt-pdfx-tree-bounds-398.json
diff -u report.json /tmp/pt-pdfx-tree-bounds-398.json
```

All inputs are authored in the probe, no real documents or fixture binary committed. The JSON is an observed receipt of two positive cases and six bounded refusals; hashes are writer-version dependent.

No comprehensive page-tree traversal, arbitrary-document safety, ICC/profile validation, new color inventory, marks or color conversion implemented. The prior color/output-intent receipt remains separate. No independent dedicated PDF/X standards preflight was conducted; PDF/A validation is not a substitute. Keep #398 open for its independent preflight/product decision; do not make a print-ready claim.
