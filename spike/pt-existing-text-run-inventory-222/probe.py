"""Synthetic-only bounded existing text token detection/replacement, no browser integration."""
import io
import json
import re
from hashlib import sha256

import fitz
from PIL import Image, ImageChops
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, ContentStream, DecodedStreamObject, DictionaryObject,
    IndirectObject, NameObject, NumberObject, TextStringObject, StreamObject,
)

MAX_BYTES = 65536
MAX_OPS = 64
MAX_RUNS = 8
FONT = "/Helvetica"
TOKEN = re.compile(r"[0-9]{3}\Z", re.ASCII)


def n(k):
    return NameObject(k)


def ints(vals):
    return ArrayObject([NumberObject(x) for x in vals])


def require(result, reason):
    if not result:
        raise ValueError(reason)


def intval(b):
    require(isinstance(b, NumberObject), "non-integer coordinate")
    return int(b)


def ref(obj, key):
    value = obj.raw_get(key)
    require(isinstance(value, IndirectObject), f"non-reference {key}")
    return value


def fixture(mode="normal", replacement="111"):
    w = PdfWriter()
    page = w.add_blank_page(width=200, height=160)
    control = w.add_blank_page(width=200, height=160)
    f = DictionaryObject({n("/Type"): n("/Font"), n("/Subtype"): n("/Type1"), n("/BaseFont"): n(FONT)})
    if mode == "font":
        f[n("/BaseFont")] = n("/Times-Roman")
    fref = w._add_object(f)
    font_name = "/Renamed" if mode == "rename" else "/Alpha"
    colors = bytes([255,0,0,0,255,0,0,0,255,255,255,0])
    image = DecodedStreamObject()
    image.set_data(colors)
    image.update({n("/Type"): n("/XObject"), n("/Subtype"): n("/Image"),
                  n("/Width"): NumberObject(2), n("/Height"): NumberObject(2),
                  n("/ColorSpace"): n("/DeviceRGB"), n("/BitsPerComponent"): NumberObject(8)})
    iref = w._add_object(image)
    for p in (page, control):
        p[n("/MediaBox")] = ints([0, 0, 200, 160])
        p[n("/Resources")] = DictionaryObject({
            n("/Font"): DictionaryObject({n(font_name): fref}),
            n("/XObject"): DictionaryObject({n("/Img"): iref}),
        })

    def run(t, x, y, size=16):
        return f"BT {font_name} {size} Tf 1 0 0 1 {x} {y} Tm ({t}) Tj ET"
    rows = [run(replacement, 20, 110), run("345", 100, 110), "q 20 0 0 20 50 30 cm /Img Do Q"]
    if mode == "reorder":
        rows = [run("345", 105, 100), run(replacement, 10, 120, 18), rows[-1]]
    if mode == "duplicate":
        rows[1] = run("111", 100, 110)
    if mode == "rotation":
        page[n("/Rotate")] = NumberObject(90)
    if mode == "tj":
        rows[0] = rows[0].replace("(111) Tj", "[(111)] TJ")
    if mode == "glyph":
        rows[0] = rows[0].replace("(111)", "(1?1)")
    if mode == "reflow":
        rows[0] = rows[0].replace("(111)", "(1111)")
    if mode == "overlap":
        rows[1] = run("345", 22, 110)
    if mode == "skew":
        rows[0] = rows[0].replace("1 0 0 1", "1 1 0 1")
    if mode == "extra":
        rows[0] += " q 1 1 1 rg 10 10 20 20 re f Q"
    streams = []
    for p, contents in ((page, rows), (control, [run("789", 30, 70), rows[-1]])):
        stream = DecodedStreamObject()
        stream.set_data(("\n".join(contents) + "\n").encode())
        cref = w._add_object(stream)
        streams.append(cref)
        p[n("/Contents")] = ArrayObject([cref]) if mode == "multistream" else cref
    if mode == "shared":
        control[n("/Contents")] = streams[0]
    b = io.BytesIO()
    w.write(b)
    return b.getvalue()


