# PDF/X inventory follow-up: inherited versus declared page boxes (#398)

**Specialist research only; defer release.** Existing [PT-PDFX evaluation](../pt-pdfx-eval/README.md) already documents the PDF/X-4 complete-exchange candidate profile and three fixtures covering output intents, ICC header mismatch, mixed RGB/gray/CMYK/spot/image declarations, and box nesting. It explicitly requires independent standards preflight before any compliance claim. This separate follow-up adds the missing inherited-box distinction; it is not a new parser, converter or certification tool.

## New observed evidence

Prior `inventory.py` iterates `reader.pages` and uses dictionary membership to label a present key as explicit. That is valid for its three **non-inherited** fixtures only. The new fixtures have a raw MediaBox at the parent Pages node and no MediaBox in the child Page dictionary. After pypdf's `reader.pages` access, both MediaBox and inherited CropBox can appear in the flattened Page object. Membership is therefore not a reliable general test of declaration origin.

Two internally authored, one-page PDFs were created with ordinary inert RGB rectangles and no arbitrary input:

| Fixture | Raw page-tree origin | Effective value (PDF bottom-origin points) | Color/output intent inventory |
| --- | --- | --- | --- |
| inherited_crop | Media, Crop inherited; Trim explicitly declared; Bleed/Art absent | Media 0,0,612,792; Crop 20,30,580,760; Trim 30,40,570,750; default Bleed/Art = Crop | /GTS_PDFX intent declared with no embedded ICC, synthetic unapproved condition; DeviceCMYK resource declared but not selected by the known content; RGB paint only |
| explicit_crop | Media inherited; Crop explicitly declared; Trim/Bleed/Art absent | Media 0,0,612,792; Crop 10,20,600,770; default Trim/Bleed/Art = Crop | Output intent absent; same unselected DeviceCMYK declaration, RGB paint only |

Fixed simple page-tree source was inspected **before** invoking flattened reader.pages. Independent MuPDF 1.26.6 raw xref lookups confirmed explicit/inherited/absent origin, catalog intent and missing destination profile, resource and actual known paint declarations; effective geometry matched across five page boxes on both pages after conversion from MuPDF top-origin coordinates (these fixtures have zero rotation and zero-origin MediaBox). Nonblank rendered rasters were recorded. SHA-256 source unchanged after inspection. The inventory never writes to the opened source. Only synthetic-generated inputs, no document upload, route or engine integration.

Do not infer that the default Trim/Bleed/Art is a printer-approved geometry, that changing a box creates real bleed, that a declared color is used, or that RGB paint/default color is valid for an output condition. No spot-channel preservation, ICC transformation, color conversion, separation, preflight or certification has been evaluated.

## Reproduce

From repository root, pre-existing Python with pypdf 6.21.4 and PyMuPDF 1.26.6:

```sh
out="$(mktemp -d)"
python3 -B spike/pt-pdfx-inheritance-398/probe.py "$out"
rm -r "$out"
```

Only the test code and observed aggregate report committed. The program generates its own fixed known inputs and accepts no source document path. Output/source hashes refer to the observed local version set. This flat one-level page-tree fixture proof is not generalized bounded traversal for arbitrary documents, and the old main prototype has not been changed.

## Remaining gate

Production inventory needs separately reviewed finite traversal and consistent coordinate semantics (multi-level parents, malformed/cyclic trees, rotations/nonzero origin, missing mandatory and invalid/out-of-range boxes, default classification), bounded ICC/profile stream and resources, distinguishing declarations from actual selected/painted resources through all relevant objects, explicit unknown/incomplete coverage, and independent browser/native readback. The pre-existing PDF/X-4 profile and printer-specific output condition remain unverified. Only a licensed independent standards preflight and representative conforming/violating print corpus can support any eventual print-ready/compliance claim. Keep #398 open; no print editing, backend or release.
