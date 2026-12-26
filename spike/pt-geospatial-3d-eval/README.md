# #409 — Synthetic geospatial mapping and inert 3D declaration feasibility

**Research only; defer release.** There is no production tool, route, new dependency,
document intake, 3D model activation, remote lookup or upload in this probe.
The two specialist workflows must remain separate. Keep #409 open.

## A. Geospatial: what was exercised

The [PDF Association's corrections to ISO 32000-2 section 12.10](https://pdf-issues.pdfa.org/32000-2-2020/clause12.html)
describe correspondence between local points in a viewport unit square and geographic
latitude/longitude pairs in degrees for a geographic CRS. An EPSG identifier declares
the coordinate system; it is not a guarantee of geographic accuracy. Adobe also
distinguishes [coordinate lookup](https://helpx.adobe.com/hk_en/acrobat/desktop/edit-documents/geospatial-pdfs/find-locations.html)
from [distance and area measurements](https://helpx.adobe.com/hk_en/acrobat/desktop/edit-documents/geospatial-pdfs/calculate-distance-area.html).

The fixed synthetic PDF 2.0 fixture is an ordinary 240 × 180 point page with a black
rectangle (20, 40, 220, 140), a single indirect viewport, /GEO measure, four
unit-square control pairs, complete rectangular bounds and EPSG:4326 geographical
CRS. It is not a surveyed or real map; no data from an external mapping source is used.
The southwest/northeast coordinates are (latitude 0°, longitude 0°) and
(latitude 1°, longitude 2°). For this constructed axis-aligned rectangle only,
the test maps each point by normalized page location, checks the exact corners
and center (latitude 0.5°, longitude 1°), and refuses a point outside the viewport.
It separately computes one equatorial east-west WGS84 reference-ellipsoid arc
using the equatorial radius (6,378,137 m) and the two-degree longitude difference:
222,638.982 m. This is a known synthetic check, **not** an implementation of a general
geodesic algorithm, area calculation, transformation, navigation or engineering use.

pypdf 6.21.4 creates the fixture in memory and reopens it strictly. Independent
PyMuPDF 1.26.6 uses object references to check the stored viewport/measure/CRS and
control arrays against the known fixture definitions. For the ordinary positive
map, it additionally renders the page, checks the dimensions, and checks a
dark sample on the expected viewport line and white center sample. It does not
provide a GIS viewer's independent coordinate conversion or distance output.
The following negative fixtures deliberately differ in one property:

| Fixture/control | Observed test result |
| --- | --- |
| Complete rectangular control grid | Known corner/center and equatorial reference arc match |
| Outside viewport point | Refused |
| Inconsistent northeast latitude | Refused: inconsistent corner grid |
| Other geographic CRS EPSG:4258 | Refused: unsupported CRS |
| Missing viewport | No viewport; no coordinates |
| Duplicate viewport | Refused: ambiguous |
| Rotated page | Refused: unsupported orientation |

All input hashes were unchanged. This demonstrates fixed stored metadata and
a coordinate calculation in a known reference case; it is not conformance
validation or general support for georeferenced PDFs.

## B. 3D: independently inspect one negative declaration without activation

A separate deliberately incomplete synthetic PDF has only a /Subtype /3D
annotation and rectangle. It has **no embedded model**, activation dictionary,
scripts or actions. pypdf and PyMuPDF independently read the annotation subtype
and missing model/action keys. The latter uses the page's object reference
without loading, rendering or activating the annotated page. The only possible
test outcome is **3D declaration present, model absent, refused**; no model is
decoded, interpreted or displayed. This negative declaration is not a valid or
representative U3D/PRC review example and does not establish a safe 3D renderer.
The earlier experiment loading the annotated page elicited PyMuPDF's
unsupported-3D-appearance warnings; page loading is not required for this
inert metadata-only test and was removed. The final execution had no such warnings.

Before considering real review, qualify a separately maintained, licensed local
renderer for representative valid rights-cleared U3D/PRC examples with known
geometry/views and independent comparison. No document-provided script, action,
resource fetch or automatic activation; keep unknown structures inert; impose
model/resource/work/cancellation bounds, refusal, and browser/native qualification.
A declaration-only reader is not a substitute for review.

## Reproduce the executed probe

Execute in the separate Python test environment with pypdf==6.21.4 and
pymupdf==1.26.6 (the versions used by the earlier repository feasibility research):

```sh
python3 -B spike/pt-geospatial-3d-eval/probe.py
```

All inputs are project-generated in memory. The runner does not accept paths
or arbitrary source files, rejects disabled assertions, and does not emit any PDFs,
open URLs, modify inputs, or add application code/dependencies. report.json is
the observed JSON output from the exact runnable source (local execution only).
No hosted or native browser/device run is claimed.

## Remaining acceptance

- Geospatial: choose supported profile, CRS editions, provenance/accuracy semantics
  and independent GIS validator; handle multiple/nested viewports, cropped/rotated
  page geometry, control-point consistency, nonrectangular boundaries, projections,
  datum and unit conversions, bounds/uncertainty and reference distances. Verify
  with independently approved rights-cleared maps and known reference measurements;
  refuse unknown metadata instead of guessing. Browser mapping from rendered pixels,
  interactive region selection, privacy/lifecycle and physical-device verification
  remain separate.
- 3D: valid model fixtures, a maintained safe local engine, independent meaningful
  review of geometry/view/appearance, explicit inert default, and licensing/release
  acceptance remain outstanding.
- Do not market the probe as a measurement or 3D review tool. No public claims,
  production routes, engine additions, upload or permission changes.
