"""Independent read-only verification of the known authored in-memory fixture."""
import base64
import hashlib
import io
import json
import sys
import fitz
import pypdf

assert fitz.VersionBind=="1.26.6" and pypdf.__version__=="6.21.4"
data=json.load(sys.stdin)
assert set(data) in ({"source"},{"source","output","overlay"})
payload={k:base64.b64decode(v,validate=True) for k,v in data.items()}
assert all(0<len(b)<=24576 for b in payload.values())
before=b"q 60 0 0 40 20 100 cm /ImShared Do Q\nq 60 0 0 40 110 100 cm /ImShared Do Q\nq 0 0 1 rg 200 100 40 40 re f Q\n"
after=b"q 60 0 0 40 20 100 cm /ImReplacement Do Q\nq 60 0 0 40 110 100 cm /ImShared Do Q\nq 0 0 1 rg 200 100 40 40 re f Q\n"
page2=b"q 60 0 0 40 30 60 cm /ImShared Do Q\nq 0 0 1 rg 160 60 40 40 re f Q\n"
old_rgb=(220,30,30);new_rgb=(30,180,60);blue=(0,0,255)
def digest(b):return hashlib.sha256(b).hexdigest()
assert digest(payload["source"])=="56247a29176752d034652d9ea9ef2901a6314024967c7f34ae5ffb4a7dd882b1","not frozen original synthetic source"
def one(items):
    assert len(items)==1
    return items[0]
def source_structure(raw):
    doc=pypdf.PdfReader(io.BytesIO(raw),strict=True)
    assert len(doc.pages)==2
    p1,p2=doc.pages
    rr1=p1.raw_get("/Resources");rr2=p2.raw_get("/Resources")
    assert rr1.idnum==rr2.idnum
    x=p1["/Resources"]["/XObject"]
    assert set(x.keys())=={"/ImShared"}
    old=x.raw_get("/ImShared")
    assert old.get_object().get_data()==bytes(old_rgb)*16
    assert old.get_object()["/Width"]==4 and old.get_object()["/Height"]==4
    a,b=p1.raw_get("/Contents"),p2.raw_get("/Contents")
    assert a.idnum!=b.idnum and a.get_object().get_data()==before and b.get_object().get_data()==page2
    return rr1.idnum,old.idnum,a.idnum,b.idnum
def geometry(doc):
    assert not doc.is_repaired and len(doc)==2
    assert [(tuple(p.rect),p.rotation) for p in doc]==[((0,0,300,200),0),((0,0,300,200),0)]
def im_locations(page):
    return [(im["xref"],tuple(im["bbox"])) for im in page.get_image_info(xrefs=True)]
def render(page):return page.get_pixmap(alpha=False)
shared,old,a,b=source_structure(payload["source"])
with fitz.open(stream=payload["source"],filetype="pdf") as src:
    geometry(src)
    selected=(20,60,80,100);second=(110,60,170,100);other=(30,100,90,140)
    assert im_locations(src[0])==[(old,selected),(old,second)]
    assert im_locations(src[1])==[(old,other)]
    s1,s2=render(src[0]),render(src[1])
    assert s1.pixel(40,80)==old_rgb and s1.pixel(130,80)==old_rgb
    assert s1.pixel(220,80)==blue and s2.pixel(50,120)==old_rgb and s2.pixel(180,120)==blue
    preview={"old_image_xref":old,"shared_resource_xref":shared,"selected_pdf_box":[20,100,60,40],
             "image_placements_page1":2,"image_placements_page2":1,"selected_and_unselected_original_pixels_verified":True}
    if "output" not in payload:
        print(json.dumps(preview))
    else:
        edited=pypdf.PdfReader(io.BytesIO(payload["output"]),strict=True)
        p1,p2=edited.pages
        assert p1.raw_get("/Contents").idnum==a and p2.raw_get("/Contents").idnum==b
        assert p1["/Contents"].get_data()==after and p2["/Contents"].get_data()==page2
        assert p1.raw_get("/Resources").idnum!=shared and p2.raw_get("/Resources").idnum==shared
        refs1=p1["/Resources"]["/XObject"];refs2=p2["/Resources"]["/XObject"]
        assert set(refs1.keys())=={"/ImShared","/ImReplacement"} and set(refs2.keys())=={"/ImShared"}
        assert refs1.raw_get("/ImShared").idnum==old and refs2.raw_get("/ImShared").idnum==old
        assert refs1["/ImShared"].get_data()==bytes(old_rgb)*16
        new=refs1.raw_get("/ImReplacement");assert new.idnum!=old
        assert new.get_object().get_data()==bytes(new_rgb)*16
        ol=pypdf.PdfReader(io.BytesIO(payload["overlay"]),strict=True)
        assert ol.pages[0].raw_get("/Resources").idnum==shared
        assert set(ol.pages[0]["/Resources"]["/XObject"].keys())=={"/ImShared"}
        assert ol.pages[0]["/Contents"].get_data().startswith(before)
        assert ol.pages[0]["/Contents"].get_data()!=after
        assert ol.pages[0]["/Contents"].get_data().count(b"/ImShared Do")==2
        with fitz.open(stream=payload["output"],filetype="pdf") as out,fitz.open(stream=payload["overlay"],filetype="pdf") as cover:
            geometry(out);geometry(cover)
            assert im_locations(out[0])==[(new.idnum,selected),(old,second)]
            assert im_locations(out[1])==[(old,other)]
            assert im_locations(cover[0])==[(old,selected),(old,second)]
            o1,o2=render(out[0]),render(out[1]);c1,c2=render(cover[0]),render(cover[1])
            assert o1.pixel(40,80)==new_rgb and o1.pixel(130,80)==old_rgb and o1.pixel(220,80)==blue
            assert o2.samples==s2.samples and c2.samples==s2.samples
            changed=0
            for y in range(200):
                for x in range(300):
                    if s1.pixel(x,y)!=o1.pixel(x,y):
                        assert 20<=x<80 and 60<=y<100
                        changed+=1
            assert changed==60*40
            assert c1.samples==o1.samples,"overlay must be visually identical for the negative control"
            print(json.dumps({"readers":{"pypdf":pypdf.__version__,"PyMuPDF":fitz.VersionBind},
                "selected_old_invocation_replaced_not_appended":True,
                "page_local_resource_dictionary_copy_on_write":True,"new_image_xref":new.idnum,
                "original_shared_image_preserved_for_unselected_placements":True,
                "selected_box_only_changed_pixels":changed,"page2_stream_and_raster_unchanged":True,
                "adjacent_vector_and_other_placement_pixels_unchanged":True,
                "overlay_raster_equal_but_old_invocation_remains":True,
                "page1_render_sha256":digest(o1.samples),"page2_render_sha256":digest(o2.samples)}))
