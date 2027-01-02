"""Identity-bound discovery -> replacement of fixed invented PDF image placements.

Research only: no user files, arbitrary edit instructions, UI, redaction or
production engine. Run without arguments; all PDFs and PNG previews are memory-only.
"""
import io
import json
import sys
from hashlib import sha256

import fitz
from PIL import Image
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ContentStream, DecodedStreamObject, DictionaryObject, IndirectObject,
    NameObject, NumberObject,
)

N = NameObject
MAX_BYTES = 64 * 1024
OLD = bytes([190, 30, 50] * 16)
NEW = bytes([25, 155, 75] * 16)
MODES = ("ordinary", "renamed-reordered", "skew", "rotate", "shared-content", "extra", "overlap")
def digest(data):
    return sha256(data).hexdigest()

def require(condition, reason):
    if not condition:
        raise ValueError(reason)

def serialized(writer):
    out = io.BytesIO()
    writer.write(out)
    raw = out.getvalue()
    require(len(raw) <= MAX_BYTES, "fixture output byte limit")
    return raw

def stream(writer, data):
    obj = DecodedStreamObject()
    obj.set_data(data)
    return writer._add_object(obj)

def image(writer, data):
    obj = DecodedStreamObject()
    obj.set_data(data)
    obj.update({
        N("/Type"): N("/XObject"), N("/Subtype"): N("/Image"),
        N("/Width"): NumberObject(4), N("/Height"): NumberObject(4),
        N("/ColorSpace"): N("/DeviceRGB"), N("/BitsPerComponent"): NumberObject(8),
    })
    return writer._add_object(obj)

def draw(name, bbox, skew=0):
    x, y, w, h = bbox
    return f"q\n{w} {skew} 0 {h} {x} {y} cm\n{name} Do\nQ\n".encode()

def fixture(mode):
    require(mode in MODES, "not a fixed fixture mode")
    w = PdfWriter()
    a, b = [w.add_blank_page(100, 80) for _ in range(2)]
    name = "/Alternate" if mode == "renamed-reordered" else "/Im0"
    resources = w._add_object(DictionaryObject({
        N("/XObject"): DictionaryObject({N(name): image(w, OLD)})
    }))
    for page in (a, b):
        page[N("/Resources")] = resources
    placements = [(10, 15, 20, 20), (50, 15, 24, 24)]
    if mode == "renamed-reordered":
        placements.reverse()
    if mode == "overlap":
        placements[1] = (20, 20, 24, 24)
    content = b"".join(draw(name, box, 1 if mode == "skew" and i == 0 else 0)
                       for i, box in enumerate(placements))
    if mode == "extra":
        content += b"q\nQ\n"
    a[N("/Contents")] = stream(w, content)
    b[N("/Contents")] = a.raw_get("/Contents") if mode == "shared-content" else stream(w, draw(name, (15, 25, 16, 16)))
    if mode == "rotate":
        a[N("/Rotate")] = NumberObject(90)
    return serialized(w)

def ref(obj, key):
    value = obj.raw_get(key)
    require(isinstance(value, IndirectObject), "expected indirect reference")
    return value

def intnum(value):
    require(isinstance(value, NumberObject), "non-integer coordinate")
    return int(value)

def bbox_overlap(a, b):
    return max(a[0], b[0]) < min(a[2], b[2]) and max(a[1], b[1]) < min(a[3], b[3])

