"""Offline bounded image placement inventory/preview; not a production PDF editor."""
import io
import json
from hashlib import sha256

import fitz
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, ContentStream, DecodedStreamObject, DictionaryObject,
    IndirectObject, NameObject, NumberObject, StreamObject,
)

MAX_BYTES = 64 * 1024
MAX_OBJECTS = 8
MAX_DIM = 64
MAX_PAGE_SIDE = 512


def n(key):
    return NameObject(key)


def require(condition, reason):
    if not condition:
        raise ValueError(reason)


def whole(value):
    require(isinstance(value, NumberObject), "non-integer numeric value")
    return int(value)


def direct(obj, key):
    value = obj.raw_get(key)
    require(not isinstance(value, IndirectObject), f"indirect {key} unsupported")
    return value


def reference(obj, key):
    ref = obj.raw_get(key)
    require(isinstance(ref, IndirectObject), f"direct {key} unsupported")
    return ref


def fixture(mode):
    w = PdfWriter()
    page = w.add_blank_page(width=100, height=80)
    page[n("/MediaBox")] = ArrayObject([NumberObject(x) for x in (0, 0, 100, 80)])
    resources = DictionaryObject()
    images = DictionaryObject()
    raster = [
        bytes([255, 0, 0, 0, 255, 0, 0, 0, 255, 255, 255, 0]),
        bytes([0, 255, 255, 255, 0, 255, 120, 120, 120, 40, 100, 220]),
    ]
    names = ("/Animal", "/Tiles") if mode != "rename" else ("/Different", "/Second")
    for idx, name in enumerate(names):
        image = DecodedStreamObject()
        image.set_data(raster[idx])
        image.update({n("/Type"): n("/XObject"), n("/Subtype"): n("/Image"),
                      n("/Width"): NumberObject(2), n("/Height"): NumberObject(2),
                      n("/ColorSpace"): n("/DeviceRGB"), n("/BitsPerComponent"): NumberObject(8)})
        if mode == "mask" and idx == 0:
            image[n("/Mask")] = ArrayObject([NumberObject(0)] * 6)
        if mode == "nonrgb" and idx == 0:
            image[n("/ColorSpace")] = n("/DeviceGray")
        images[n(name)] = w._add_object(image)
    resources[n("/XObject")] = images
    page[n("/Resources")] = resources
    if mode == "rotation":
        page[n("/Rotate")] = NumberObject(90)
    if mode == "annotation":
        page[n("/Annots")] = ArrayObject()
    rows = [
        f"q 20 0 0 20 10 10 cm {names[0]} Do Q",
        f"q 30 0 0 30 50 30 cm {names[1]} Do Q",
    ]
    if mode == "reposition":
        rows.reverse()
        rows[1] = f"q 24 0 0 16 4 54 cm {names[0]} Do Q"
    if mode == "repeat":
        rows[1] = f"q 30 0 0 30 50 30 cm {names[0]} Do Q"
        del images[n(names[1])]
    if mode == "skew":
        rows[0] = f"q 20 1 0 20 10 10 cm {names[0]} Do Q"
    if mode == "overlap":
        rows[1] = f"q 30 0 0 30 20 20 cm {names[1]} Do Q"
    if mode == "outside":
        rows[1] = f"q 30 0 0 30 90 30 cm {names[1]} Do Q"
    if mode == "extra":
        rows[0] += " q 0 0 10 10 re f Q"
    if mode == "unresolved":
        rows[0] = "q 20 0 0 20 10 10 cm /Missing Do Q"
    stream = DecodedStreamObject()
    stream.set_data(("\n".join(rows) + "\n").encode("ascii"))
    cref = w._add_object(stream)
    page[n("/Contents")] = ArrayObject([cref]) if mode == "multistream" else cref
    buf = io.BytesIO()
    w.write(buf)
    return buf.getvalue()


