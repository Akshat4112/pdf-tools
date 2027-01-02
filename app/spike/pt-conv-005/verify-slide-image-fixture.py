"""Reproducible, disposable synthetic end-to-end PPTX research fixture.

Runs the repo's existing Node placement/shell/graph/package modules, Poppler
rasterization and independent PyMuPDF/python-pptx/ZIP checks. No external input.
Optional target-program check only if LibreOffice is installed locally.
"""
from io import BytesIO
from pathlib import Path
import hashlib
import json
import posixpath
import shutil
import subprocess
import tempfile
import xml.etree.ElementTree as ET
import zipfile

import fitz
from PIL import Image, ImageChops, ImageStat
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

HERE = Path(__file__).resolve().parent
EMU = (12192000, 6858000)
ORDER = [3, 1, 4, 2]
DIMS = [(288,432), (432,288), (288,288), (432,288)]
COLORS = [(1,0,0), (0,1,0), (0,0,1), (1,0,1)]
NS = {"p": "http://schemas.openxmlformats.org/presentationml/2006/main",
      "a": "http://schemas.openxmlformats.org/drawingml/2006/main"}
REL = "{http://schemas.openxmlformats.org/package/2006/relationships}"


def run(*args, **kwargs):
    result = subprocess.run(args, capture_output=True, timeout=90, **kwargs)
    if result.returncode:
        raise RuntimeError(result.stderr.decode(errors="replace"))
    return result


def make_pdf(path):
    with fitz.open() as pdf:
        for index, (width, height) in enumerate(DIMS):
            # Fourth page: portrait visible crop rotated 90 degrees, nonzero offset.
            crop = fitz.Rect(36, 24, 324, 456) if index == 3 else fitz.Rect(0,0,width,height)
            page = pdf.new_page(width=360 if index == 3 else width,
                                height=504 if index == 3 else height)
            for x, y, color in [(crop.x0+18,crop.y0+18,COLORS[0]),
                                (crop.x1-42,crop.y0+18,COLORS[1]),
                                (crop.x0+18,crop.y1-42,COLORS[2]),
                                (crop.x1-42,crop.y1-42,COLORS[3])]:
                page.draw_rect(fitz.Rect(x,y,x+24,y+24),color=None,fill=color)
            # Unique page-identifying visual mark; no actual user material.
            x, y = crop.x0+60+index*24, crop.y0+90
            page.draw_rect(fitz.Rect(x,y,x+30,y+48),color=None,fill=(0,0,0))
            if index == 3:
                page.set_cropbox(crop)
                page.set_rotation(90)
        pdf.save(path,garbage=4,deflate=True)


def check_graph(archive):
    assert archive.testzip() is None
    names = archive.namelist()
    assert len(names) == len(set(names))
    for name in names:
        assert archive.getinfo(name).compress_type == zipfile.ZIP_STORED
        if not name.endswith(".rels"):
            continue
        root = ET.fromstring(archive.read(name))
        base = "" if name == "_rels/.rels" else posixpath.dirname(posixpath.dirname(name))
        ids = set()
        for rel in root.findall(REL+"Relationship"):
            assert rel.get("Id") not in ids and rel.get("TargetMode") is None
            ids.add(rel.get("Id"))
            resolved = posixpath.normpath(posixpath.join(base, rel.get("Target")))
            assert resolved in names


def color_bounds(image, color, tolerance=0):
    # Pillow threshold per channel; avoid expensive full image Python loops.
    components = image.convert("RGB").split()
    masks = [channel.point(lambda p: 255 if abs(p-target)<=tolerance else 0)
             for channel,target in zip(components,color)]
    return ImageChops.multiply(ImageChops.multiply(masks[0],masks[1]),masks[2]).getbbox()


def check_pixels(image, reference):
    """Independent PDF renderer comparison, not byte equality across engines."""
    assert image.size == reference.size
    diff = ImageChops.difference(image.convert("RGB"),reference.convert("RGB"))
    # Synthetic axis-aligned solid shapes only. A 1 px engine boundary difference
    # is allowed, but lost/reordered/rotated markers must fail.
    assert max(ImageStat.Stat(diff).mean) < 1.0
    for color in [(255,0,0),(0,255,0),(0,0,255),(255,0,255),(0,0,0)]:
        a,b = color_bounds(image,color),color_bounds(reference,color)
        assert a is not None and b is not None
        assert max(abs(x-y) for x,y in zip(a,b)) <= 2


