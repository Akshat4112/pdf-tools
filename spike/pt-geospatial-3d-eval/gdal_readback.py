"""Independent local GIS readback of two fixed synthetic, ordinary PDF pages.

This optional offline diagnostic does not read arbitrary paths, install GDAL,
open real maps, inspect any 3D fixture, or perform a coordinate lookup service.
"""
from hashlib import sha256
from io import BytesIO
from math import isclose, isfinite
import json
import os
import re
import shutil
import subprocess
import sys

from pypdf import PdfReader
from probe import fixed_map, inspect_map


def close_values(actual, expected):
    return len(actual) == len(expected) and all(
        isclose(a, b, rel_tol=0.0, abs_tol=1e-10) for a, b in zip(actual, expected)
    )


def gis_metadata(kind, executable):
    # The only eligible inputs are the two authored ordinary controls.
    if kind not in ("rectangle", "absent"):
        raise ValueError("fixed ordinary map fixtures only")
    data = fixed_map(kind)
    before = sha256(data).hexdigest()
    reader = PdfReader(BytesIO(data), strict=True)
    assert len(reader.pages) == 1
    assert not {"/Annots", "/AA"}.intersection(reader.pages[0])
    assert not {"/OpenAction", "/AA", "/Names"}.intersection(reader.trailer["/Root"])
    env = {**os.environ, "PROJ_NETWORK": "OFF", "GDAL_PAM_ENABLED": "NO",
           "GDAL_DISABLE_READDIR_ON_OPEN": "EMPTY_DIR"}
    result = subprocess.run(
        [executable, "-json", "-if", "PDF", "-oo", "DPI=72", "/vsistdin/"],
        input=data, capture_output=True, check=True, timeout=30, env=env,
    )
    assert not result.stderr.strip(), "GIS reader reported a diagnostic on the fixed fixture"
    report = json.loads(result.stdout)
    assert report["driverShortName"] == "PDF" and report["size"] == [240, 180]
    assert sha256(data).hexdigest() == before
    return data, before, report


def lon_lat(transform, pixel, line):
    # GDAL's raster origin is top-left; data axes in this report are lon/lat.
    g = transform
    return g[0] + pixel*g[1] + line*g[2], g[3] + pixel*g[4] + line*g[5]


def evaluate():
    executable = shutil.which("gdalinfo")
    if not executable:
        raise SystemExit("Optional local gdalinfo PDF driver unavailable; no GIS receipt")
    version = subprocess.check_output([executable, "--version"], text=True, timeout=10).strip()
    data, fingerprint, report = gis_metadata("rectangle", executable)
    crs = report["coordinateSystem"]
    assert report["stac"]["proj:epsg"] == 4326
    assert crs["dataAxisToSRSAxisMapping"] == [2, 1]
    transform = report["geoTransform"]
    assert len(transform) == 6 and all(isfinite(x) for x in transform)
    assert close_values(transform, [-.2,.01,0,1.4,0,-.01])
    neatline = report["metadata"][""]["NEATLINE"]
    match = re.fullmatch(r"POLYGON\s*\(\(([-0-9., +]+)\)\)", neatline)
    assert match, "unexpected synthetic neatline"
    ring = [tuple(float(n) for n in pair.split()) for pair in match[1].split(",")]
    assert len(ring) == 5 and ring[0] == ring[-1]
    assert set(ring[:-1]) == {(0,0), (0,1), (2,1), (2,0)}
    local, state = inspect_map(data)
    assert state == "synthetic rectangle recognized"
    samples = []
    # PDF points (origin bottom-left), independently transform corresponding
    # GDAL pixel/line positions (72 dpi; origin top-left). Compare explicit
    # source truth and prior in-memory probe, accounting for axis order.
    expected = [
        ((20,40), (0,0)), ((20,140), (0,1)), ((220,140), (2,1)),
        ((220,40), (2,0)), ((120,90), (1,.5)),
    ]
    for (x,y), truth in expected:
        pixel_line = (x,180-y)
        observed = lon_lat(transform,*pixel_line)
        assert close_values(observed,truth)
        assert close_values(observed, tuple(reversed(local(x,y))))
        samples.append({"pdf_xy_points":[x,y],"gdal_pixel_line":list(pixel_line),
                        "lon_lat_degrees":[round(v,10) for v in observed]})
    # GDAL publishes an affine transform on the entire raster. Never infer
    # that coordinates extrapolated beyond the declared map neatline are valid.
    assert close_values(lon_lat(transform,0,0),(-.2,1.4))
    try:
        local(0,180)
    except ValueError as exc:
        assert str(exc) == "outside viewport"
    else:
        raise AssertionError("out-of-viewport point admitted by fixture probe")
    _, absent_hash, absent = gis_metadata("absent", executable)
    assert "coordinateSystem" not in absent and "geoTransform" not in absent
    assert "NEATLINE" not in absent.get("metadata",{}).get("",{})
    return {
        "gdal_version":version,
        "read_only":True,
        "ordinary_synthetic_sources":2,
        "positive":{"sha256":fingerprint,"epsg":4326,
                    "data_axis_to_crs_axis":[2,1],"raster_size":[240,180],"dpi":72,
                    "geo_transform":transform,"neatline_lon_lat":ring,"samples":samples,
                    "full_raster_transform_extrapolates":True,
                    "fixture_viewport_rejects_outside":True},
        "negative":{"sha256":absent_hash,"viewport_absent":True,"crs_or_transform_declared":False},
        "independent_distance_measurement":False,
        "3d_input_to_gdal":False,
        "production_qualified":False,
    }


if __name__ == "__main__":
    if not __debug__:
        raise SystemExit("Assertions must remain enabled")
    if len(sys.argv) != 1:
        raise SystemExit("Only internally generated ordinary PDF fixtures are accepted")
    print(json.dumps(evaluate(), indent=2))