def placement_inventory(raw, allowed_hashes):
    """Fixed fixture admission; discover occurrences from parsed operators,
    not page/occurrence hardcoding. The PNG is bound into the receipt."""
    require(isinstance(raw, bytes) and 0 < len(raw) <= MAX_BYTES and digest(raw) in allowed_hashes,
            "source is not an admitted synthetic fixture")
    r = PdfReader(io.BytesIO(raw), strict=True)
    require(not r.is_encrypted and len(r.pages) == 2, "unsupported source geometry")
    contents = [ref(page, "/Contents") for page in r.pages]
    require(contents[0] != contents[1], "shared page contents unsupported")
    records = []
    for index, page in enumerate(r.pages):
        require(set(page) <= {"/Type", "/Parent", "/Resources", "/MediaBox", "/Contents", "/Rotate"},
                "page extras unsupported")
        require(list(page.mediabox) == [0, 0, 100, 80] and page.rotation == 0, "unsupported page geometry or rotation")
        resources = ref(page, "/Resources")
        resource_dict = resources.get_object()
        require(set(resource_dict) == {"/XObject"}, "unsupported resources")
        xobjs = resource_dict["/XObject"]
        require(isinstance(xobjs, DictionaryObject) and len(xobjs) == 1, "fixed one-image resource scope")
        content = contents[index].get_object()
        require(isinstance(content, DecodedStreamObject) and not set(content) and len(content.get_data()) <= 1024,
                "unsupported content stream")
        ops = ContentStream(content, r).operations
        require(0 < len(ops) <= 8 and len(ops) % 4 == 0, "unsupported operator count")
        page_records = []
        for pos in range(0, len(ops), 4):
            (q, qop), (cm, cmop), (do, doop), (Q, Qop) = ops[pos:pos+4]
            require((qop, cmop, doop, Qop) == (b"q", b"cm", b"Do", b"Q")
                    and not q and not Q and len(cm) == 6 and len(do) == 1,
                    "unsupported operator sequence")
            w, skew1, skew2, h, x, y = map(intnum, cm)
            require(skew1 == skew2 == 0 and w > 0 and h > 0 and w % 4 == h % 4 == 0,
                    "unsupported image geometry")
            require(x >= 0 and y >= 0 and x+w <= 100 and y+h <= 80, "outside page")
            bounds = [x, 80-y-h, x+w, 80-y]
            require(not any(bbox_overlap(bounds, item["bbox"]) for item in page_records), "overlapping image placements")
            name = do[0]
            require(isinstance(name, NameObject) and name in xobjs, "unknown resource")
            imgref = ref(xobjs, name)
            img = imgref.get_object()
            require(isinstance(img, DecodedStreamObject)
                    and set(img) == {"/Type", "/Subtype", "/Width", "/Height", "/ColorSpace", "/BitsPerComponent"}
                    and img["/Type"] == "/XObject" and img["/Subtype"] == "/Image"
                    and img["/Width"] == img["/Height"] == 4 and img["/ColorSpace"] == "/DeviceRGB"
                    and img["/BitsPerComponent"] == 8 and img.get_data() == OLD,
                    "unsupported fixed image")
            png = io.BytesIO()
            Image.frombytes("RGB", (4, 4), img.get_data()).resize((w, h), Image.Resampling.NEAREST).save(png, "PNG")
            identity = {
                "source_sha256": digest(raw), "page": index,
                "page_xref": page.indirect_reference.idnum, "content_xref": contents[index].idnum,
                "operator_index": pos+2, "resource_xref": resources.idnum,
                "resource_name": str(name), "image_xref": imgref.idnum,
                "bbox": bounds, "preview_sha256": digest(png.getvalue()), "image_sha256": digest(OLD),
            }
            token = digest(json.dumps(identity, sort_keys=True, separators=(",", ":")).encode())
            page_records.append({**identity, "selection_id": token, "preview_png": png.getvalue()})
        records.extend(page_records)
    require(len(records) == 3, "unexpected placement count")
    return records

def write_candidate(raw, selection, allowed_hashes, *, confirmed, overlay_negative=False):
    """Re-inventory by exact source and receipt; only then replace one Do.
    No general arbitrary replacement bytes or operation are accepted."""
    require(confirmed is True, "explicit fixture confirmation required")
    current = placement_inventory(raw, allowed_hashes)
    require(any(selection == item for item in current), "stale or tampered selection")
    require(selection["page"] == 0, "fixed first-page edit scope")
    w = PdfWriter(clone_from=PdfReader(io.BytesIO(raw), strict=True))
    page = w.pages[selection["page"]]
    operations = ContentStream(page["/Contents"], w)
    idx = selection["operator_index"]
    require(operations.operations[idx][1] == b"Do" and str(operations.operations[idx][0][0]) == selection["resource_name"],
            "selected operation changed")
    old_xobjects = page["/Resources"]["/XObject"]
    local_xobjects = DictionaryObject({key: old_xobjects.raw_get(key) for key in old_xobjects})
    new_name = N("/ReviewedReplacement")
    require(new_name not in local_xobjects, "unexpected resource name")
    local_xobjects[new_name] = image(w, NEW)
    page[N("/Resources")] = w._add_object(DictionaryObject({N("/XObject"): local_xobjects}))
    if overlay_negative:
        # Fixed negative control only: visually covers, but keeps original Do.
        a, b, c, d, x, y = operations.operations[idx-1][0]
        operations.operations.extend([
            ([], b"q"), ([a,b,c,d,x,y], b"cm"), ([new_name], b"Do"), ([], b"Q")
        ])
    else:
        operations.operations[idx] = ([new_name], b"Do")
    # New page-local content stream; do not mutate any other page/resource.
    page[N("/Contents")] = stream(w, operations.get_data())
    return serialized(w)

