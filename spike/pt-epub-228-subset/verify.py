"""Independent ZIP/XML source checks and PDF content/geometry verification."""
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
from lxml import etree
from PIL import Image
import fitz

fixtures,out=map(Path,sys.argv[1:3])
def sha(b):return hashlib.sha256(b).hexdigest()
assert fitz.VersionBind=="1.26.6" and etree.LXML_VERSION[:3]==(6,1,1)
hashes={
 "original.epub":"dc1bc029f9d2793b5688827168bb6a44116e7d3ba963c3cdbf557e7501287fd1",
 "scripted-marker.epub":"e075575048f8fe10ba7c8f96ea7dfdc8be332cee2a63f6be2f46156baba5f95a",
 "remote-marker.epub":"5a7dfdfb5f9368dafee28fe9eda2a619277baf03e368e8669b7300e2f74fe08f",
 "fixed-layout-marker.epub":"08dd79fd49a9ca3ce0d718fe09c7d93f9605491225654f22e2c4736c84eb5100",
 "encryption-marker.epub":"6938788775f072451fea6f04e67acdd508eec78a6a2fc9edceddba57d4d43e12",
}
for file,digest in hashes.items():
    p=fixtures/file
    assert p.stat().st_size<=65536 and sha(p.read_bytes())==digest,"not frozen self-authored source"
NS={"c":"urn:oasis:names:tc:opendocument:xmlns:container","o":"http://www.idpf.org/2007/opf",
    "x":"http://www.w3.org/1999/xhtml","epub":"http://www.idpf.org/2007/ops",
    "dc":"http://purl.org/dc/elements/1.1/"}
def parse(z,path):
    data=z.read(path);assert len(data)<=8192
    root=etree.fromstring(data,parser=etree.XMLParser(resolve_entities=False,no_network=True,load_dtd=False))
    assert not root.getroottree().docinfo.doctype
    return root
def one(items):
    assert len(items)==1
    return items[0]
with zipfile.ZipFile(fixtures/"original.epub") as z:
    assert z.testzip() is None
    info=z.infolist()
    assert info[0].filename=="mimetype" and z.read("mimetype")==b"application/epub+zip"
    assert all(i.compress_type==zipfile.ZIP_STORED and not (i.flag_bits&1) and not i.extra for i in info)
    assert len(info)==7 and "META-INF/encryption.xml" not in z.namelist()
    container=parse(z,"META-INF/container.xml")
    root=one(container.xpath("//c:rootfile",namespaces=NS))
    assert root.get("full-path")=="EPUB/package.opf" and root.get("media-type")=="application/oebps-package+xml"
    opf=parse(z,root.get("full-path"))
    assert opf.get("version")=="3.0"
    assert one(opf.xpath("//dc:title",namespaces=NS)).text=="Original fictional notes"
    manifest={i.get("id"):(i.get("href"),i.get("media-type")) for i in opf.xpath("./o:manifest/o:item",namespaces=NS)}
    assert len(manifest)==4 and manifest["diagram"]==("diagram.png","image/png")
    chapters=[manifest[i.get("idref")][0] for i in opf.xpath("./o:spine/o:itemref",namespaces=NS)]
    assert chapters==["chapter-b.xhtml","chapter-a.xhtml"]
    assert z.namelist().index("EPUB/chapter-a.xhtml") < z.namelist().index("EPUB/chapter-b.xhtml")
    nav=parse(z,"EPUB/nav.xhtml")
    assert [a.get("href") for a in nav.xpath("//x:nav[@epub:type='toc']//x:a",namespaces=NS)]==chapters
    chapter_words=[]; bold_text=[]
    for href in chapters:
        doc=parse(z,"EPUB/"+href)
        assert not doc.xpath("//x:script|//x:style|//x:link|//x:iframe",namespaces=NS)
        body=one(doc.xpath("//x:body",namespaces=NS))
        chapter_words.append(" ".join("".join(item.itertext()) for item in body).split())
        bold_text.extend("".join(item.itertext()) for item in body.xpath("./x:h1|./x:p/x:strong",namespaces=NS))
    assert chapters[0]=="chapter-b.xhtml" and bold_text==["Harbor Notes","Garden Notes","Fictional closing observation"]
    img_element=one(parse(z,"EPUB/chapter-b.xhtml").xpath("//x:img",namespaces=NS))
    assert img_element.get("src")==manifest["diagram"][0] and img_element.get("alt")
    source_image=Image.open(io.BytesIO(z.read("EPUB/"+img_element.get("src"))))
    assert source_image.size==(64,32)
    left,right=source_image.getpixel((8,8)),source_image.getpixel((56,8))
    assert left==(20,150,80) and right==(240,130,20)