def extract(raw):
    require(isinstance(raw, bytes) and len(raw) <= MAX_BYTES, "input byte limit")
    reader = PdfReader(io.BytesIO(raw), strict=True)
    require(not reader.is_encrypted, "encrypted")
    root = reader.trailer["/Root"]
    require(set(root) == {"/Type", "/Pages"}, "catalog extras")
    tree = ref(root, "/Pages").get_object()
    require(set(tree) == {"/Type", "/Count", "/Kids"} and intval(tree["/Count"]) == 2, "flat two-page profile")
    kids = tree.raw_get("/Kids")
    require(isinstance(kids, ArrayObject) and len(kids) == 2, "flat two-page profile")
    seen_contents = set()
    discovered = []
    for page_num, pref in enumerate(kids):
        require(isinstance(pref, IndirectObject), "non-reference page")
        pg = pref.get_object()
        require(set(pg) <= {"/Type", "/Parent", "/MediaBox", "/Resources", "/Contents", "/Rotate"}, "page extras")
        require(pg.get("/Type") == "/Page" and ref(pg, "/Parent") == ref(root, "/Pages"), "page ancestry")
        require("/Rotate" not in pg or intval(pg.raw_get("/Rotate")) == 0, "rotation unsupported")
        require(list(map(intval, pg.raw_get("/MediaBox"))) == [0,0,200,160], "page bounds")
        resources = pg.raw_get("/Resources")
        require(isinstance(resources, DictionaryObject) and set(resources) == {"/Font","/XObject"}, "resources unsupported")
        fonts = resources.raw_get("/Font")
        require(isinstance(fonts, DictionaryObject) and len(fonts) == 1, "font resource profile")
        fname = next(iter(fonts))
        font = ref(fonts, fname).get_object()
        require(set(font) == {"/Type","/Subtype","/BaseFont"} and font.get("/Type") == "/Font"
                and font.get("/Subtype") == "/Type1" and font.get("/BaseFont") == FONT, "font/encoding unsupported")
        images = resources.raw_get("/XObject")
        require(isinstance(images, DictionaryObject) and len(images) == 1, "image resource profile")
        iname = next(iter(images))
        ir = ref(images, iname)
        im = ir.get_object()
        require(isinstance(im, StreamObject) and set(im) == {"/Type","/Subtype","/Width","/Height","/ColorSpace","/BitsPerComponent"}
                and im.get("/Type") == "/XObject" and im.get("/Subtype") == "/Image"
                and im.get("/ColorSpace") == "/DeviceRGB" and intval(im.raw_get("/BitsPerComponent")) == 8
                and intval(im.raw_get("/Width")) == intval(im.raw_get("/Height")) == 2
                and len(im.get_data()) == 12, "image format unsupported")
        cr = ref(pg, "/Contents")
        require(cr.idnum not in seen_contents, "shared content stream unsupported")
        seen_contents.add(cr.idnum)
        content = cr.get_object()
        require(isinstance(content, StreamObject) and not set(content) and len(content.get_data()) <= 4096,
                "content stream extras")
        ops = ContentStream(content, reader).operations
        require(0 < len(ops) <= MAX_OPS, "operator limit")
        objects = []
        i = 0
        while i < len(ops):
            operands, operator = ops[i]
            if operator == b"BT":
                require(i + 5 <= len(ops), "truncated text sequence")
                (bt,o0),(tf,o1),(tm,o2),(tj,o3),(et,o4) = ops[i:i+5]
                require([o0,o1,o2,o3,o4] == [b"BT",b"Tf",b"Tm",b"Tj",b"ET"]
                        and not bt and not et and len(tf)==2 and len(tm)==6 and len(tj)==1,
                        "unsupported text operators")
                require(tf[0] == fname, "font resource mismatch")
                size = intval(tf[1])
                a,b,c,d,x,y = map(intval,tm)
                require((a,b,c,d)==(1,0,0,1) and 8<=size<=24, "text transform or size unsupported")
                value = tj[0]
                require(isinstance(value, TextStringObject) and TOKEN.fullmatch(value) is not None, "glyph/reflow unsupported")
                # Conservative spacing envelope exceeds the width/height of three
                # standard Helvetica digits; refuses close or overlapping objects.
                box = [x, 160-y-size*2, x+size*3, 160-y+size]
                run = {"document_sha256": sha256(raw).hexdigest(), "page": page_num, "page_xref": pref.idnum,
                       "content_xref": cr.idnum, "operator": i+3, "text": str(value),
                       "font_resource": str(fname), "font_size": size, "baseline": [x,160-y]}
                discovered.append(run)
                objects.append(box)
                i += 5
            elif operator == b"q":
                require(i+4<=len(ops), "truncated image sequence")
                (q,o0),(cm,o1),(do,o2),(Q,o3)=ops[i:i+4]
                require([o0,o1,o2,o3]==[b"q",b"cm",b"Do",b"Q"] and not q and not Q
                        and len(cm)==6 and do==[iname], "unsupported image operators")
                a,b,c,d,x,y=map(intval,cm)
                require(b==c==0 and a==d==20, "image transform unsupported")
                objects.append([x,160-y-d,x+a,160-y])
                i+=4
            else:
                raise ValueError("unsupported operator")
        require(len(discovered) <= MAX_RUNS, "text run limit")
        for idx, box in enumerate(objects):
            require(0<=box[0]<box[2]<=200 and 0<=box[1]<box[3]<=160, "object outside page")
            require(not any(max(box[0], e[0])<min(box[2],e[2]) and max(box[1],e[1])<min(box[3],e[3])
                            for e in objects[:idx]), "overlapping/nearby geometry unsupported")
    return discovered


