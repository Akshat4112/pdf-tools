"""Fixed authored text replacement experiment. No input arguments or user PDFs.

This locally installed research engine is not an approved browser dependency.
The fixture is a single known standard Helvetica run, not generic text editing.
"""
from io import BytesIO
from pathlib import Path
import hashlib
import json
import re
import subprocess
import sys
import tempfile

import fitz
from PIL import Image, ImageChops
from pypdf import PdfReader
from pypdf.generic import ContentStream, IndirectObject, StreamObject, TextStringObject, ByteStringObject

OLD = "DEMO SLOT 111"
NEW = "DEMO SLOT 222"
NEIGHBOR = "Fictional neighbor stays"
CONTROL = "Second imaginary page"
BASELINE = fitz.Point(42, 84)
FONT = "helv"
SIZE = 16


def make_document(text, target_font=FONT):
    """Author a fresh deterministic fictional two-page PDF."""
    with fitz.open() as doc:
        page = doc.new_page(width=360,height=240)
        page.insert_text((42,36),"Fictional layout experiment",fontname=FONT,fontsize=12)
        page.insert_text(BASELINE,text,fontname=target_font,fontsize=SIZE)
        page.insert_text((215,84),NEIGHBOR,fontname=FONT,fontsize=9)
        page.draw_rect(fitz.Rect(42,130,280,150),color=(0,0,1),fill=(.3,.7,.9))
        page = doc.new_page(width=300,height=200)
        page.insert_text((30,60),CONTROL,fontname=FONT,fontsize=14)
        return doc.tobytes(garbage=4,deflate=True,no_new_id=True)


def rewrite_fixed(source, replacement):
    # This gate accepts only the fully authored known fixture, never an
    # arbitrary document or caller-provided digest/allowlist.
    if source != make_document(OLD):
        raise ValueError("Only the fixed authored PDF is admitted")
    if not isinstance(replacement,str) or not re.fullmatch(r"DEMO SLOT [0-9]{3}",replacement):
        raise ValueError("Unsupported text, glyph or reflow profile")
    if replacement == OLD:
        raise ValueError("No replacement selected")
    font = fitz.Font(fontname=FONT)
    if abs(font.text_length(replacement,fontsize=SIZE)-font.text_length(OLD,fontsize=SIZE))>1e-6:
        raise ValueError("Replacement width differs; reflow not supported")
    with fitz.open(stream=source,filetype="pdf") as doc:
        page = doc[0]
        hits = page.search_for(OLD)
        if len(hits)!=1:
            raise ValueError("Expected one known text run")
        rect=hits[0]
        # Actual removal, preserving unrelated images and vector objects.
        # No white-box substitute, and only the single known baseline/font.
        page.add_redact_annot(rect,fill=False,cross_out=False)
        if not page.apply_redactions(images=0,graphics=0,text=0):
            raise ValueError("Text removal failed")
        if page.search_for(OLD):
            raise ValueError("Selected old text remains")
        page.insert_text(BASELINE,replacement,fontname=FONT,fontsize=SIZE)
        return doc.tobytes(garbage=4,deflate=True,no_new_id=True)


def overlay_control(source):
    """Visually similar overlay is a negative control, never accepted output."""
    with fitz.open(stream=source,filetype="pdf") as doc:
        page=doc[0]
        rect=page.search_for(OLD)[0]
        page.draw_rect(rect,color=None,fill=(1,1,1))
        page.insert_text(BASELINE,NEW,fontname=FONT,fontsize=SIZE)
        return doc.tobytes(garbage=4,deflate=True,no_new_id=True)


def has_old_decoded(raw):
    """Inspect known text via independent decoded current objects/operators."""
    reader=PdfReader(BytesIO(raw),strict=True)
    found=False
    marker=OLD.encode("ascii")
    for generation,entries in reader.xref.items():
        for number in entries:
            if number==0:
                continue
            obj=IndirectObject(number,generation,reader).get_object()
            if isinstance(obj,StreamObject):
                data=obj.get_data()
                if marker in data or marker.hex().encode() in data.lower():
                    found=True
            if isinstance(obj,(TextStringObject,ByteStringObject)):
                if OLD in str(obj):
                    found=True
    for page in reader.pages:
        content=page.get_contents()
        if content is None:
            continue
        for operands,operator in ContentStream(content,reader).operations:
            if operator in (b"Tj",b"TJ",b"'",b'"') and OLD in str(operands):
                found=True
    return found


