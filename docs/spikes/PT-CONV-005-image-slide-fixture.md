# PT-CONV-005 / #212: durable image-only slide package fixture

Research only, not a browser route or release. Label a future output **image-only
slides**: each visible PDF page is rasterized to one positioned picture. Text,
chart, vector and form objects are not separately editable. Fixed slide ratio
16:9 retains original visible proportions with margins rather than stretching.

## Material regression found

At 150 DPI a 432-point edge is exactly 900 pixels. The old planner first rounded
150/72 in floating point then multiplied, producing 900.0000000000001 and a
spurious 901-pixel ceiling. Multiply points by DPI before division and retain
Math.ceil without a tolerance: exact 900 is accepted at a 900-side/540000-pixel
budget, while a genuine fractional overage is still rejected.

## Reproduce locally

From the repository root, with the existing app dependencies installed and
Node, Python, PyMuPDF, Pillow, python-pptx and Poppler available:

    node --test spike/pt-conv-005/slide-image-plan.test.mjs app/spike/pt-conv-005/*.test.mjs
    python app/spike/pt-conv-005/verify-slide-image-fixture.py

The second command accepts no input PDF and generates only a fixed four-page
synthetic PDF in a disposable temporary directory. The source includes portrait,
landscape, square and 90-degree rotated offset-cropped pages. Poppler renders
visible boxes at 96 and 150 DPI. Existing Node plan, project-owned blank shell,
variable graph and stored ZIP packer create one- and four-slide decks; the four
slides are ordered 3,1,4,2. A one-byte-short output cap must fail, repeat bytes
must match. Independent python-pptx/ZIP/XML readback checks exact internal
relationship targets, CRC, media counts, one image/no editable text per slide,
exact original embedded PNGs, dimensions and centered geometry. MuPDF renders
the source independently: mean RGB difference <1 per channel and all five
colored marker bounds per image within 2 pixels.

If LibreOffice/soffice is installed, an isolated profile reopens each PPTX and
re-exports it as PDF. MuPDF verifies count, one image per page, no selectable
text, slide/picture geometry and all five colored marker bounds on each page
within 3 pixels. Otherwise the receipt explicitly marks Impress not run.

## Actual local run on exact parent modules plus fix

22/22 Node tests passed. Node 24.24.0, Poppler 26.05.0, PyMuPDF 1.26.6,
Pillow 13.0.0, python-pptx 1.0.2, LibreOfficeDev 26.8.0.0.alpha0
(2c87e51eeaa2b413ff4ae097b2705eea1995d8e5). 4/4 synthetic packages reopened,
all 10 slides and 50 colored markers passed independent checks. All four
decks reopened and re-exported in that local development build of Impress.
These are fixture/version-specific observations, not a stable PowerPoint
or general compatibility qualification.

| DPI | Selection | PPTX SHA-256 |
| --- | --- | --- |
| 96 | 3 | 5c0528a610f9ca457a97983fe2c83a1d2b5e4e0042aa54d3f51a3b8bae92a830 |
| 96 | 3,1,4,2 | bcb881758cb702a0c9505904eb2f431790e1733d177cb9f456d682630f5715fa |
| 150 | 3 | a3cc8ba5b8e8ce1ae2f1f7916e8b09b9480325c0015950f7c2c1eaf379e704ad |
| 150 | 3,1,4,2 | d28933471446b54651bfde1ec3d83bcd41bb0ed0e31b2a7cc0bb09e93c6883c9 |

Do not expect byte identities across different raster/ZIP reader versions.

## Prior evidence and remaining gates

[Issue #212](https://github.com/Akshat4112/pdf-tools/issues/212) records prior
independent browser fixture results: 12 real Chromium/Linux WebKit desktop and
phone-emulated downloads, prior Impress reopens and Microsoft Open XML SDK
3.3.0/Office2016 validation (12/12) and ECMA-376 XSD acceptance (104 parts).
These previous observations are not rerun or attributed to this new planner
revision. The committed fixture is a durable local package reproduction, not
PDF.js browser integration, device memory qualification, cancellation or
Microsoft PowerPoint no-repair testing.

PT-REL-004, PT-SP-006, PT-CORE-012 and release/privacy/device acceptance remain
gates. No app UI, upload, download, route, dependencies, release or deployment
changed. Keep #212 open pending product integration and acceptance. This
prototype alone does not establish safety for arbitrary user files.

## 2027-01-02: wrong selected-page order negative control

The previous package fixture verified four good decks using exact PNG bytes
and independent renderer/geometry checks. Add two negative controls at 96
and 150 DPI: swap the media members for source pages 4 and 2, which have
the **same** visible dimensions, in the generated order [3,1,4,2].
Each negative remains a valid stored ZIP with consistent CRC and internal
graph, same slide count and size, one image/no editable text in each slide,
and matching position and dimensions. Yet the independent check refuses
the different selected-image bytes, and decoded image comparison to the
independent MuPDF render of the intended source page also fails. This
distinguishes actual selected page identity and ordering from structural
validity alone.

The entire local fixture run passed on the same installed Node,
PyMuPDF/Pillow/python-pptx/Poppler and LibreOfficeDev versions above:
22/22 Node tests; 4/4 good packages, all ten slides and 50 marker checks,
four real local Impress reopen/re-export checks; all four positive hashes
match the December record exactly. Both same-geometry wrong-order packages
were correctly refused by both checks. The report is synthetic only; all
PDF/PNG/PPTX output bytes were temporary. This does not address the held
inverse-browser WebKit orientation #546/#596/#597 fault; no held paths,
browser behavior, package engines or routes were altered, and no
PowerPoint/native or release claim is made. Keep #212 open.
