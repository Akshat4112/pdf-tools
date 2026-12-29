# PT-CONV-012 / #222: fixed fictional existing-text replacement

**Research only; blocked for product implementation.** The existing
[PT-SP-004 engine report](report.json) records an actual failed content-stream
replacement experiment and an annotation used as an editing proxy. Neither a
FreeText annotation nor a white-box overlay is actual replacement. The
historical report's broader verified-features list is not proof of existing-text
editing. The [#567 separate fixed redaction research](https://github.com/Akshat4112/pdf-tools/pull/567)
also distinguishes removed content from an overlay and records the existing
MuPDF.js AGPL-3.0-or-later policy blocker. No approved maintained text removal
and replacement engine exists in the current production browser dependency
list. The approved pdf-lib/fontkit overlay stack does not establish true text
replacement or licensed matching of arbitrary embedded fonts.

## Fixed fictional-only experiment

A locally installed PyMuPDF 1.26.6 (AGPL/commercial licensing; not approved for
browser distribution) evaluates a known authored two-page PDF, not generic
stream editing. The source has a single known upright standard Helvetica text
run at a known baseline/font size, nearby unrelated text, unrelated vector
rectangle, and a separate control page. Built-in source bytes must match
exactly before any parse. Only the known fixed ASCII three-digit token profile
at equal width is admitted. No external input path, arbitrary PDF, user
document, font program, template, reflow, multiline text, complex scripts or
matching unknown fonts. Do not copy this research harness into the app.

The local engine removes that single run using the maintained text-removal API
with unrelated graphics/images preserved, then inserts the known replacement
at the original baseline and standard font reference in a fresh fully rewritten
PDF. The independent reference is separately authored with the replacement
from the start. This is a fixed synthetic delete+write proof, not a general
existing-text parser/replacement or font reconstruction algorithm.

## Actual independent evidence

Run with the already available permitted local research environment:

    python spike/pt-sp-004/independent-existing-text-gate.py

Python 3.12, PyMuPDF 1.26.6, pypdf 6.21.4, Pillow 13.0.0, Poppler text
25.03.0 and raster 26.05.0. Nine independent checks passed: positive source
marker, removal from Poppler extraction plus independent pypdf decoded current
stream/text operators/raw marker, replacement and both unaffected texts, two
pages, exact first-page raster match to separately authored reference,
pixel changes confined to the known rectangle (2px boundary allowance),
byte-identical unrelated second-page raster, authored standard Helvetica
reference, and one current revision. Original bytes unchanged.

The actual overlay-only negative control produced **identical visual pixels**
to the authored replacement reference and passed the layout checks, but the
selected old text remained in the decoded contents and the extraction integrity
check failed; it was rejected. This is why visual similarity alone cannot prove
editing. Seven refusal cases include reflow/extra text, an unsupported glyph,
complex-script digits, no-op replacement, changed known source, separately
authored different font and malformed bytes. These are exact-fixture gates,
not general parser, encoding or font-admission tests.

Source SHA-256 `9521534566837b34edd6edc190851a53fbc5d235db03a89f35fa4d4e7d1a8e65`;
candidate SHA-256 `931e30d98c106f94d2e09bcd80f53f9f10e08dd81fe7678bdbb343a4c6ebdef6`.
Generated files are temporary and removed. These identities are environment-
specific; do not claim identical bytes across engine versions. The proof does
not certify all concealed data, content histories, shared/XObjects,
metadata/attachments or confidentiality; redaction is separately gated.

## Hold #222 until all gates pass

Approve a maintained engine and compatible license/distribution, version and
supply chain; review exact supported font subsets, licensed font reuse,
character-to-glyph and reading-order mapping, original text run geometry
(including rotation/crop), partial/shared runs, ligatures/kerning, complex scripts,
font fallback and reflow refusal. Independently validate removal and replacement
from decoded content and extraction, intended geometry, unaffected objects and
fresh output with no unintended prior revisions, on an authorized representative
corpus. Full hidden-data removal and redaction remain separate decisions.
Require explicit user review, source preservation, bounded cancellation/reset,
no external processing, browser/native/AT/privacy and PT-REL-004/PT-SP-004
acceptance. No route, backend, package dependency, public promise, release or
deployment added. Keep #222 open.
