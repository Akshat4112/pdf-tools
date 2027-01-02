"""Fixed invented redaction verification research; no external file paths or production engine."""
from __future__ import annotations
import hashlib
import io
import json
from pathlib import Path
import subprocess
import sys
import tempfile

import pymupdf as mu
from PIL import Image
from pypdf import PdfReader
from pypdf.generic import (ArrayObject, ByteStringObject, DictionaryObject,
                           IndirectObject, StreamObject, TextStringObject, NameObject)

TEXT = b"SECRET_SYNTHETIC_4931"
META = b"PRIVATE_META_SENTINEL_7142"
OLD = b"OLD_REVISION_SENTINEL_8137"
XMP = b"XMP_SENTINEL_2854"
ATTACH = b"ATTACHMENT_SENTINEL_9946"
NOTE = b"HIDDEN_NOTE_SENTINEL_3822"
SENTINELS = (TEXT, META, OLD, XMP, ATTACH, NOTE)
CONTROL = ("KEEP_UNMARKED_6173", "KEEP_SECOND_PAGE_4701")
MARKS = ((42, 42, 260, 100), (40, 120, 115, 195))
# Deliberately tiny synthetic image data with distinct decoded byte fingerprints.
SECRET_PIXELS = bytes((i * 13 + 19) % 256 for i in range(24 * 24 * 3))
PUBLIC_PIXELS = bytes((i * 29 + 7) % 256 for i in range(24 * 24 * 3))


def sha(data):
    return hashlib.sha256(data).hexdigest()


def make_fixed_source(path, *, shared_hidden_image=False):
    doc = mu.open()
    p = doc.new_page(width=400, height=300)
    p.insert_text((50, 70), TEXT.decode(), fontsize=13)
    # Visible independent control, outside all review marks.
    p.insert_text((170, 150), CONTROL[0], fontsize=13)
    secret_xref = p.insert_image(mu.Rect(48, 128, 108, 188),
                   pixmap=mu.Pixmap(mu.csRGB, 24, 24, SECRET_PIXELS, 0))
    p.insert_image(mu.Rect(280, 190, 340, 250),
                   pixmap=mu.Pixmap(mu.csRGB, 24, 24, PUBLIC_PIXELS, 0))
    # Hidden annotation inside a reviewed rectangle (not an overlay).
    annotation = p.add_text_annot((45, 80), NOTE.decode())
    annotation.set_flags(mu.PDF_ANNOT_IS_HIDDEN)
    annotation.update()
    second = doc.new_page(width=400, height=300)
    second.insert_text((50, 70), CONTROL[1], fontsize=13)
    # Negative fixture only: the same underlying image remains referenced by
    # a second page's content outside the MediaBox. It is not visible there,
    # but a fresh save may retain its bytes because the reference is live.
    if shared_hidden_image:
        second.insert_image(mu.Rect(410, 20, 470, 80), xref=secret_xref)
    doc.set_metadata({"title": META.decode(), "subject": OLD.decode()})
    doc.set_xml_metadata("<x:xmpmeta xmlns:x='adobe:ns:meta/'>"+XMP.decode()+"</x:xmpmeta>")
    doc.embfile_add("synthetic.txt", ATTACH, filename="synthetic.txt")
    doc.save(path, deflate=True)
    doc.close()
    # Build a real prior revision with the old subject no longer exposed in current metadata.
    doc = mu.open(path)
    doc.set_metadata({"title": META.decode(), "subject": "current synthetic subject"})
    doc.saveIncr()
    doc.close()
    return sha(path.read_bytes())


def fixture_only_open(source, frozen_sha):
    # This is intentionally a fixed fixture gate, not a generic input validator.
    # No other bytes may reach this test-only candidate path.
    if sha(source.read_bytes()) != frozen_sha:
        raise ValueError("unapproved synthetic fixture bytes")
    doc = mu.open(source)
    if doc.needs_pass or len(doc) != 2 or any(
        p.rotation != 0 or tuple(p.rect) != (0.0, 0.0, 400.0, 300.0)
        or tuple(p.cropbox) != tuple(p.mediabox) for p in doc
    ):
        doc.close()
        raise ValueError("unsupported fixed fixture geometry")
    return doc