def check_deck(path, pdf, directory, dpi, order):
    presentation = Presentation(path)
    assert (presentation.slide_width,presentation.slide_height)==EMU
    assert len(presentation.slides)==len(order)
    with zipfile.ZipFile(path) as archive:
        check_graph(archive)
        media = [n for n in archive.namelist() if n.startswith("ppt/media/")]
        assert len(media) == len(order)
        for i, (slide, page_no) in enumerate(zip(presentation.slides,order),1):
            assert len(slide.shapes)==1
            shape=slide.shapes[0]
            assert shape.shape_type == MSO_SHAPE_TYPE.PICTURE
            assert not shape.has_text_frame
            png = (directory/f"page-{dpi}-{page_no}.png").read_bytes()
            assert shape.image.blob == png, "slide image differs from selected source page"
            assert archive.read(f"ppt/media/image{i}.png")==png
            xml = ET.fromstring(archive.read(f"ppt/slides/slide{i}.xml"))
            assert len(xml.findall(".//p:pic",NS))==1 and not xml.findall(".//a:t",NS)
            assert not xml.findall(".//p:sp",NS)
            with Image.open(BytesIO(png)) as image:
                expected_width,expected_height = DIMS[page_no-1]
                assert image.size == (expected_width*dpi//72,expected_height*dpi//72)
                pixmap = pdf[page_no-1].get_pixmap(dpi=dpi,alpha=False)
                reference = Image.frombytes("RGB",(pixmap.width,pixmap.height),pixmap.samples)
                check_pixels(image,reference)
                scale = min(EMU[0]/image.width,EMU[1]/image.height)
                w,h = round(image.width*scale),round(image.height*scale)
                expected = ((EMU[0]-w)//2,(EMU[1]-h)//2,w,h)
                actual = (shape.left,shape.top,shape.width,shape.height)
                assert actual == expected
                assert shape.left >= 0 and shape.top >= 0
                assert shape.left+shape.width<=EMU[0] and shape.top+shape.height<=EMU[1]
    return {"dpi":dpi,"order":order,"slides":len(order),
            "sha256":hashlib.sha256(path.read_bytes()).hexdigest()}


def check_wrong_page_order(path, pdf, directory, dpi):
    """Negative: swap same-shaped selected pages, leaving package structure valid."""
    # ORDER positions 3 and 4 are source pages 4 and 2, both 432×288 pt.
    first, second = "ppt/media/image3.png", "ppt/media/image4.png"
    wrong = directory/f"wrong-order-{dpi}.pptx"
    with zipfile.ZipFile(path) as source, zipfile.ZipFile(wrong, "x", compression=zipfile.ZIP_STORED) as target:
        a, b = source.read(first), source.read(second)
        assert a != b
        with Image.open(BytesIO(a)) as ai, Image.open(BytesIO(b)) as bi:
            assert ai.size == bi.size
        for item in source.infolist():
            content = b if item.filename == first else a if item.filename == second else source.read(item.filename)
            target.writestr(item, content)
    with zipfile.ZipFile(wrong) as archive:
        check_graph(archive)
        assert archive.read(first) == b and archive.read(second) == a
    original, corrupt = Presentation(path), Presentation(wrong)
    assert (corrupt.slide_width,corrupt.slide_height)==EMU and len(corrupt.slides)==len(ORDER)
    for expected,actual in zip(original.slides,corrupt.slides):
        assert len(actual.shapes)==1 and actual.shapes[0].shape_type==MSO_SHAPE_TYPE.PICTURE
        assert not actual.shapes[0].has_text_frame
        x,y=expected.shapes[0],actual.shapes[0]
        assert (x.left,x.top,x.width,x.height)==(y.left,y.top,y.width,y.height)
    # This proves a structurally valid deck, matching counts and dimensions,
    # is not sufficient to guarantee the requested visible page sequence.
    try:
        check_deck(wrong,pdf,directory,dpi,ORDER)
    except AssertionError as error:
        assert str(error)=="slide image differs from selected source page"
    else:
        raise AssertionError("wrong slide order unexpectedly accepted")
    # Also compare the decoded swapped slide with the independent MuPDF
    # source raster; this is not just a ZIP member name or byte check.
    with Image.open(BytesIO(corrupt.slides[2].shapes[0].image.blob)) as image:
        pix=pdf[ORDER[2]-1].get_pixmap(dpi=dpi,alpha=False)
        reference=Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
        assert image.size==reference.size
        try:
            check_pixels(image,reference)
        except AssertionError:
            pass
        else:
            raise AssertionError("wrong selected-page visual content unexpectedly accepted")
    return {"dpi":dpi,"order":ORDER,"swapped_source_pages":[4,2],
            "matching_graph_count_dimensions_and_picture_placement":True,
            "rejected_by_exact_selected_image_bytes":True,
            "rejected_by_independent_selected_page_pixels":True}


def optional_impress(path, directory, expected):
    executable = shutil.which("libreoffice") or shutil.which("soffice")
    if executable is None:
        return "not_run_not_installed"
    output = directory/"impress"
    output.mkdir(exist_ok=True)
    profile = (directory/"lo-profile").as_uri()
    run(executable, "-env:UserInstallation="+profile,"--headless","--convert-to",
        "pdf","--outdir",str(output),str(path))
    with fitz.open(output/(path.stem+".pdf")) as converted:
        assert len(converted)==expected
        for page,slide in zip(converted,Presentation(path).slides):
            assert len(page.get_image_info())==1 and not page.get_text().strip()
            shape=slide.shapes[0]
            scale=12700 # EMU per PDF point.
            expected_box=tuple(v/scale for v in (shape.left,shape.top,
                                                 shape.left+shape.width,shape.top+shape.height))
            assert max(abs(a-b) for a,b in zip(page.get_image_info()[0]["bbox"],expected_box))<1.0
            assert abs(page.rect.width-EMU[0]/scale)<1 and abs(page.rect.height-EMU[1]/scale)<1
            pix=page.get_pixmap(dpi=72,alpha=False)
            actual=Image.frombytes("RGB",(pix.width,pix.height),pix.samples)
            expected=Image.new("RGB",actual.size,"white")
            x0,y0,x1,y1=map(round,expected_box)
            with Image.open(BytesIO(shape.image.blob)) as image:
                expected.paste(image.convert("RGB").resize((x1-x0,y1-y0)),(x0,y0))
            for color in [(255,0,0),(0,255,0),(0,0,255),(255,0,255),(0,0,0)]:
                a,b=color_bounds(actual,color,25),color_bounds(expected,color,25)
                assert a is not None and b is not None
                assert max(abs(x-y) for x,y in zip(a,b))<=3
    return "reopened_reexported_image_only_geometry_and_markers"


def main():
    with tempfile.TemporaryDirectory(prefix="pptx-synthetic-") as temp:
        directory=Path(temp)
        source=directory/"source.pdf"
        make_pdf(source)
        for dpi in [96,150]:
            for page_no in [1,2,3,4]:
                prefix=directory/f"page-{dpi}-{page_no}"
                run("pdftoppm","-f",str(page_no),"-l",str(page_no),"-r",str(dpi),
                    "-cropbox","-png","-singlefile",str(source),str(prefix))
        run("node",str(HERE/"slide-image-fixture.mjs"),str(directory))
        receipts=[]
        negative_receipts=[]
        with fitz.open(source) as pdf:
            assert len(pdf)==4
            assert pdf[3].rotation==90 and pdf[3].cropbox.x0==36
            for dpi in [96,150]:
                for label,order in [("one",ORDER[:1]),("four",ORDER)]:
                    path=directory/f"deck-{dpi}-{label}.pptx"
                    result=check_deck(path,pdf,directory,dpi,order)
                    result["impress"]=optional_impress(path,directory,len(order))
                    receipts.append(result)
                negative_receipts.append(check_wrong_page_order(directory/f"deck-{dpi}-four.pptx",pdf,directory,dpi))
        print(json.dumps({"state":"synthetic_research_only","decks":receipts,"wrong_order_negative_controls":negative_receipts},indent=2))


if __name__=="__main__":
    main()