def inventory_preview(raw):
    """Discover simple unfiltered RGB image placements from content operators.

    The return includes independent placement identities and previews as RGB
    PNG bytes. No modification, general input validation, or production renderer.
    """
    require(isinstance(raw, bytes) and len(raw) <= MAX_BYTES, "input byte limit")
    r = PdfReader(io.BytesIO(raw), strict=True)
    require(not r.is_encrypted, "encrypted")
    root = r.trailer["/Root"]
    require(set(root) <= {"/Type", "/Pages"}, "catalog extras unsupported")
    pages = reference(root, "/Pages").get_object()
    require(set(pages) <= {"/Type", "/Count", "/Kids"}, "page-tree extras unsupported")
    require(pages.get("/Type") == "/Pages" and whole(direct(pages, "/Count")) == 1, "single page only")
    kids = direct(pages, "/Kids")
    require(isinstance(kids, ArrayObject) and len(kids) == 1, "single leaf only")
    page_ref = kids[0]
    require(isinstance(page_ref, IndirectObject), "indirect page required")
    pg = page_ref.get_object()
    require(pg.get("/Type") == "/Page", "single leaf only")
    require(set(pg) <= {"/Type", "/Parent", "/MediaBox", "/Resources", "/Contents", "/Rotate"},
            "page extras unsupported")
    require(reference(pg, "/Parent") == reference(root, "/Pages"), "parent mismatch")
    require("/Rotate" not in pg or whole(direct(pg, "/Rotate")) == 0, "rotation unsupported")
    bounds = direct(pg, "/MediaBox")
    require(isinstance(bounds, ArrayObject) and len(bounds) == 4, "page bounds unsupported")
    x0, y0, width, height = map(whole, bounds)
    require(x0 == y0 == 0 and 0 < width <= MAX_PAGE_SIDE and 0 < height <= MAX_PAGE_SIDE, "page bounds unsupported")
    resources = direct(pg, "/Resources")
    require(isinstance(resources, DictionaryObject) and set(resources) == {"/XObject"}, "resources unsupported")
    images = direct(resources, "/XObject")
    require(isinstance(images, DictionaryObject) and 0 < len(images) <= MAX_OBJECTS, "image resource limit")
    content = reference(pg, "/Contents").get_object()
    require(isinstance(content, StreamObject) and not set(content), "content stream extras unsupported")
    require(len(content.get_data()) <= 4096, "content byte limit")
    operations = ContentStream(content, r).operations
    require(0 < len(operations) <= MAX_OBJECTS * 4 and len(operations) % 4 == 0, "content operation limit")
    results = []
    used_names = set()
    for pos in range(0, len(operations), 4):
        (q, qop), (cm, cmop), (do, doop), (Q, Qop) = operations[pos:pos + 4]
        require((qop, cmop, doop, Qop) == (b"q", b"cm", b"Do", b"Q")
                and not q and not Q and len(cm) == 6 and len(do) == 1, "unsupported operator sequence")
        a, b, c, d, x, y = map(whole, cm)
        require(b == c == 0 and a > 0 and d > 0, "skew/flip/scale unsupported")
        require(x >= 0 and y >= 0 and x + a <= width and y + d <= height, "placement outside page")
        bbox = [x, height - y - d, x + a, height - y]  # top-left page coordinates
        require(not any(max(bbox[0], e["bbox"][0]) < min(bbox[2], e["bbox"][2])
                        and max(bbox[1], e["bbox"][1]) < min(bbox[3], e["bbox"][3]) for e in results),
                "overlap unsupported")
        name = do[0]
        require(isinstance(name, NameObject) and name in images, "unresolved image resource")
        used_names.add(name)
        ir = reference(images, name)
        img = ir.get_object()
        require(isinstance(img, StreamObject), "not an image stream")
        require(set(img) == {"/Type", "/Subtype", "/Width", "/Height", "/ColorSpace", "/BitsPerComponent"},
                "image extras/filter/mask unsupported")
        require(img.get("/Type") == "/XObject" and img.get("/Subtype") == "/Image"
                and direct(img, "/ColorSpace") == "/DeviceRGB"
                and whole(direct(img, "/BitsPerComponent")) == 8, "image format unsupported")
        iw, ih = whole(direct(img, "/Width")), whole(direct(img, "/Height"))
        require(0 < iw <= MAX_DIM and 0 < ih <= MAX_DIM and a % iw == d % ih == 0, "image size/scaling unsupported")
        decoded = img.get_data()  # unfiltered and bounded by input and exact key constraints
        require(len(decoded) == iw * ih * 3, "image bytes mismatch")
        preview = Image.frombytes("RGB", (iw, ih), decoded).resize((a, d), Image.Resampling.NEAREST)
        buf = io.BytesIO()
        preview.save(buf, format="PNG")
        results.append({"document_sha256": sha256(raw).hexdigest(),
                        "page_xref": page_ref.idnum, "placement": pos // 4,
                        "resource": str(name), "xref": ir.idnum,
                        "bbox": bbox, "preview_size": [a, d], "preview_png": buf.getvalue()})
    require(used_names == set(images), "unused resources unsupported")
    return results


def independently_verify(raw, results):
    with fitz.open(stream=raw, filetype="pdf") as doc:
        page = doc[0]
        info = page.get_image_info(xrefs=True)
        assert len(info) == len(results)
        remaining = list(info)
        for obj in results:
            hits = [x for x in remaining if list(x["bbox"]) == obj["bbox"] and x["xref"] == obj["xref"]]
            assert len(hits) == 1
            remaining.remove(hits[0])
            actual = page.get_pixmap(clip=fitz.Rect(obj["bbox"]), alpha=False, colorspace=fitz.csRGB)
            assert [actual.width, actual.height] == obj["preview_size"]
            # The pure image fixtures have integer-aligned nearest-neighbour scaling.
            with Image.open(io.BytesIO(obj["preview_png"])) as preview:
                assert preview.mode == "RGB" and list(preview.size) == obj["preview_size"]
                assert actual.samples == preview.tobytes()
            assert obj["document_sha256"] == sha256(raw).hexdigest()
            assert obj["page_xref"] == page.xref
        assert not remaining


def main():
    report = {"scope": "bounded synthetic image placement discovery/preview; no editing", "positive": {}, "refusals": {}}
    for mode in ("normal", "rename", "repeat", "reposition"):
        raw = fixture(mode)
        out = inventory_preview(raw)
        assert len(out) == 2
        assert [x["bbox"] for x in out] == (
            [[50, 20, 80, 50], [4, 10, 28, 26]] if mode == "reposition"
            else [[10, 50, 30, 70], [50, 20, 80, 50]])
        assert (out[0]["xref"] == out[1]["xref"]) == (mode == "repeat")
        independently_verify(raw, out)
        for item in out:
            item["preview_sha256"] = sha256(item.pop("preview_png")).hexdigest()
        report["positive"][mode] = {"sha256": sha256(raw).hexdigest(), "placements": out,
                                      "independent_exact_rgb_match": True}
    for mode in ("skew", "mask", "nonrgb", "overlap", "outside", "extra",
                 "unresolved", "multistream", "rotation", "annotation"):
        try:
            inventory_preview(fixture(mode))
        except (ValueError, KeyError) as exc:
            report["refusals"][mode] = str(exc)
        else:
            raise AssertionError(f"unexpected acceptance: {mode}")
    print(json.dumps(report, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