def run(*args):
    return subprocess.check_output(args,timeout=30)


def raster(path,page,directory):
    prefix=directory/(path.stem+f"-{page}")
    run("pdftoppm","-f",str(page),"-l",str(page),"-singlefile","-r","144","-png",str(path),str(prefix))
    with Image.open(prefix.with_suffix(".png")) as image:
        return image.convert("RGB")


def verify(source, candidate, reference, directory):
    paths={}
    for label,raw in [("source",source),("candidate",candidate),("reference",reference)]:
        path=directory/(label+".pdf")
        path.write_bytes(raw)
        paths[label]=path
    reader=PdfReader(BytesIO(candidate),strict=True)
    text=run("pdftotext","-layout",str(paths["candidate"]),"-").decode()
    source_text=run("pdftotext","-layout",str(paths["source"]),"-").decode()
    source_positive=(OLD in source_text and has_old_decoded(source))
    old_removed=(OLD not in text and not has_old_decoded(candidate) and OLD.encode() not in candidate)
    new_present=text.count(NEW)==1 and NEIGHBOR in text and CONTROL in text
    # Independent reference is separately authored using the new string.
    actual=raster(paths["candidate"],1,directory)
    target=raster(paths["reference"],1,directory)
    original=raster(paths["source"],1,directory)
    diff=ImageChops.difference(actual,original)
    rect=fitz.open(stream=source,filetype="pdf")
    try:
        box=rect[0].search_for(OLD)[0]
    finally:
        rect.close()
    bounds=diff.getbbox()
    confined=bool(bounds and bounds[0]>=int(box.x0*2)-2 and bounds[1]>=int(box.y0*2)-2 and
                  bounds[2]<=int(box.x1*2)+2 and bounds[3]<=int(box.y1*2)+2)
    reference_match=ImageChops.difference(actual,target).getbbox() is None
    other_page=ImageChops.difference(raster(paths["source"],2,directory),
                                    raster(paths["candidate"],2,directory)).getbbox() is None
    # Independent page resources and text positions: candidate uses the
    # same authored standard font reference on page 1, not font embedding.
    fonts=reader.pages[0]["/Resources"]["/Font"].get_object()
    font_match=any(font.get_object().get("/BaseFont")=="/Helvetica" for font in fonts.values())
    checks={"source_positive":source_positive,"selected_text_removed":old_removed,
            "replacement_and_unrelated_text":new_present,"two_pages":len(reader.pages)==2,
            "independent_reference_pixels":reference_match,"changed_pixels_confined":confined,
            "unrelated_page_pixels":other_page,"authored_font_reference":font_match,
            "single_revision":("/Prev" not in reader.trailer and candidate.count(b"startxref")==1)}
    return checks


def main():
    if len(sys.argv)!=1:
        raise SystemExit("No external inputs; built-in fictional fixture only.")
    source=make_document(OLD)
    source_sha=hashlib.sha256(source).hexdigest()
    candidate=rewrite_fixed(source,NEW)
    reference=make_document(NEW)
    with tempfile.TemporaryDirectory(prefix="existing-text-fixture-") as temp:
        path=Path(temp)
        positive=verify(source,candidate,reference,path)
        overlay=verify(source,overlay_control(source),reference,path)
        assert all(positive.values()),positive
        assert not overlay["selected_text_removed"],overlay
    refused=0
    for raw,replacement in [(source,"DEMO SLOT 222 EXTRA"),(source,"DEMO SLOT 22€"),
                            (source,"DEMO SLOT ٢٢٢"),(source,OLD),
                            (reference,NEW),(make_document(OLD,target_font="tiro"),NEW),(b"not a PDF",NEW)]:
        try:
            rewrite_fixed(raw,replacement)
        except ValueError:
            refused+=1
        else:
            raise AssertionError("Unexpected admission")
    assert hashlib.sha256(source).hexdigest()==source_sha
    print(json.dumps({"state":"fixed-fictional-only","source_sha256":source_sha,
                      "candidate_sha256":hashlib.sha256(candidate).hexdigest(),
                      "checks":positive,"overlay_negative_control":overlay,
                      "refused":refused,"source_unchanged":True},indent=2))


if __name__=="__main__":
    main()