def pixel_doc(doc, page):
    return doc[page].get_pixmap(alpha=False, colorspace=fitz.csRGB)

def verify_previews(raw, records):
    with fitz.open(stream=raw, filetype="pdf") as doc:
        assert not doc.is_repaired
        for index in range(2):
            expected = [r for r in records if r["page"] == index]
            actual = doc[index].get_image_info(xrefs=True)
            assert len(actual) == len(expected)
            for record in expected:
                hits = [x for x in actual if list(x["bbox"]) == record["bbox"] and x["xref"] == record["image_xref"]]
                assert len(hits) == 1 and doc[index].xref == record["page_xref"]
                actual.remove(hits[0])
                clip = doc[index].get_pixmap(clip=fitz.Rect(record["bbox"]), alpha=False, colorspace=fitz.csRGB)
                with Image.open(io.BytesIO(record["preview_png"])) as png:
                    assert png.mode == "RGB" and png.size == (clip.width, clip.height)
                    assert clip.samples == png.tobytes()
            assert not actual

def verify_replacement(source, candidate, selection, records):
    """Independent MuPDF graph/appearance proof plus exact operator comparison."""
    before = PdfReader(io.BytesIO(source), strict=True)
    after = PdfReader(io.BytesIO(candidate), strict=True)
    assert len(before.pages) == len(after.pages) == 2
    for i, (a, b) in enumerate(zip(before.pages, after.pages)):
        oldops = ContentStream(a["/Contents"], before).operations
        newops = ContentStream(b["/Contents"], after).operations
        if i == 0:
            oldops[selection["operator_index"]] = ([N("/ReviewedReplacement")], b"Do")
            assert oldops == newops, "not exact selected invocation replacement"
        else:
            assert oldops == newops and a["/Contents"].get_data() == b["/Contents"].get_data()
    with fitz.open(stream=source, filetype="pdf") as old, fitz.open(stream=candidate, filetype="pdf") as new:
        assert len(old) == len(new) == 2 and not old.is_repaired and not new.is_repaired
        for a,b in zip(old,new):
            assert a.rect == b.rect and a.rotation == b.rotation == 0 and a.get_text() == b.get_text()
        assert old.xref_get_key(old[0].xref,"Resources") == old.xref_get_key(old[1].xref,"Resources")
        assert new.xref_get_key(new[0].xref,"Resources") != new.xref_get_key(new[1].xref,"Resources")
        old_xrefs = set()
        retained_xrefs = set()
        selected_xref = None
        for i in range(2):
            expected = [r for r in records if r["page"] == i]
            a, b = old[i].get_image_info(xrefs=True), new[i].get_image_info(xrefs=True)
            assert len(a) == len(b) == len(expected), "extra draw, missing draw, or overlay"
            for record in expected:
                prior = [x for x in a if list(x["bbox"]) == record["bbox"]]
                current = [x for x in b if list(x["bbox"]) == record["bbox"]]
                assert len(prior) == len(current) == 1
                old_xrefs.add(prior[0]["xref"])
                xref = current[0]["xref"]
                selected = record["selection_id"] == selection["selection_id"]
                assert fitz.Pixmap(new,xref).samples == (NEW if selected else OLD)
                if selected:
                    selected_xref = xref
                else:
                    retained_xrefs.add(xref)
        assert len(old_xrefs) == len(retained_xrefs) == 1 and selected_xref not in retained_xrefs
        assert old.xref_stream(old[1].get_contents()[0]) == new.xref_stream(new[1].get_contents()[0])
        assert pixel_doc(old,1).samples == pixel_doc(new,1).samples
        a,b = pixel_doc(old,0),pixel_doc(new,0)
        x0,y0,x1,y1 = selection["bbox"]
        changed = 0
        old_pixels, new_pixels = a.samples, b.samples
        for y in range(a.height):
            for x in range(a.width):
                pos = (y*a.width+x)*3
                delta = old_pixels[pos:pos+3] != new_pixels[pos:pos+3]
                assert delta == (x0<=x<x1 and y0<=y<y1), (x,y)
                changed += delta
        assert changed == (x1-x0)*(y1-y0)
        return {"changed_pixels":changed,"selected_new_image_xref":selected_xref,
                "retained_shared_image_xref":next(iter(retained_xrefs)),
                "unaffected_page_content_and_pixels_exact":True}

