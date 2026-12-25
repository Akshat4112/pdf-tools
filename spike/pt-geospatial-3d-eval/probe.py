"""Fixed-input, read-only geospatial and 3D declaration feasibility; not a public parser."""
from hashlib import sha256
from io import BytesIO
from math import isclose, pi
import json
import re
import sys
from importlib.metadata import version

import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (ArrayObject, DictionaryObject, FloatObject, NameObject,
                            NumberObject, DecodedStreamObject)

CORNER_POINTS = [0, 0, 0, 1, 1, 1, 1, 0]  # local (x,y), lower-left first
GEOGRAPHIC = [0, 0, 1, 0, 1, 2, 0, 2]    # geographic (latitude,longitude)
BBOX = [20, 40, 220, 140]
WGS84_A = 6378137

def array(values):
    return ArrayObject([FloatObject(x) for x in values])

def dictionary(**values):
    return DictionaryObject({NameObject("/" + k): v for k, v in values.items()})

def fixed_map(kind):
    writer = PdfWriter()
    writer.pdf_header = "%PDF-2.0"
    page = writer.add_blank_page(240, 180)
    # Ordinary inert map-like bounds and a horizontal equator segment, no real map.
    stream = DecodedStreamObject()
    stream.set_data(b"q 0 0 0 RG 20 40 200 100 re S 20 40 m 220 40 l S Q\n")
    page[NameObject("/Contents")] = writer._add_object(stream)
    points = GEOGRAPHIC.copy()
    if kind == "inconsistent":
        points[4] = 1.5
    gcs = writer._add_object(dictionary(Type=NameObject("/GEOGCS"),
        EPSG=NumberObject(4258 if kind == "other_crs" else 4326)))
    measure = writer._add_object(dictionary(Type=NameObject("/Measure"),
        Subtype=NameObject("/GEO"), Bounds=array(CORNER_POINTS),
        GPTS=array(points), LPTS=array(CORNER_POINTS), GCS=gcs))
    viewport = writer._add_object(dictionary(Type=NameObject("/Viewport"),
        BBox=array(BBOX), Measure=measure))
    if kind != "absent":
        page[NameObject("/VP")] = ArrayObject([viewport] * (2 if kind == "ambiguous" else 1))
    if kind == "rotated":
        page[NameObject("/Rotate")] = NumberObject(90)
    result = BytesIO()
    writer.write(result)
    return result.getvalue()

def values(obj):
    return tuple(float(x) for x in obj)

def inspect_map(data):
    page = PdfReader(BytesIO(data), strict=True).pages[0]
    if page.rotation:
        return None, "rotation unsupported"
    vp = page.get("/VP")
    if vp is None:
        return None, "no viewport"
    if len(vp) != 1:
        return None, "ambiguous viewport"
    viewport = vp[0].get_object()
    if set(viewport) != {"/Type", "/BBox", "/Measure"} or viewport["/Type"] != "/Viewport":
        return None, "viewport unsupported"
    if values(viewport["/BBox"]) != tuple(BBOX) or values(page.cropbox) != (0, 0, 240, 180):
        return None, "page geometry unsupported"
    measure = viewport["/Measure"]
    if set(measure) != {"/Type", "/Subtype", "/Bounds", "/GPTS", "/LPTS", "/GCS"} or measure["/Type"] != "/Measure" or measure["/Subtype"] != "/GEO":
        return None, "measure unsupported"
    if values(measure["/LPTS"]) != tuple(CORNER_POINTS) or values(measure["/Bounds"]) != tuple(CORNER_POINTS):
        return None, "control geometry unsupported"
    gcs = measure["/GCS"]
    if set(gcs) != {"/Type", "/EPSG"} or gcs["/Type"] != "/GEOGCS" or gcs["/EPSG"] != 4326:
        return None, "CRS unsupported"
    points = values(measure["/GPTS"])
    if len(points) != 8:
        return None, "invalid corner count"
    sw, nw, ne, se = [points[i:i+2] for i in range(0, 8, 2)]
    # Only an unrotated, axis-aligned ordinary rectangle, exact synthetic control.
    if not (sw[0] == se[0] < nw[0] == ne[0] and sw[1] == nw[1] < se[1] == ne[1]):
        return None, "inconsistent corner grid"
    if not (-90 <= sw[0] < nw[0] <= 90 and -180 <= sw[1] < se[1] <= 180 and se[1]-sw[1] <= 2):
        return None, "coordinate range unsupported"
    def map_point(x, y):
        left, bottom, right, top = BBOX
        if not (left <= x <= right and bottom <= y <= top):
            raise ValueError("outside viewport")
        u, v = (x-left)/(right-left), (y-bottom)/(top-bottom)
        return (sw[0] + (nw[0]-sw[0])*v, sw[1] + (se[1]-sw[1])*u)
    return map_point, "synthetic rectangle recognized"

def numeric_array(key):
    kind, raw = key
    assert kind == "array" and re.fullmatch(r"\[[\s0-9.+-]+\]", raw), key
    return tuple(float(x) for x in raw.strip("[]").split())

def references(key):
    kind, raw = key
    assert kind in ("array", "xref"), key
    return tuple(int(x) for x in re.findall(r"(\d+)\s+0\s+R", raw))