def maintained_engine_candidate(source, output, frozen_sha, *, negative=None):
    """Fixed fixture only, NOT an approved engine or generic scrubber."""
    if source.resolve() == output.resolve() or output.exists():
        raise ValueError("fresh separate fixture output required")
    # Incremental save is a deliberately failing synthetic negative only.
    work = source
    if negative == "incremental":
        if sha(source.read_bytes()) != frozen_sha:
            raise ValueError("unapproved synthetic fixture bytes")
        output.write_bytes(source.read_bytes())
        work = output
    with fixture_only_open(work, frozen_sha) as doc:
        page = doc[0]
        if negative == "overlay":
            # Negative control only: visually identical opaque marks are not removal.
            for rect in MARKS:
                page.draw_rect(mu.Rect(rect), color=None, fill=(0, 0, 0), overlay=True)
            doc.save(output, deflate=True, garbage=0)
            return
        for rect in MARKS:
            page.add_redact_annot(mu.Rect(rect), fill=(0, 0, 0), cross_out=False)
        if not page.apply_redactions(images=mu.PDF_REDACT_IMAGE_REMOVE,
                                     graphics=mu.PDF_REDACT_LINE_ART_REMOVE_IF_TOUCHED,
                                     text=mu.PDF_REDACT_TEXT_REMOVE):
            raise ValueError("maintained engine refused fixture redactions")
        # Remove only the known synthetic hidden channels tested here. Generic
        # source admission / all hidden structures remain unimplemented.
        for annot in list(page.annots() or []):
            page.delete_annot(annot)
        for name in doc.embfile_names():
            doc.embfile_del(name)
        doc.del_xml_metadata()
        # Do not strip the engine's relevant producer attribution.
        known_producer = {"producer": "PyMuPDF "+mu.__version__+" (synthetic research)"}
        if negative == "partial-metadata":
            # Negative control: set_metadata updates supplied keys, does not clear others.
            doc.set_metadata(known_producer)
        else:
            doc.set_metadata({**known_producer, "title": "", "subject": ""})
        if negative == "incremental":
            doc.saveIncr()
        elif negative == "no-gc":
            # Negative control: old orphan objects may survive a non-GC rewrite.
            doc.save(output, garbage=0, deflate=True)
        else:
            doc.save(output, garbage=4, deflate=True, clean=True)


def variants(value):
    text = value.decode("ascii")
    forms = [value, text.encode("utf-16-be"), text.encode("utf-16-le")]
    return forms + [f.hex().encode() for f in forms] + [f.hex().upper().encode() for f in forms]


def object_payloads(path):
    """Independent pypdf strict parse of current xref objects, including streams."""
    reader = PdfReader(path, strict=True)
    if reader.is_encrypted:
        raise ValueError("encrypted output refused")
    seen = set()
    payloads = []
    def visit(value):
        if isinstance(value, IndirectObject):
            key = (value.idnum, value.generation)
            if key not in seen:
                seen.add(key)
                inner = value.get_object()
                if inner is None:
                    raise ValueError("unresolved object")
                visit(inner)
            return
        if isinstance(value, StreamObject):
            # Do not skip unknown filters or broken stream decodes.
            raw = value.get_data()
            if not isinstance(raw, bytes):
                raise ValueError("unsupported decoded stream")
            payloads.append(raw)
        if isinstance(value, DictionaryObject):
            for key, child in value.items():
                payloads.append(str(key).encode())
                visit(child)
        elif isinstance(value, ArrayObject):
            for child in value:
                visit(child)
        elif isinstance(value, ByteStringObject):
            payloads.append(bytes(value))
        elif isinstance(value, (TextStringObject, NameObject)):
            payloads.append(str(value).encode("utf-8"))
    visit(reader.trailer)
    for generation, offsets in reader.xref.items():
        for number in offsets:
            if number:
                visit(IndirectObject(number, generation, reader))
    for number in reader.xref_objStm:
        if number:
            visit(IndirectObject(number, 0, reader))
    if not seen or not payloads:
        raise ValueError("no independent PDF object evidence")
    return reader, payloads


def image_refs(page):
    # Independent reference graph: distinguish a shared object from merely
    # equal decoded image bytes in different objects.
    xobjects = page["/Resources"].get("/XObject", {}).get_object()
    refs = set()
    for name in xobjects:
        ref = xobjects.raw_get(name)
        if isinstance(ref, IndirectObject) and ref.get_object().get("/Subtype") == "/Image":
            refs.add((ref.idnum, ref.generation))
    return refs


