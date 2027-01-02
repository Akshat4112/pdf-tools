"""Fixed synthetic page-tree geometry probe; never a general-document preflight."""
import io
import json
import math
from hashlib import sha256
from pathlib import Path

import fitz
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DictionaryObject, FloatObject, IndirectObject,
    NameObject, NumberObject,
)


def n(key):
    return NameObject(key)


def arr(values):
    return ArrayObject([NumberObject(x) for x in values])


def make_fixture(mode="valid"):
    w = PdfWriter()
    page = w.add_blank_page(width=200, height=300)
    leaf = page.indirect_reference
    root = w._pages
    root_obj = root.get_object()
    # Author a raw multi-level tree after creating the leaf.
    del page[n("/MediaBox")]
    middle = DictionaryObject({
        n("/Type"): n("/Pages"), n("/Parent"): root,
        n("/Count"): NumberObject(1), n("/CropBox"): arr([20, 30, 180, 280]),
    })
    mref = w._add_object(middle)
    lower = DictionaryObject({
        n("/Type"): n("/Pages"), n("/Parent"): mref,
        n("/Count"): NumberObject(1), n("/Kids"): ArrayObject([leaf]),
        n("/Rotate"): NumberObject(90),
    })
    lref = w._add_object(lower)
    root_obj[n("/Kids")] = ArrayObject([mref])
    root_obj[n("/MediaBox")] = arr([10, 20, 210, 320])
    middle[n("/Kids")] = ArrayObject([lref])
    page[n("/Parent")] = lref
    page[n("/TrimBox")] = arr([30, 40, 170, 270])
    if mode == "override":
        lower[n("/CropBox")] = arr([25, 35, 175, 275])
        page[n("/Rotate")] = NumberObject(0)
    elif mode == "cycle":
        lower[n("/Parent")] = lref
    elif mode == "missing":
        del lower[n("/Parent")]
    elif mode == "bad_box":
        middle[n("/CropBox")] = arr([180, 30, 20, 280])
    elif mode == "outside":
        middle[n("/CropBox")] = arr([0, 0, 500, 500])
    elif mode == "bad_angle":
        lower[n("/Rotate")] = NumberObject(45)
    stream = io.BytesIO()
    w.write(stream)
    return stream.getvalue(), leaf.idnum


def raw_ref(obj, key):
    value = obj.raw_get(key)
    if not isinstance(value, IndirectObject):
        raise ValueError(f"{key}: expected indirect reference")
    return value