def refused(call):
    try:
        call()
    except ValueError as exc:
        return str(exc)
    raise AssertionError("unexpected fixed-fixture acceptance")

def main():
    fixtures = {mode: fixture(mode) for mode in MODES}
    admitted = {digest(raw) for raw in fixtures.values()}
    report = {"scope":"fixed invented identity-bound placement handoff only","positive":{},"refusals":{}}
    selections = {}
    for mode in ("ordinary","renamed-reordered"):
        source = fixtures[mode]
        before = digest(source)
        records = placement_inventory(source, admitted)
        verify_previews(source, records)
        selected = next(r for r in records if r["page"] == 0 and r["bbox"][0] == 50)
        selections[mode] = selected
        out = write_candidate(source, selected, admitted, confirmed=True)
        proof = verify_replacement(source, out, selected, records)
        # Negative overlay must be visually identical yet independently refused.
        overlay = write_candidate(source, selected, admitted, confirmed=True, overlay_negative=True)
        with fitz.open(stream=out,filetype="pdf") as real, fitz.open(stream=overlay,filetype="pdf") as fake:
            assert pixel_doc(real,0).samples == pixel_doc(fake,0).samples
        try:
            verify_replacement(source, overlay, selected, records)
        except AssertionError:
            pass
        else:
            raise AssertionError("overlay unexpectedly qualified")
        assert digest(source) == before
        report["positive"][mode] = {
            "source_sha256":before,"output_sha256":digest(out),
            "placement_count":len(records),"selection":{k:v for k,v in selected.items() if k != "preview_png"},
            "all_independent_previews_exact":True,"visual_overlay_equivalent_but_refused":True,
            **proof,
        }
    source = fixtures["ordinary"]
    selected = selections["ordinary"]
    report["refusals"]["stale_source"] = refused(lambda: write_candidate(fixtures["renamed-reordered"],selected,admitted,confirmed=True))
    report["refusals"]["tampered_id"] = refused(lambda: write_candidate(source,{**selected,"selection_id":"0"*64},admitted,confirmed=True))
    report["refusals"]["tampered_bbox"] = refused(lambda: write_candidate(source,{**selected,"bbox":[0,0,1,1]},admitted,confirmed=True))
    report["refusals"]["second_page_scope"] = refused(lambda: write_candidate(source,next(r for r in placement_inventory(source,admitted) if r["page"]==1),admitted,confirmed=True))
    report["refusals"]["tampered_preview"] = refused(lambda: write_candidate(source,{**selected,"preview_png":b"changed"},admitted,confirmed=True))
    report["refusals"]["changed_operator"] = refused(lambda: write_candidate(source,{**selected,"operator_index":2},admitted,confirmed=True))
    report["refusals"]["missing_confirmation"] = refused(lambda: write_candidate(source,selected,admitted,confirmed=False))
    report["refusals"]["unadmitted_bytes"] = refused(lambda: write_candidate(source+b"changed",selected,admitted,confirmed=True))
    for mode in ("skew","rotate","shared-content","extra","overlap"):
        report["refusals"][mode] = refused(lambda: write_candidate(fixtures[mode],selected,admitted,confirmed=True))
    print(json.dumps(report,indent=2,sort_keys=True))

if __name__ == "__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Synthetic fixture only; no input arguments")
    main()