def leakage(path):
    raw = path.read_bytes()
    reader, payloads = object_payloads(path)
    collected = [raw, *payloads]
    found = {value.decode(): any(v in item for item in collected for v in variants(value))
             for value in SENTINELS}
    catalog=reader.trailer["/Root"]
    annotations=sum(len(page.get("/Annots", [])) for page in reader.pages)
    metadata=reader.metadata
    info = {"sentinels": found, "secret_image": any(SECRET_PIXELS in x for x in payloads),
            "public_image": any(PUBLIC_PIXELS in x for x in payloads),
            "revision_markers": raw.count(b"startxref"),
            "prior_xref": "/Prev" in reader.trailer,
            "attachments":len(reader.attachments),"xmp_present":"/Metadata" in catalog and catalog["/Metadata"] is not None,
            "annotations":annotations,"producer_retained":bool(metadata and metadata.producer and "PyMuPDF" in metadata.producer),
            "pages": len(reader.pages), "objects": len(reader.xref_objStm)+sum(len(x) for x in reader.xref.values())}
    return info


def extracted(path):
    return subprocess.check_output(["pdftotext","-layout",str(path),"-"],encoding="utf-8")


def raster(path,page):
    png = subprocess.check_output(["pdftoppm","-r","144","-f",str(page),"-l",str(page),"-singlefile","-png",str(path)])
    return Image.open(io.BytesIO(png)).convert("RGB")


def visual_controls(source, output):
    a,b = raster(source,1),raster(output,1)
    if a.size != b.size or a.size != (800,600):
        return False
    # Compare every pixel outside the two marks with two-pixel boundary tolerance.
    for y in range(a.height):
        for x in range(a.width):
            if any(2*l-2 <= x <= 2*r+2 and 2*t-2 <= y <= 2*bot+2 for l,t,r,bot in MARKS):
                continue
            if a.getpixel((x,y)) != b.getpixel((x,y)):
                return False
    # Interior must become opaque black, and source must not have already been black.
    for l,t,r,bot in MARKS:
        bounds=(2*l+3,2*t+3,2*r-3,2*bot-3)
        if b.crop(bounds).getextrema() != ((0,0),(0,0),(0,0)):
            return False
        if a.crop(bounds).getextrema() == ((0,0),(0,0),(0,0)):
            return False
    return raster(source,2).tobytes() == raster(output,2).tobytes()


def verify_candidate(source, output, frozen_sha):
    baseline=sha(source.read_bytes())==frozen_sha
    info=leakage(output)
    text=extracted(output)
    checks={
        "source_unchanged":baseline,
        "decoded_objects_and_raw_sentinels_absent":not any(info["sentinels"].values()),
        "removed_image_bytes_absent":not info["secret_image"],
        "unmarked_image_bytes_remain":info["public_image"],
        "fresh_single_revision":info["revision_markers"]==1 and not info["prior_xref"],
        "current_hidden_channels_clear":info["attachments"]==0 and not info["xmp_present"] and info["annotations"]==0,
        "engine_producer_retained":info["producer_retained"],
        "independent_text_targets_absent":all(s.decode() not in text for s in SENTINELS),
        "independent_text_controls_remain":all(s in text for s in CONTROL),
        "independent_visual_controls":visual_controls(source,output),
        "page_count":info["pages"]==2,
    }
    return {"passed":all(checks.values()),"checks":checks,"object_evidence":info}