def replace(raw, selected, new):
    require(isinstance(new,str) and TOKEN.fullmatch(new) is not None, "glyph/reflow unsupported")
    inventory = extract(raw)
    require(selected in inventory, "stale or unknown selection")
    require(new != selected["text"], "no-op replacement")
    # Standard Helvetica digits share width, and three digits remain three.
    # No substitution of any other glyph or font encoding is attempted.
    w = PdfWriter(clone_from=io.BytesIO(raw))
    pg = w.pages[selected["page"]]
    stream = ContentStream(pg.get_contents(), w)
    operands, operator = stream.operations[selected["operator"]]
    require(operator == b"Tj" and operands == [selected["text"]], "source run changed")
    stream.operations[selected["operator"]] = ([TextStringObject(new)], b"Tj")
    pg.replace_contents(stream)
    b = io.BytesIO()
    w.write(b)
    return b.getvalue()


def image_for(page):
    pix=page.get_pixmap(matrix=fitz.Matrix(2,2), alpha=False,colorspace=fitz.csRGB)
    return Image.frombytes("RGB",(pix.width,pix.height),pix.samples)


def independent(raw, candidate, reference, selected, new):
    with fitz.open(stream=raw,filetype="pdf") as s, fitz.open(stream=candidate,filetype="pdf") as c, fitz.open(stream=reference,filetype="pdf") as r:
        page_idx = selected["page"]
        baseline = selected["baseline"]
        def spans(doc,p):
            return [span for block in doc[p].get_text("dict")["blocks"] if block["type"]==0
                    for line in block["lines"] for span in line["spans"]]
        actual = spans(c,page_idx)
        before = spans(s,page_idx)
        target = [x for x in before if list(x["origin"]) == baseline]
        replaced = [x for x in actual if list(x["origin"]) == baseline]
        assert len(target)==len(replaced)==1
        exact_text = target[0]["text"]==selected["text"] and replaced[0]["text"]==new
        unaffected_text = [(x["origin"],x["text"],x["bbox"]) for x in before if list(x["origin"])!=baseline] == [(x["origin"],x["text"],x["bbox"]) for x in actual if list(x["origin"])!=baseline]
        actual_image = image_for(c[page_idx])
        expected_image = image_for(r[page_idx])
        original_image = image_for(s[page_idx])
        diff = ImageChops.difference(actual_image,original_image).getbbox()
        rect = target[0]["bbox"]
        confined = bool(diff and diff[0]>=int(rect[0]*2)-2 and diff[1]>=int(rect[1]*2)-2
                       and diff[2]<=int(rect[2]*2)+2 and diff[3]<=int(rect[3]*2)+2)
        sr = s[page_idx].get_contents()
        cr = c[page_idx].get_contents()
        assert len(sr)==len(cr)==1
        source_ops=s.xref_stream(sr[0]).split()
        candidate_ops=c.xref_stream(cr[0]).split()
        expected_ops=r.xref_stream(r[page_idx].get_contents()[0]).split()
        # Independent MuPDF decodes both streams. Only the selected operand
        # differs, even when the same digit string occurs in another run.
        changes = [(a,b) for a,b in zip(source_ops,candidate_ops) if a!=b]
        raw_replaced = (len(source_ops)==len(candidate_ops) and candidate_ops==expected_ops
                        and changes==[(f"({selected['text']})".encode(),f"({new})".encode())])
        def marker_count(doc, text):
            pattern=rb"\("+text.encode()+rb"\)\s+Tj"
            return sum(len(re.findall(pattern,doc.xref_stream(xref)))
                       for xref in range(1,doc.xref_length()) if doc.xref_is_stream(xref))
        source_images = s[page_idx].get_image_info(xrefs=True)
        candidate_images = c[page_idx].get_image_info(xrefs=True)
        assert len(source_images)==len(candidate_images)==1
        return {
            "selected_text_at_original_origin":exact_text,
            "only_selected_stream_operand_changed":raw_replaced,
            "old_operand_occurrence_reduced_by_one":marker_count(c,selected["text"])==marker_count(s,selected["text"])-1,
            "unaffected_page_stream_bytes":s.xref_stream(s[1-page_idx].get_contents()[0])==c.xref_stream(c[1-page_idx].get_contents()[0]),
            "unaffected_image_stream_bytes":s.xref_stream(source_images[0]["xref"])==c.xref_stream(candidate_images[0]["xref"]),
            "other_text_geometry_and_contents":unaffected_text,
            "font_size_and_geometry_unchanged":replaced[0]["font"]==target[0]["font"] and replaced[0]["size"]==target[0]["size"] and all(abs(x-y)<0.001 for x,y in zip(replaced[0]["bbox"],target[0]["bbox"])),
            "independent_reference_pixels":ImageChops.difference(actual_image,expected_image).getbbox() is None,
            "changed_pixels_confined":confined,
            "unaffected_page_pixels":ImageChops.difference(image_for(s[1-page_idx]),image_for(c[1-page_idx])).getbbox() is None,
            "image_geometry_preserved":[x["bbox"] for x in s[page_idx].get_image_info()]==[x["bbox"] for x in c[page_idx].get_image_info()],
        }


