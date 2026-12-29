# Shipping-gate follow-up: RTF / ODT (#223, #224)

Hold R4, no routes. PT-CONV-010 (#217) was closed as evaluation completed, **not** approval to ship. Its existing plan and exact literal grammar are documented in [PT-CONV-010-011](../../../docs/spikes/PT-CONV-010-011-format-admission.md). The earlier single-page fixture tests and browser evidence do not qualify a safe general parser; their publish/defer decision expressly remains defer. This follow-up does not alter those modules, introduce dependencies, run a separate unapproved parser or accept arbitrary input.

## New bounded evidence

Reused existing literal RTF/ODT adapters, pdf-lib, zip.js and fixed ZIP generator in main 83628e308f60316338d44ab9a5e3bfe232feded6. Both new self-authored source fixtures have 24 identical plain ASCII paragraphs. Each yields two newly typeset US Letter pages (32/16 lines), not two source-defined pages. Independent PyMuPDF confirms exact normalized text, baseline geometry within physical margins, 12pt fonts, nonblank raster, no links, annotations, images, widgets or embedded files; rendered page samples equal across the two observed outputs. Independent Poppler extracts exact normalized words; native qpdf 12.4.4 syntax 0 for each. The fixture RTF source bytes matched a separately constructed expectation; Python ZIP/XML reads only the known generated ODT and confirms stored entries/mime/paragraph values. This is not a normative ODF conformance or fidelity audit.

All 11 fixed benign refusal cases passed: RTF styling, Unicode control, different codepage, inert object declaration, paragraph 25; ODT styled element, list, table, paragraph 25, compressed package, and non-Latin glyph on rendering. Controlled JS fetch mock recorded zero attempts. No script, real external resource or arbitrary real input was executed or requested. This is not OS-wide network assurance or browser privacy testing.

## Reproduce

With existing locked dependencies installed (Node 24.24.0), pre-existing PyMuPDF 1.26.6 plus native qpdf 12.4.4 and Poppler. Use an empty disposable directory created specifically for the fixed fixture harness:

```sh
out="$(mktemp -d)"
node app/spikes/rtf-odt-evidence/probe.mjs "$out"
python3 -B app/spikes/rtf-odt-evidence/verify.py "$out" /reviewed/local/qpdf
rm -r "$out"
```

Only source code and aggregate observed receipt committed. The hashes describe the observed run, not cross-platform deterministic PDF metadata. No approved real RTF/ODF parser or full licensed browser renderer was located in this baseline. Existing archive adapter rejects compression and any source skeleton outside exact literal structures; real exporters commonly produce different valid structures. Do not equate its admitted plain snippets with supported real documents.

## Unmet ship criteria

- RTF #223: styling, broad Unicode/codepages and explicit handling of embedded objects, genuine exporter documents, source page and font fidelity. Keep object handling refused rather than silently omit.
- ODT #224: common real packages, styles, images, lists, tables, page breaks and font fallback; safe parser and rights approval before any route. Do not infer compression approval from stored ZIP.
- Both: R4 release and product-policy dependencies, independent representative source-format validation and browser readback, robust resource limits/cancellation, clear preview/disclosure and accessibility. No native device or production approval.

Keep both shipping issues open. This documents the narrow text-only feasibility boundary, not a feature launch.