def main():
    with tempfile.TemporaryDirectory(prefix="redaction-synthetic-gate-") as directory:
        root=Path(directory);source=root/"source.pdf"
        known=make_fixed_source(source)
        original=leakage(source)
        assert all(original["sentinels"].values()), original
        assert original["secret_image"] and original["public_image"] and original["revision_markers"]>1
        assert TEXT.decode() in extracted(source)
        candidate=root/"candidate.pdf"
        maintained_engine_candidate(source,candidate,known)
        result=verify_candidate(source,candidate,known)
        assert result["passed"],result
        overlay=root/"negative-overlay.pdf"
        maintained_engine_candidate(source,overlay,known,negative="overlay")
        overlay_result=verify_candidate(source,overlay,known)
        assert not overlay_result["passed"] and not overlay_result["checks"]["independent_text_targets_absent"]
        partial=root/"negative-partial-metadata.pdf"
        maintained_engine_candidate(source,partial,known,negative="partial-metadata")
        partial_result=verify_candidate(source,partial,known)
        assert not partial_result["passed"] and partial_result["object_evidence"]["sentinels"][META.decode()]
        no_gc=root/"negative-no-gc.pdf"
        maintained_engine_candidate(source,no_gc,known,negative="no-gc")
        gc_result=verify_candidate(source,no_gc,known)
        assert not gc_result["passed"] and not gc_result["checks"]["decoded_objects_and_raw_sentinels_absent"]
        incremental=root/"negative-incremental.pdf"
        maintained_engine_candidate(source,incremental,known,negative="incremental")
        incremental_result=verify_candidate(source,incremental,known)
        assert not incremental_result["passed"] and not incremental_result["checks"]["fresh_single_revision"]
        assert incremental_result["object_evidence"]["sentinels"][OLD.decode()]
        # A second fixed source intentionally retains a nonvisible shared
        # XObject reference. Neither visual coverage nor text extraction may
        # be mistaken for successful removal of the shared image bytes.
        shared_source=root/"shared-hidden-source.pdf"
        shared_sha=make_fixed_source(shared_source,shared_hidden_image=True)
        shared_reader=PdfReader(shared_source,strict=True)
        common=image_refs(shared_reader.pages[0]) & image_refs(shared_reader.pages[1])
        assert len(common)==1
        shared_id,shared_generation=next(iter(common))
        assert IndirectObject(shared_id,shared_generation,shared_reader).get_object().get_data()==SECRET_PIXELS
        assert leakage(shared_source)["secret_image"]
        assert raster(source,2).tobytes()==raster(shared_source,2).tobytes()
        assert extracted(source)==extracted(shared_source)
        shared_output=root/"shared-hidden-output.pdf"
        maintained_engine_candidate(shared_source,shared_output,shared_sha)
        shared_result=verify_candidate(shared_source,shared_output,shared_sha)
        assert not shared_result["passed"],shared_result
        # All original independent checks except retained target image bytes
        # must pass. Failure here cannot be explained by obvious visual/text,
        # stale revision or conventional metadata/attachment/annotation leak.
        assert [name for name,passed in shared_result["checks"].items() if not passed]==["removed_image_bytes_absent"],shared_result
        retained_reader=PdfReader(shared_output,strict=True)
        retained_refs=image_refs(retained_reader.pages[1])
        assert any(IndirectObject(i,g,retained_reader).get_object().get_data()==SECRET_PIXELS for i,g in retained_refs)
        # Unsupported fixtures refused by exact identity, not generic parser qualification.
        unsupported=[b"%PDF malformed", source.read_bytes()+b"\n% changed"]
        for kind in ("rotated","encrypted","form"):
            doc=mu.open();page=doc.new_page(width=400,height=300)
            if kind=="rotated": page.set_rotation(90)
            if kind=="form":
                widget=mu.Widget();widget.field_name="SyntheticForm";widget.field_type=mu.PDF_WIDGET_TYPE_TEXT
                widget.rect=mu.Rect(45,45,120,70);page.add_widget(widget)
            if kind=="encrypted":
                raw=doc.tobytes(encryption=mu.PDF_ENCRYPT_AES_256,owner_pw="synthetic-owner",user_pw="synthetic-user")
            else: raw=doc.tobytes()
            doc.close();unsupported.append(raw)
        for changed in unsupported:
            bad=root/"other.pdf";bad.write_bytes(changed)
            try: maintained_engine_candidate(bad,root/"bad-output.pdf",known)
            except ValueError: pass
            else: raise AssertionError("unknown fixture unexpectedly accepted")
            assert not (root/"bad-output.pdf").exists()
        try: maintained_engine_candidate(source,source,known)
        except ValueError: pass
        else: raise AssertionError("overwrite unexpectedly allowed")
        print(json.dumps({"scope":"fixed invented fixture, maintained engine research only",
                          "positive_source_controls":original,"candidate":result,"overlay_negative_control":overlay_result,
                          "partial_metadata_negative_control":partial_result,"no_gc_negative_control":gc_result,"incremental_negative_control":incremental_result,"shared_hidden_image_negative_control":{"source_shared_xobject":True,"source_second_page_visual_and_text_unchanged":True,"retained_second_page_image_reference":True,"result":shared_result},"unknown_inputs_refused":len(unsupported),"overwrite_refused":True},indent=2))


if __name__=="__main__":
    if len(sys.argv) != 1:
        raise SystemExit("Fixed synthetic research only; no input file arguments accepted")
    main()
