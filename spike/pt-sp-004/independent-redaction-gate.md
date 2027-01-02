# PT-ADV-011 / PT-ADV-012 — Independent fixed-fixture redaction evidence (research only)

**BLOCKED for product release.** There is no approved maintained redaction engine for the current browser app. Keep #200 and #198 open and disabled. This note and accompanying fixed synthetic test neither accept real documents nor connect a redaction writer to any app route. Pending marks are not applied redaction. An opaque overlay, drawing, crop, visual annotation, output password, or copy with old revisions is not proof of content removal.

## Prior evidence and engine gate

The [historical PT-SP-004 report](report.json) evaluated MuPDF.js 1.28.1 and detected the AGPL-3.0-or-later license blocker; its raw-byte-only redaction absence check does not establish decoded-object irrecoverability. Its suggestion to explore overlay-based redaction is **not a valid redaction implementation**. The Dec 8 #200 raster proof rebuilt a new image-only PDF on restricted synthetic inputs; it was not a general searchable/vector-preserving engine approval. The existing [#198 review demo](../../docs/tools/PT-ADV-012-redaction-review-prototype.md) always refuses export.

This follow-up evaluates the locally available maintained **PyMuPDF 1.26.6** API only on a fixed invented test fixture. It is not a browser-compatible deployment proposal. The upstream [redaction reference](https://pymupdf.readthedocs.io/en/latest/classes/page/redaction.html) describes physical content removal with suitable garbage collection, and warns that images referenced elsewhere may survive. [Official licensing](https://pymupdf.io/licensing) describes AGPL and commercial options. The project's permissive dependency policy and owner/legal review still gate any production engine. No production dependency, licensed package distribution or commercial request is included. This is technical feasibility, not legal clearance; relevant engine producer attribution is retained in the test candidate.

## Independent verification results

The fixed two-page input has invented target text, a uniquely patterned RGB image inside a marked region, separate public text/image controls, Info/XMP/attachment/hidden-note sentinels, and an actual earlier incremental revision with a distinct marker. No private file or arbitrary filename is accepted by the script. Its narrow candidate evaluates the maintained engine's explicit redaction operation on the two known rectangles, known synthetic hidden channels and a fresh full save to a separate file. It retains unrelated content and the engine producer.

Observed 2026-12-28 (Python 3.12.16, PyMuPDF 1.26.6, pypdf 6.21.4, Pillow 13.0.0, Poppler text 25.03.0 / raster 26.05.0). See [actual aggregate report](independent-redaction-gate-report.json).

| Candidate / negative control | Observed result |
| --- | --- |
| Maintained engine fixed synthetic fresh candidate | All **11** independent checks passed. Target markers absent from raw and independently decoded current xref object streams/string objects; target image's exact decoded payload absent; unrelated image's exact decoded payload present. Original unchanged, 2 pages, one current revision/no prior xref, known current hidden channels clear, producer retained. Poppler extraction excludes selected target, preserves two unrelated text controls. Every pixel outside review rectangles (+2px boundary tolerance) unchanged, marked interior opaque black, second-page raster identical. |
| Opaque overlay only | Rejected: raster looks correct but selected text, original image and multiple hidden sentinels remain recoverable. |
| Incomplete metadata update | Rejected even when visuals and text pass: updating only producer preserves the inherited title sentinel. |
| Fresh save without garbage collection | Rejected even when extracted text and visuals pass: selected image and old decoded orphan object streams still recoverable. |
| Applied marks saved incrementally | Rejected: previous revisions and all six seeded sentinels remained; extraction/visual checks alone would have passed. |
| Unapproved or malformed fixture bytes / output overwrite | Exact frozen fixture identity rejects five other inputs (malformed, changed, rotated, encrypted, form); original overwrite and external CLI input argument refused. This is a fixed-fixture admission gate, **not generic PDF parser/refusal qualification**. |

The independent verifier uses a strict pypdf parse of current xref entries, object streams and decoded stream/string/object payloads (with refusal on decode failure), raw variants of known sentinels, exact image bytes, revision indicators, current hidden-channel readings, Poppler text extraction and independent rendering. The source positive control confirms all six known sentinels and both image payloads were actually present before removal. Some valid historical incremental xref subsections produced pypdf correction warnings on the fixed source/negative controls. This does not certify that the reader discovers all concealed data or that absence of known sentinels proves arbitrary source confidentiality. The script generates and removes all local synthetic PDF artifacts; only aggregate evidence is checked in.

## Run locally

Use an already permitted local research environment with the measured reader versions and Poppler tools. No new runtime or CI installation of an unapproved production engine is introduced.

```sh
python spike/pt-sp-004/independent-redaction-gate.py
```

This command accepts no input-file arguments. It performs fixed fixture evaluation only, exits unsuccessfully if the candidate fails its known checks or any negative control unexpectedly passes, and retains no documents or candidate files in the repository. Do not copy this harness into a user-facing workflow.

## Release blockers

- Explicit owner approval of maintained engine, version, licenses, distribution model and supply chain. No overlay, custom PDF syntax replacement, or image-only substitute may be described as permanent general redaction.
- Actual conservative input admission and independently verified geometry for mixed/rotated/cropped pages, overprinting/transparency, shared image/XObject references, hidden/selectable/OCR text, annotations/forms/actions/layers, attachments, alternative streams and incremental history; refuse any unsupported or unverified case. A repeated target outside selected marks remains outside the scope: require explicit handling rather than pretending a selection makes it disappear everywhere.
- Verify all intended removals against independent extraction, decoded streams, image objects, raster, current and prior history/attachments/metadata and unrelated-content controls. The exact fixed-fixture test is not a universal proof or legal/security certification.
- Actual user-mediated mark review, separate confirmation and cancellation, source preservation, verification receipt bound to exact source/marks/output and no offered download on any verification/refusal failure. Existing UI must remain refusal-only until the approved engine is connected and independently validated.
- Qualified browser/device/accessibility/privacy lifecycle and R3 acceptance. #390 covers standalone hidden-data inventory/removal separately; this note covers **redaction-dependent** fixture evidence only.

## 2027-01-02: shared, nonvisible image XObject refusal

Reviewed main `9abd3f03393a15213236495854e7a239563bcc7b`. The previous
report covered a target image used once; all four original negatives and
the positive fixture were repeated on the same installed tools listed above.
Every original check and reported value matched the archived receipt and
the unmodified-main rerun. The new bounded source uses exactly the same
synthetic target image on page 1, but references its **same indirect
XObject** in page 2 content entirely outside the 400×300 pt MediaBox.
The pypdf reference graph and exact decoded byte fingerprint confirm both
source references. Independent Poppler page-2 raster and full extraction
are byte-identical to the ordinary source; the second occurrence is not
visible within that page.

The same locally installed maintained-engine research call applies both
known page-1 rectangles and makes a separate full garbage-collected save.
It is **not** accepted for export. The independent verifier finds:

- All six known text/metadata/history/attachment/note sentinel checks clear,
  all expected text controls remain, the single-revision/producer/page
  checks pass and ordinary current attachments/XMP/annotations are absent.
- All rendered controls pass, including opaque marked regions and exact
  unmarked pixels; page 2 remains visually unchanged.
- Nevertheless pypdf independently decodes the target image's exact
  original bytes through the retained page-2 image reference. The
  `removed_image_bytes_absent` check alone fails, so the overall output
  fails despite 10 of 11 checks passing.

[Aggregate local receipt](independent-redaction-shared-xobject-report.json)
contains only invented marker/check metadata. The test removes its
temporary PDFs and still refuses external CLI arguments, unknown fixture
bytes and overwrite. The historical report is unchanged. Existing xref
correction and fontconfig-cache warnings were observed; every assertion
completed. No new engine/CI dependency, user documents, redaction output
distribution, app path or native qualification.

**Disposition:** a redaction-dependent output must be withheld whenever
target bytes remain in other references or hidden objects. Visual success,
scrubbed metadata and a fresh save alone are insufficient. For #200/#198,
a future approved implementation must identify shared references and
independently verify the reviewed scope, or refuse the exact input/output;
it must not silently redact unrelated visible occurrences. This case is
not a generic image/XObject graph validator, proof of removal for cropped or
alternative streams, or a proposed universal sanitization method. The
review prototype must remain refusal-only and both issue gates remain open.