def overlay(raw, selection, new):
    with fitz.open(stream=raw,filetype="pdf") as d:
        page=d[selection["page"]]
        hit=page.search_for(selection["text"])[0]
        page.draw_rect(hit,color=None,fill=(1,1,1))
        page.insert_text(selection["baseline"],new,fontname="helv",fontsize=selection["font_size"])
        return d.tobytes(garbage=4,no_new_id=True)


def main():
    report={"scope":"synthetic-only bounded standard Helvetica digit run replacement","positive":{},"refusals":{}}
    for mode in ("normal","rename","reorder","duplicate"):
        raw=fixture(mode)
        original_sha=sha256(raw).hexdigest()
        runs=extract(raw)
        selected=next(x for x in runs if x["page"]==0 and x["text"]=="111")
        out=replace(raw, selected, "222")
        expected=fixture(mode,"222")
        checks=independent(raw,out,expected,selected,"222")
        assert all(checks.values()), (mode,checks)
        after = extract(out)
        assert [x["text"] for x in after] == ["222" if x==selected else x["text"] for x in runs]
        # Independent extraction also establishes the target at the original origin.
        assert sha256(raw).hexdigest()==original_sha
        assert "/Prev" not in PdfReader(io.BytesIO(out)).trailer and out.count(b"startxref")==1
        report["positive"][mode]={"source_sha256":original_sha,"output_sha256":sha256(out).hexdigest(),"selection":selected,"checks":checks,"single_revision":True}
    raw=fixture()
    selected=extract(raw)[0]
    negative=overlay(raw,selected,"222")
    with fitz.open(stream=negative,filetype="pdf") as doc:
        assert "111" in doc[0].get_text()
    with fitz.open(stream=negative,filetype="pdf") as doc, fitz.open(stream=fixture(replacement="222"),filetype="pdf") as refdoc:
        assert ImageChops.difference(image_for(doc[0]),image_for(refdoc[0])).getbbox() is None
    try:
        extract(negative)
    except (ValueError, KeyError) as exc:
        report["overlay_negative"]={"old_text_extracted":True,"visual_reference_exact":True,"refused":str(exc)}
    else:
        raise AssertionError("overlay unexpectedly accepted")
    for mode in ("font","rotation","tj","glyph","reflow","overlap","skew","extra","multistream","shared"):
        try:
            extract(fixture(mode))
        except (ValueError,KeyError) as exc:
            report["refusals"][mode]=str(exc)
        else:
            raise AssertionError(f"unexpected admission {mode}")
    for mode, source, replacement in (("stale",fixture("rename"),"222"),("unsupported_replacement",raw,"22€"),("length_change",raw,"2222"),("no_op",raw,"111")):
        try:
            replace(source,selected,replacement)
        except (ValueError,KeyError) as exc:
            report["refusals"][mode]=str(exc)
        else:
            raise AssertionError(mode)
    print(json.dumps(report,indent=2,sort_keys=True))


if __name__=="__main__":
    main()
