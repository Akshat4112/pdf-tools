"""Fixed inherited page-box and output-intent inventory; not PDF/X preflight."""
import hashlib
import json
from pathlib import Path
import sys
import pymupdf
from pypdf import PdfReader, PdfWriter, __version__ as pypdf_version
from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, FloatObject, NameObject, TextStringObject

N = NameObject
BOXES = ("/MediaBox", "/CropBox", "/TrimBox", "/BleedBox", "/ArtBox")

def arr(*numbers):
    return ArrayObject([FloatObject(n) for n in numbers])

def build(path, mode):
    writer = PdfWriter()
    page = writer.add_blank_page(612, 792)
    parent = page.raw_get("/Parent").get_object()
    # Real explicit inherited declarations, not synthesized by a reader API.
    parent[N("/MediaBox")] = arr(0,0,612,792)
    del page[N("/MediaBox")]
    if mode == "inherited_crop":
        parent[N("/CropBox")] = arr(20,30,580,760)
        page[N("/TrimBox")] = arr(30,40,570,750)
    else:
        page[N("/CropBox")] = arr(10,20,600,770)
    colors = DictionaryObject({N("/UnusedPrintColor"): N("/DeviceCMYK")})
    page[N("/Resources")] = DictionaryObject({N("/ColorSpace"):colors})
    stream = DecodedStreamObject()
    stream.set_data(b"0.1 0.4 0.7 rg 80 80 120 90 re f\n")
    page[N("/Contents")] = writer._add_object(stream)
    if mode == "inherited_crop":
        intent = DictionaryObject({N("/Type"):N("/OutputIntent"),N("/S"):N("/GTS_PDFX"),
            N("/OutputConditionIdentifier"):TextStringObject("Synthetic unapproved output condition")})
        writer._root_object[N("/OutputIntents")] = ArrayObject([writer._add_object(intent)])
    with path.open("wb") as target:
        writer.write(target)

def numbers(box):
    return [float(x) for x in box]

def read_fixed(path, mode):
    reader = PdfReader(path,strict=True)
    root = reader.trailer["/Root"]
    pages = root.raw_get("/Pages").get_object()
    assert len(pages["/Kids"]) == 1
    raw = pages.raw_get("/Kids")[0].get_object()
    assert raw.raw_get("/Parent").get_object() is pages
    boxes = {}
    for key in BOXES:
        explicit = raw.get(key)
        inherited = pages.get(key) if key in ("/MediaBox","/CropBox") else None
        if explicit is not None:
            boxes[key] = {"origin":"explicit","pt":numbers(explicit)}
        elif inherited is not None:
            boxes[key] = {"origin":"inherited","pt":numbers(inherited)}
        else:
            assert key not in ("/MediaBox","/CropBox")
            boxes[key] = {"origin":"absent; default shown","pt":boxes["/CropBox"]["pt"]}
    assert boxes["/MediaBox"]["origin"] == "inherited"
    assert boxes["/CropBox"]["origin"] == ("inherited" if mode == "inherited_crop" else "explicit")
    assert boxes["/BleedBox"]["origin"] == "absent; default shown"
    assert boxes["/ArtBox"]["origin"] == "absent; default shown"
    # Flattening page APIs may include inherited keys, so do not use key
    # membership of reader.pages as a raw declaration test.
    flattened = reader.pages[0]
    assert "/MediaBox" in flattened
    assert ("/CropBox" in flattened)
    intent_refs = root.get("/OutputIntents", [])
    intent_status = "absent"
    if intent_refs:
        intent = intent_refs[0].get_object()
        assert intent["/S"] == "/GTS_PDFX" and "/DestOutputProfile" not in intent
        intent_status = "declared PDF/X intent; embedded ICC absent"
    resources = raw["/Resources"]["/ColorSpace"]
    assert resources["/UnusedPrintColor"] == "/DeviceCMYK"
    raw_stream = raw["/Contents"].get_data()
    assert raw_stream == b"0.1 0.4 0.7 rg 80 80 120 90 re f\n"
    return {"boxes":boxes,"flattened_media_membership":True,
            "flattened_crop_membership":True,
            "intent":intent_status,"declared_color_resources":["/UnusedPrintColor: /DeviceCMYK"],
            "observed_fixed_paint":["/DeviceRGB"],"conformance":"Not evaluated"}

def independent(path, report):
    with pymupdf.open(path) as doc:
        assert len(doc)==1 and not doc.is_repaired
        page=doc[0]
        parent_type,parent_ref=doc.xref_get_key(page.xref,"Parent")
        assert parent_type=="xref"
        parent=int(parent_ref.split()[0])
        for key,box in report["boxes"].items():
            typ,value=doc.xref_get_key(page.xref,key[1:])
            if box["origin"]=="explicit":
                assert typ=="array" and [float(n) for n in value.strip("[]").split()]==box["pt"]
            elif box["origin"]=="inherited":
                assert typ=="null"
                typ,value=doc.xref_get_key(parent,key[1:])
                assert typ=="array" and [float(n) for n in value.strip("[]").split()]==box["pt"]
            else:
                assert typ=="null"
        # MuPDF effective boxes are top-origin except media; our fixed media
        # origin is zero and rotation is zero. Compare in bottom-origin PDF coordinates.
        for key in BOXES:
            rect=getattr(page,key[1:].lower())
            actual=list(rect) if key=="/MediaBox" else [rect.x0,792-rect.y1,rect.x1,792-rect.y0]
            assert actual==report["boxes"][key]["pt"], (key,actual,report["boxes"][key])
        kind,value=doc.xref_get_key(doc.pdf_catalog(),"OutputIntents")
        if report["intent"]=="absent":
            assert kind=="null"
        else:
            assert kind=="array"
            intent=int(value.strip("[]").split()[0])
            assert doc.xref_get_key(intent,"S")[1]=="/GTS_PDFX"
            assert doc.xref_get_key(intent,"DestOutputProfile")[0]=="null"
        assert b" rg " in page.read_contents() and b" k " not in page.read_contents()
        assert doc.xref_get_key(page.xref,"Resources/ColorSpace/UnusedPrintColor")[1]=="/DeviceCMYK"
        pix=page.get_pixmap()
        assert min(pix.samples)<100 and max(pix.samples)==255
        return hashlib.sha256(pix.samples).hexdigest()

def main(directory):
    directory.mkdir(parents=True,exist_ok=True)
    report={"scope":"Two fixed read-only examples; no PDF/X certification or color conversion",
            "pypdf":pypdf_version,"pymupdf":pymupdf.VersionBind,"fixtures":{}}
    for mode in ("inherited_crop","explicit_crop"):
        path=directory/(mode+".pdf")
        build(path,mode)
        digest=hashlib.sha256(path.read_bytes()).hexdigest()
        result=read_fixed(path,mode)
        result["independent_raster_sha256"]=independent(path,result)
        assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
        result.update(source_sha256=digest,unchanged=True,independent_raw_and_effective_boxes=True)
        report["fixtures"][mode]=result
    print(json.dumps(report,indent=2,sort_keys=True))

if __name__=="__main__":
    main(Path(sys.argv[1]))