for fname,prop in [("scripted-marker.epub","scripted"),("remote-marker.epub","remote-resources")]:
    with zipfile.ZipFile(fixtures/fname) as z:
        meta=parse(z,"EPUB/package.opf")
        flagged=one(meta.xpath("//o:item[@id='b']",namespaces=NS));assert flagged.get("properties")==prop
        # The chapter contents themselves are identical and inert; no script or external URL target.
        original=parse(z,"EPUB/chapter-b.xhtml")
        assert not original.xpath("//x:script|//x:iframe|//x:link",namespaces=NS)
        assert all(not attr.startswith(("http:","https:","//")) for attr in original.xpath("//@src|//@href"))
with zipfile.ZipFile(fixtures/"fixed-layout-marker.epub") as z:
    assert one(parse(z,"EPUB/package.opf").xpath("//o:meta[@property='rendition:layout']",namespaces=NS)).text=="pre-paginated"
with zipfile.ZipFile(fixtures/"encryption-marker.epub") as z:
    assert len(parse(z,"META-INF/encryption.xml"))==0
    assert all(not (i.flag_bits&1) for i in z.infolist())
def verify_pdf(path):
    assert path.stat().st_size<=65536
    with fitz.open(path) as doc:
        assert not doc.is_repaired and len(doc)==3
        assert all(tuple(p.rect)==(0.0,0.0,612.0,792.0) for p in doc)
        assert (" ".join(doc[i].get_text() for i in (0,1))).split()==chapter_words[0]
        assert doc[2].get_text().split()==chapter_words[1]
        assert doc[0].get_text().splitlines()[0]=="Harbor Notes"
        assert doc[1].get_text().splitlines()[0]=="Harbor entry 21: a fictional marker."
        assert doc[2].get_text().splitlines()[0]=="Garden Notes"
        # Independent text/bounds and emphasis checks; title and explicit strong use bold.
        bold_found=[]
        images=[]; page_hashes=[]
        for i,p in enumerate(doc):
            for block in p.get_text("dict")["blocks"]:
                if block["type"]!=0:continue
                for line in block["lines"]:
                    for span in line["spans"]:
                        box=fitz.Rect(span["bbox"])
                        assert 47<=box.x0 and box.x1<=565 and 47<=box.y0 and box.y1<=745,box
                        if "Bold" in span["font"]:
                            bold_found.append(span["text"])
            for im in p.get_image_info():images.append((i,im))
            pix=p.get_pixmap(alpha=False)
            pix.save(out/(path.name+f".page{i+1}.png"))
            page_hashes.append(sha(pix.samples))
        assert bold_found==bold_text
        index,image=one(images);assert index==0 and (image["width"],image["height"])==(64,32)
        box=fitz.Rect(image["bbox"]);assert box.width==144 and box.height==72
        assert 47<=box.x0 and box.x1<=565 and 47<=box.y0 and box.y1<=745
        assert one(doc[0].search_for("Harbor entry 12: a fictional marker.")).y1 < box.y0
        assert one(doc[0].search_for("Harbor entry 13: a fictional marker.")).y0 > box.y1
        pix=doc[0].get_pixmap(alpha=False)
        assert pix.pixel(round(box.x0+18),round(box.y0+18))==left
        assert pix.pixel(round(box.x1-18),round(box.y0+18))==right
        return page_hashes,tuple(box)
first,box=verify_pdf(out/"result.pdf");repeat,box2=verify_pdf(out/"repeat.pdf")
assert first==repeat and box==box2
print(json.dumps({"reader":f"PyMuPDF {fitz.VersionBind}","source_reader":"stdlib zipfile and lxml 6.1.1",
                  "source_package_spine_nav_order":chapters,"source_archive_order_differs":True,
                  "source_no_encryption_marker_or_zip_encryption":True,"negative_markers_inert_verified":True,
                  "exact_chapter_words_and_pagination_verified":True,"page_counts":[2,1],
                  "bold_headings_and_strong_verified":True,"all_text_and_image_in_bounds":True,
                  "source_image_pixels_and_position_verified":True,"rendered_image_bbox":box,
                  "first_pdf_sha256":sha((out/"result.pdf").read_bytes()),
                  "repeat_pdf_sha256":sha((out/"repeat.pdf").read_bytes()),"render_page_sha256":first,
                  "repeat_render_matches":True},indent=2))