def bounded_geometry(raw, page_id, max_depth=8):
    r = PdfReader(io.BytesIO(raw), strict=True)
    ref = IndirectObject(page_id, 0, r)
    chain = []
    visited = set()
    for _ in range(max_depth):
        if (ref.idnum, ref.generation) in visited:
            raise ValueError("parent cycle")
        visited.add((ref.idnum, ref.generation))
        obj = ref.get_object()
        if not isinstance(obj, DictionaryObject):
            raise ValueError("non-dictionary tree object")
        expected = "/Page" if not chain else "/Pages"
        if obj.get("/Type") != expected:
            raise ValueError("unexpected tree type")
        chain.append((ref.idnum, obj))
        if "/Parent" not in obj:
            if len(chain) == 1 or ref != raw_ref(r.trailer["/Root"], "/Pages"):
                raise ValueError("missing parent before catalog root")
            break
        ref = raw_ref(obj, "/Parent")
    else:
        raise ValueError("depth limit")

    def box(obj, key):
        value = obj.raw_get(key)
        if not isinstance(value, ArrayObject) or len(value) != 4:
            raise ValueError("invalid box array")
        if not all(isinstance(v, (NumberObject, FloatObject)) for v in value):
            raise ValueError("invalid box coordinate")
        x0, y0, x1, y1 = vals = [float(v) for v in value]
        if not all(math.isfinite(x) for x in vals) or x0 >= x1 or y0 >= y1:
            raise ValueError("non-positive or non-finite box")
        return vals

    def inherit(key, default=None):
        for refnum, obj in chain:
            if key in obj:
                val = obj.raw_get(key)
                if key == "/Rotate":
                    if not isinstance(val, NumberObject) or int(val) % 90:
                        raise ValueError("invalid rotation")
                    return int(val) % 360, refnum
                return box(obj, key), refnum
        if default is not None:
            return default, None
        raise ValueError(f"missing {key}")

    media, media_src = inherit("/MediaBox")
    crop, crop_src = inherit("/CropBox", media)
    angle, angle_src = inherit("/Rotate", 0)

    def within(inner, outer):
        return (inner[0] >= outer[0] and inner[1] >= outer[1]
                and inner[2] <= outer[2] and inner[3] <= outer[3])

    if not within(crop, media):
        raise ValueError("crop outside media: not supported")
    leaf = chain[0][1]
    result = {"media": media, "crop": crop, "rotation": angle,
              "media_source": media_src, "crop_source": crop_src,
              "rotation_source": angle_src,
              "chain": [i for i, _ in chain]}
    for key in ("TrimBox", "BleedBox", "ArtBox"):
        val = box(leaf, "/" + key) if "/" + key in leaf else crop
        if not within(val, crop):
            raise ValueError(f"{key} outside crop: not supported")
        result[key] = {"value": val, "source": page_id if "/" + key in leaf else None}
    return result


def independent_verify(raw, page_id, expected):
    with fitz.open(stream=raw, filetype="pdf") as doc:
        assert len(doc) == 1
        pg = doc[0]
        assert pg.xref == page_id
        for key, source, value in [
            ("MediaBox", expected["media_source"], expected["media"]),
            ("CropBox", expected["crop_source"], expected["crop"]),
        ]:
            typ, text = doc.xref_get_key(source, key)
            assert typ == "array"
            assert [float(x) for x in text.strip("[]").split()] == value
        assert pg.rotation == expected["rotation"]
        assert list(pg.mediabox) == expected["media"]
        crop = expected["crop"]
        dims = [crop[2] - crop[0], crop[3] - crop[1]]
        if pg.rotation % 180:
            dims.reverse()
        assert [pg.rect.width, pg.rect.height] == dims
        return {"renderer_page_extent": dims, "raw_declarations_verified": True}


def main():
    report = {"scope": "synthetic raw page tree; not PDF/X conformance", "valid": {}, "refusals": {}}
    for mode in ("valid", "override"):
        raw, page_id = make_fixture(mode)
        out = bounded_geometry(raw, page_id)
        assert out["media"] == [10, 20, 210, 320]
        assert out["crop"] == ([25, 35, 175, 275] if mode == "override" else [20, 30, 180, 280])
        assert out["rotation"] == (0 if mode == "override" else 90)
        assert len(out["chain"]) == 4
        assert out["media_source"] == out["chain"][3]
        assert out["crop_source"] == out["chain"][1 if mode == "override" else 2]
        assert out["rotation_source"] == out["chain"][0 if mode == "override" else 1]
        assert out["TrimBox"] == {"value": [30, 40, 170, 270], "source": page_id}
        for key in ("BleedBox", "ArtBox"):
            assert out[key] == {"value": out["crop"], "source": None}
        verify = independent_verify(raw, page_id, out)
        report["valid"][mode] = {"sha256": sha256(raw).hexdigest(),
                                  "inventory": out, "independent": verify}
    for mode in ("cycle", "missing", "bad_box", "outside", "bad_angle", "depth"):
        raw, page_id = make_fixture("valid" if mode == "depth" else mode)
        try:
            bounded_geometry(raw, page_id, max_depth=2 if mode == "depth" else 8)
        except ValueError as exc:
            report["refusals"][mode] = str(exc)
        else:
            raise AssertionError(f"unexpected acceptance: {mode}")
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