def independently_check(data, kind):
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        page = doc[0]
        if kind == "absent":
            assert doc.xref_get_key(page.xref, "VP")[0] == "null"
            return
        view_refs = references(doc.xref_get_key(page.xref, "VP"))
        assert len(view_refs) == (2 if kind == "ambiguous" else 1)
        viewport = view_refs[0]
        assert numeric_array(doc.xref_get_key(viewport, "BBox")) == tuple(BBOX)
        measure, = references(doc.xref_get_key(viewport, "Measure"))
        assert doc.xref_get_key(measure, "Subtype") == ("name", "/GEO")
        assert numeric_array(doc.xref_get_key(measure, "Bounds")) == tuple(CORNER_POINTS)
        assert numeric_array(doc.xref_get_key(measure, "LPTS")) == tuple(CORNER_POINTS)
        points = GEOGRAPHIC.copy()
        if kind == "inconsistent":
            points[4] = 1.5
        assert numeric_array(doc.xref_get_key(measure, "GPTS")) == tuple(points)
        gcs, = references(doc.xref_get_key(measure, "GCS"))
        assert doc.xref_get_key(gcs, "Type") == ("name", "/GEOGCS")
        assert doc.xref_get_key(gcs, "EPSG") == ("int", "4258" if kind == "other_crs" else "4326")
        assert page.rotation == (90 if kind == "rotated" else 0)
        if kind == "rectangle":
            pixmap = page.get_pixmap()
            assert (pixmap.width, pixmap.height) == (240, 180)
            # PDF lower-left y=40 maps to image y=140. Render only ordinary map.
            assert max(pixmap.pixel(120, 139)) < 200
            assert pixmap.pixel(120, 90) == (255, 255, 255)

def test_geospatial():
    results = {}
    for kind in ("rectangle", "inconsistent", "other_crs", "absent", "ambiguous", "rotated"):
        data = fixed_map(kind)
        before = sha256(data).hexdigest()
        fn, state = inspect_map(data)
        independently_check(data, kind)
        if kind == "rectangle":
            assert fn(20,40) == (0,0) and fn(220,140) == (1,2)
            assert fn(120,90) == (.5,1) and fn(220,40) == (0,2)
            # Known equatorial arc on WGS84 reference ellipsoid; no general
            # distance calculation, CRS transform, area or navigational claim.
            distance = WGS84_A * pi / 180 * (fn(220,40)[1] - fn(20,40)[1])
            assert isclose(distance, 222638.98158654713, abs_tol=1e-6)
            try:
                fn(10,40)
            except ValueError as exc:
                assert str(exc) == "outside viewport"
            else:
                raise AssertionError("out-of-viewport point admitted")
            results[kind] = {"state":state, "center_lat_lon":fn(120,90),
                             "equatorial_arc_metres":round(distance,3),
                             "outside_point_refused":True}
        else:
            assert fn is None and state == {
                "inconsistent":"inconsistent corner grid", "other_crs":"CRS unsupported",
                "absent":"no viewport", "ambiguous":"ambiguous viewport",
                "rotated":"rotation unsupported"}[kind]
            results[kind] = {"state":state}
        assert sha256(data).hexdigest() == before
    return results

def fixed_3d_declaration():
    # Deliberately incomplete /3D annotation: absence of a 3DD model is the control.
    # No model bytes, activation dictionary, scripts or actions are created.
    writer = PdfWriter()
    writer.pdf_header = "%PDF-2.0"
    page = writer.add_blank_page(240, 180)
    annotation = writer._add_object(dictionary(Type=NameObject("/Annot"),
        Subtype=NameObject("/3D"), Rect=array([20,40,220,140])))
    page[NameObject("/Annots")] = ArrayObject([annotation])
    result = BytesIO()
    writer.write(result)
    return result.getvalue()

def test_inert_declaration():
    data = fixed_3d_declaration()
    before = sha256(data).hexdigest()
    page = PdfReader(BytesIO(data), strict=True).pages[0]
    annotation, = page["/Annots"]
    annotation = annotation.get_object()
    assert annotation["/Subtype"] == "/3D" and "/3DD" not in annotation
    assert not {"/A", "/AA", "/3DA"}.intersection(annotation)
    with pymupdf.open(stream=data, filetype="pdf") as doc:
        ann, = references(doc.xref_get_key(doc.page_xref(0), "Annots"))
        assert doc.xref_get_key(ann, "Subtype") == ("name", "/3D")
        assert doc.xref_get_key(ann, "3DD")[0] == "null"
        assert all(doc.xref_get_key(ann, name)[0] == "null" for name in ("A","AA","3DA"))
    assert sha256(data).hexdigest() == before
    return {"state":"3D declaration present; no model; refused", "activation_attempted":False,
            "model_rendered":False}

if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions must remain enabled")
    if len(sys.argv) != 1:
        raise SystemExit("Synthetic fixtures are generated internally; no input paths accepted")
    print(json.dumps({"versions":{"pypdf":version("pypdf"),"pymupdf":version("pymupdf")},
                      "geospatial":test_geospatial(), "3d_declaration":test_inert_declaration(),
                      "actual_3d_review":"not qualified"}, indent=2))
