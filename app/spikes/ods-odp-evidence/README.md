# ODS / ODP shipping-gate follow-up (#226, #227)

**Hold R4, no routes.** The completed evaluation ticket #217 (PT-CONV-010) explicitly deferred shipping every format, as documented in [the prior evaluation](../../../docs/spikes/PT-CONV-010-011-format-admission.md). The existing adapter recognizes exact literal stored ZIP skeletons, not arbitrary OpenDocument inputs. It does not preserve spreadsheet/slide layout. This follow-up reuses the unchanged existing experimental code at main 83628e308f60316338d44ab9a5e3bfe232feded6; no parser, browser dependency, route or arbitrary input is introduced. No approved general local parser/rendering engine identified in that base.

## What was observed

| Fixture | Independent source observation | Independent output observation | Explicit decision |
| --- | --- | --- | --- |
| ODS | One stored exact fixture sheet, 24 rows × 3 string cells = 72 cells; padded count and code values are **strings**, not recalculated numeric cells | 24 exact selectable text lines in one newly typeset 612×792 pt PDF, all left aligned; literal pipe delimiters, leading zeros retained | Text-list only. No range/sheet selector, printed cell/table geometry, repeated headings, fit/print/pagination, formulas/charts or cached numeric value handling. |
| ODP | Three source slide declarations, each with a separate 10×3 cm frame containing text | Seven exact text lines in **one** newly typeset 612×792 pt PDF, all left aligned. No preserved frame geometry | **Fails required one-page-per-slide and faithful rendering criteria**. Do not market as slides-to-PDF; defer. |

The prior positive specimens had only two ODS rows and two ODP slides. The larger ODS sample demonstrates literal string order and leading zeros, not formula or numeric semantics. The ODP 3-to-1 page count is deliberate negative evidence, not a bug fixed by this draft. Nine benign refusal variants passed: ODS numeric cell, formula declaration (not evaluated), repeated cell, second sheet, 25th row; ODP shifted frame, second frame, shape and notes. No scripts, real external resources or arbitrary user input. The controlled JS fetch mock recorded zero attempts; this is only an in-process fixture check, not OS-wide network/browser privacy certification.

Both PDFs reopened in PyMuPDF with exact expected lines, dimensions, 12pt fonts, margins, no links/annotations/widgets/images/embedded files and nonblank raster. Poppler independently extracted exact expected lines; native qpdf 12.4.4 syntax checks returned zero. Python ZIP/XML confirmed exact generated source package/mime/cell/slide/frame structure; it is not normative ODF conformance testing. The aggregate receipt records observed hashes and pixels, not cross-platform deterministic metadata or fidelity to an independently rendered source.

## Reproduce

Existing locked app deps and Node 24.24.0, pre-existing native qpdf 12.4.4, PyMuPDF 1.26.6 and Poppler. Run only on fixed authored fixture inputs; specify a new disposable local output directory, never a user document:

```sh
out="$(mktemp -d)"
node app/spikes/ods-odp-evidence/probe.mjs "$out"
python3 -B app/spikes/ods-odp-evidence/verify.py "$out" /reviewed/local/qpdf
rm -r "$out"
```

Only harness code and receipt committed. The original 14-test format suite is unchanged. No expanded parser or arbitrary file safety claim.

## Remaining ship gates

ODS needs a reviewed and licensed local parser for actual exporter packages, explicit selection and safe typed/cached display policy, real cell/layout/width/height/table pagination and repeated headers, independently verified output, and clear exclusions for formulas/charts. ODP needs an independently validated actual renderer with slide size/order, exactly one output page per selected slide, images, fonts, supported shape geometry and clear treatment/refusal of notes, animations and unsupported effects. Both need remaining R4 and product-policy approval, bounded resource handling, browser-independent output/limits and native device/accessibility acceptance. Keep both issues open.
