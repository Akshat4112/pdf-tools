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

## Follow-up: independent GIS coordinate readback (December 28)

The original three-file [#541 candidate](https://github.com/Akshat4112/pdf-tools/pull/541), exact head `85e4856586cadb194b67cb462393858a9bebd64a`, passed the three generic hosted workflow families. Those workflows do not run the optional geospatial/3D Python probe. On main `83628e308f60316338d44ab9a5e3bfe232feded6`, all three original probe blob IDs matched that head. The existing original probe was re-executed locally at pypdf 6.21.4/PyMuPDF 1.26.6: positive and refusal results matched report.json (numeric JSON spelling normalized). The independent 3D declaration remained absent-model/refused, with no annotated page loading, decoding or activation. No changes were made to that test, original report, or production code.

The previous geo probe did not independently verify georeferencing via a GIS tool. This follow-up uses an already available **local test-only** GDAL 3.10.3 PDF reader and the exact existing ordinary synthetic rectangle plus absent-viewport control, passed over stdin. No GDAL package installation, arbitrary input path, PDF persistence, network service, real-world geolocation, embedded model or 3D fixture is used. PROJ network access and GDAL PAM/adjacent data discovery are disabled in this diagnostic. The fixed ordinary fixture is checked for absent annotations/actions before being passed to GDAL. Run only where the optional local independent reader already exists:

```sh
python3 -B spike/pt-geospatial-3d-eval/gdal_readback.py
``

The observed [gdal-readback.json](gdal-readback.json) contains the actual version, input digests and limited numeric evidence, not raw tool output. On this fixed rectangle GDAL independently reported a 240 × 180 raster at 72 DPI, EPSG:4326, data-axis-to-CRS-axis mapping [2,1], and transform [-0.2, 0.01, 0, 1.4, 0, -0.01]. The closed neatline encloses exactly the synthetic longitude 0–2° and latitude 0–1° rectangle. All four viewport corners and the center match both the explicit fixture truth and previous PDF-coordinate calculation after converting PDF bottom-left points to GDAL top-left pixel/line coordinates and swapping latitude/longitude into the reported data-axis order. See [GDAL geospatial PDF](https://gdal.org/en/stable/drivers/raster/pdf.html), [affine geotransform convention](https://gdal.org/en/stable/tutorials/geotransforms_tut.html) and [CRS axis mapping documentation](https://gdal.org/en/stable/doxygen/classOGRSpatialReference.html). The absent-viewport control produced no CRS, affine transform or neatline. Both exact input hashes were unchanged. No GDAL diagnostic was emitted in the observed run.

**Important boundary:** GDAL's affine transform describes the entire raster and extrapolates beyond this fixture's mapped viewport. For example, the raster origin has coordinates outside the map rectangle; the prior local fixture deliberately rejects that point. A future tool must respect source viewport/neatline bounds rather than advertise extrapolated coordinates. This is independent coordinate/metadata evidence for one authored rectangle and one absence control, not an independent geodesic distance/area calculation or a survey/map accuracy claim. The earlier equatorial arc is still an analytic reference only. GDAL is an external independent offline test utility, not an approved browser or production dependency.

The separate production object inventory already recognizes a declared annotation subtype such as 3D; it does not inspect a model's geometry or execute it. The optional GDAL probe **never receives any 3D or active-content example**. Do not equate this new GIS readback with 3D review, arbitrary CRS transformation, geographic accuracy, rotated/cropped/multiple-viewport acceptance, real maps, native devices or release qualification. Keep #409 open with the remaining GIS and 3D gates above. No generic operating dependency, route or release action.
