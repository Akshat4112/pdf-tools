# #398 — PDF/X print-production feasibility

**Decision (2026-12-23): defer PDF/X conformance or print-production editing.** Recommend exploration only of a separately labelled read-only print metadata inventory, contingent on completing safe browser parsing and independent acceptance. No application route, dependency, conversion or public compliance claim is introduced.

## Candidate profile and boundaries

Start with a fixed **PDF/X-4 (ISO 15930-7:2010)** complete-exchange profile rather than trying to certify every print standard, partially referenced profiles or PDF/X-6. See the [PDF Association ISO 15930 index](https://pdfa.org/resource/iso-15930-pdfx/) and [technical requirements](https://pdfa.org/technical-side-and-requirements-of-pdfx). Unlike PDF/A, PDF/X specifies controlled print exchange; an archival validator cannot substitute. PDF/X-4 includes color-managed workflows and transparency, requiring the applicable profile and a printer-approved output condition. Its full normative and independent preflight rule set has **not** been implemented. Never infer conformance from an Info/XMP string, /GTS_PDFX dictionary or whether ordinary viewers open/render a file.

A first read-only report can expose:
- Catalog-declared output intents and embedded ICC profile metadata (identifier, declared channel count, header signature, missing/unsupported profile). Do not substitute default sRGB for a press profile.
- Media/Crop/Trim/Bleed/Art boxes in PDF points, distinguishing explicit/inherited/default/absent geometry and flagging unexpected nesting rather than modifying it.
- Declared color resources and observed paint operators separately, including DeviceGray, DeviceRGB, DeviceCMYK, ICCBased, Separation/DeviceN, images and nested forms. An uninspected pattern, shading, transparency, inline image, layer or form must yield an incomplete/unknown diagnostic, not certify the document. The test implementation intentionally observes only a narrow synthetic subset, with no arbitrary document input option.

Adobe's [preflight analysis](https://helpx.adobe.com/uk/acrobat/desktop/print-documents/preflight-pdfs-for-print-production/analyzing-documents-preflight-tool-acrobat.html) and [output intent discussion](https://helpx.adobe.com/acrobat/desktop/print-documents/manage-color-and-print-quality/output-intents-pdfs-acrobat-pro.html?linkId=100000437634899) distinguish metadata from profile-specific print checks (fonts, image resolution, color, transparency, ink); all need review for this candidate.

## Executed independent synthetic checks

The Python probe generated three one-page, fixed fixtures with pypdf and a Pillow-created 588-byte sRGB test ICC stream (not a printer-approved profile). It made a read-only pypdf 6.21.4 inventory, then verified raw explicit box dictionaries, intent/ICC references and bytes, known content operators, nested form and embedded image declarations with PyMuPDF 1.26.6. Source content hashes remain unchanged. A Node probe with the app's existing pdf-lib 1.17.1 independently matched all three fixtures' explicit boxes, intent/ICC headers, channel declarations and named spot resource to the Python reference. This establishes that the existing dependency can inspect the selected metadata locally, not that it can tokenize all print content or verify PDF/X.

| Fixture | Observed findings | Outcome |
| --- | --- | --- |
| Mixed | Explicit crop/bleed/trim; ICC header RGB with 3 declared channels; direct RGB and gray, CMYK inside a Form, Separation spot, RGB image. | Inventory independently matched; no conformance test. |
| Missing | Only MediaBox present, RGB paint, no output intent. | Missing intent reported, missing box keys retained rather than inventing values. |
| Misleading | Metadata claims PDF/X-4; declared ICC /N=4 conflicts with RGB header; explicit TrimBox exceeds BleedBox. | Both discrepancies reported, declaration not trusted. |

The render-only Ghostscript 10.05.1 inkcov diagnostic returned CMYK OK for all three including missing and misleading. Its identical coverage for mixed and misleading demonstrates why rendering or ink coverage does not replace print-standard validation. No new Ghostscript runtime is proposed or redistributed. Likewise [veraPDF's own validation scope](https://docs.verapdf.org/validation/) lists PDF/A and PDF/UA-family profiles, not PDF/X conformance. The report distinguishes **no observed issue** from **conformance not evaluated** for every fixture. Actual PDF/X preflight (e.g. approved Acrobat Pro or callas profile on known-good and known-invalid reference files) is unavailable here; no equivalence claim.

## Reproduce

From repository root, lock-installed app dependencies (npm --prefix app ci), Python 3.12 with pypdf 6.21.4, PyMuPDF 1.26.6 and Pillow 13.0.0 (isolated test environment):

```sh
WORK=$(mktemp -d)
python3 -B spike/pt-pdfx-eval/inventory.py "$WORK" > "$WORK/inventory.json"
node spike/pt-pdfx-eval/pdf-lib-inspect.mjs app "$WORK" "$WORK/inventory.json" > "$WORK/pdf-lib.json"
# Optional desktop diagnostic only (not PDF/X validation)
for PDF in "$WORK"/synthetic-*.pdf; do
  gs -q -dSAFER -dBATCH -dNOPAUSE -sDEVICE=inkcov -o - "$PDF"
done
```

Assertions require the positive and negative observations, actual independent metadata checks across both parser families and immutable input hashes. The probes only read their named synthetic inputs; the prototype is not a robust general PDF parser or public tool. See report.json for executed results.

## Capability order and gates

1. **Inventory first**: use safe local read-only metadata traversal, finite stream/ICC/object recursion quotas, explicit/inherited/default boxes and warnings, scoped color-operator tracing across forms, fonts, shadings, patterns, inline images, optional content, transparency and DeviceN. Current probe detects only the tested content and deliberately has no public path, user-file intake or full coverage.
2. **Bleed/trim geometry before marks**: printer profile decides widths, origins and clipping. Preview exact raw and effective boxes, distinguish geometry updates from real artwork outside trim, refuse unsupported encrypted/signed/interactive cases; do not assume extending a box creates bleed.
3. **Marks and separations**: depend on layout, registration and spot-channel preservation; independent preflight and separations comparison required before writing. Preview is not an output promise.
4. **Color conversions**: require approved ICC profiles, explicit destination/transparency/overprint/tint policies, source-vs-output color and separation comparisons, license/security approval of any engine. No automatic RGB→CMYK, profile substitution or flattening. Do not use archive conversion (#240) as a print check.
5. For actual PDF/X approval, secure a licensed/authorized independent local preflight profile and representative conforming/violating print corpus. Include embedded fonts, image resolution, transparency/overprint, spot/DeviceN, hidden/optional layers, box relationships, output-intent/color profile and metadata constraints, malformed and encrypted refusal. Review false positives/negatives against independent profile, physical browser limits, native save and exact release canary. Until that is available, a future read-only UI may only say what it observed, not print-ready or PDF/X compliant.

The documented profile, read-only inventory and negative cases advance #398 evaluation. Independent **standards preflight** and printer-specific capability review remain unavailable, so no release or automatic issue closure.
