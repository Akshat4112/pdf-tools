"""Fixed hidden-data fixtures and independently checked synthetic copies, not a sanitizer."""
from hashlib import sha256
from io import BytesIO
from pathlib import Path
import json
import re
import sys
import pymupdf
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, DecodedStreamObject, DictionaryObject, FloatObject, IndirectObject,
    NameObject, TextStringObject,
)

SENTINELS = {
    "info": "SYNTHETIC_INFO_SENTINEL",
    "xmp": "SYNTHETIC_XMP_SENTINEL",
    "attachment": "SYNTHETIC_ATTACHMENT_SENTINEL",
    "script": "SYNTHETIC_SCRIPT_SENTINEL",
    "comment": "SYNTHETIC_COMMENT_SENTINEL",
    "layerName": "SYNTHETIC_LAYER_SENTINEL",
    "hiddenText": "SYNTHETIC_HIDDEN_TEXT_SENTINEL",
    "priorRevision": "SYNTHETIC_PRIOR_REVISION_SENTINEL",
}
VISIBLE = "SYNTHETIC VISIBLE PAGE"
def name(key):
    return NameObject(key)
def strs(value):
    return TextStringObject(value)
def arr(*numbers):
    return ArrayObject([FloatObject(n) for n in numbers])
def digest(data):
    return sha256(data).hexdigest()

def fixture(layers=False, prior_revision=False, unsupported=False):
    writer = PdfWriter()
    page = writer.add_blank_page(350, 240)
    font = DictionaryObject({name("/Type"): name("/Font"), name("/Subtype"): name("/Type1"), name("/BaseFont"):name("/Helvetica")})
    resources = DictionaryObject({name("/Font"): DictionaryObject({name("/F1"):writer._add_object(font)})})
    body = f"BT /F1 14 Tf 40 170 Td ({VISIBLE}) Tj ET\n".encode()
    if layers:
        group = DictionaryObject({name("/Type"): name("/OCG"), name("/Name"): strs(SENTINELS["layerName"])})
        ref = writer._add_object(group)
        catalog = writer._root_object
        catalog[name("/OCProperties")] = DictionaryObject({
            name("/OCGs"): ArrayObject([ref]),
            name("/D"): DictionaryObject({name("/BaseState"):name("/ON"), name("/OFF"):ArrayObject([ref]), name("/Order"):ArrayObject([ref])}),
        })
        resources[name("/Properties")] = DictionaryObject({name("/HiddenGroup"):ref})
        body += (f"/OC /HiddenGroup BDC\nBT /F1 10 Tf 30 100 Td ({SENTINELS['hiddenText']}) Tj ET\nEMC\n").encode()
    page[name("/Resources")] = resources
    contents = DecodedStreamObject()
    contents.set_data(body)
    page[name("/Contents")] = writer._add_object(contents)
    annotation = DictionaryObject({
        name("/Type"):name("/Annot"),name("/Subtype"):name("/Text" if not unsupported else "/Link"),
        name("/Rect"):arr(5,5,20,20),name("/Contents"):strs(SENTINELS["comment"]),
    })
    page[name("/Annots")] = ArrayObject([writer._add_object(annotation)])
    writer.add_metadata({"/Title": SENTINELS["priorRevision"] if prior_revision else SENTINELS["info"]})
    xmp = DecodedStreamObject()
    xmp.set_data(("<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'>"
                  "<rdf:Description xmlns:test='urn:synthetic:test' test:value='" + SENTINELS["xmp"] + "'/>"
                  "</rdf:RDF></x:xmpmeta>").encode())
    xmp.update({name("/Type"):name("/Metadata"),name("/Subtype"):name("/XML")})
    writer._root_object[name("/Metadata")] = writer._add_object(xmp)
    attachment = writer.add_attachment("synthetic-test.txt", SENTINELS["attachment"].encode())
    attachment.associated_file_relationship = name("/Data")
    writer._root_object[name("/AF")] = ArrayObject([attachment.pdf_object.indirect_reference])
    # Inert comment in a JavaScript action; no operating-system or network action.
    writer.add_js("// " + SENTINELS["script"])
    out = BytesIO()
    writer.write(out)
    data = out.getvalue()
    if prior_revision:
        updater = PdfWriter(BytesIO(data), incremental=True)
        updater.add_metadata({"/Title": SENTINELS["info"]})
        changed = BytesIO()
        updater.write(changed)
        assert changed.getvalue().startswith(data)
        data = changed.getvalue()
    return data

def scan_mupdf(doc, data):
    # Independent raw file plus decoded MuPDF object and stream search. Synthetic
    # ASCII sentinels only, not a general proof of sensitive information absence.
    material = [data]
    for xref in range(1, doc.xref_length()):
        material.append(doc.xref_object(xref, compressed=False).encode())
        if doc.xref_is_stream(xref):
            material.append(doc.xref_stream(xref))
    # pypdf escapes underscores as octal 137 in PDF literal strings.
    return {key: any(value.encode() in item or value.encode().replace(b"_", b"\\137") in item
                     for item in material) for key,value in SENTINELS.items()}

def inspect(data):
    reader = PdfReader(BytesIO(data), strict=True)
    root = reader.trailer["/Root"]
    page = reader.pages[0]
    names = root.get("/Names", {}).get_object() if "/Names" in root else {}
    javascript = names.get("/JavaScript")
    actions = javascript.get_object().get("/Names", []) if javascript else []
    scripts = [str(actions[i].get_object().get("/JS","")) for i in range(1,len(actions),2)]
    annotations = [ref.get_object() for ref in page.get("/Annots", [])]
    ocgs = root.get("/OCProperties")
    layers = [str(item.get_object()["/Name"]) for item in ocgs.get_object()["/OCGs"]] if ocgs else []
    xmp = root.get("/Metadata")
    attachment_list = list(reader.attachment_list)
    markers = list(re.finditer(rb"startxref\s+(\d+)\s+%%EOF", data))
    revision = len(markers) > 1
    prior_title = ""
    if revision:
        assert len(markers) == 2
        earlier, latest = markers
        assert re.search(rb"/Prev\s+" + earlier.group(1) + rb"\b", data[int(latest.group(1)):])
        prefix = data[:earlier.end()] + b"\n"
        prior_title = str(PdfReader(BytesIO(prefix),strict=True).metadata.title)
        with pymupdf.open(stream=prefix,filetype="pdf") as prior:
            assert prior.metadata["title"] == prior_title == SENTINELS["priorRevision"]
    inventory = {
        "infoTitle": str((reader.metadata or {}).get("/Title","")),
        "hasXmpSentinel": bool(xmp and SENTINELS["xmp"].encode() in xmp.get_object().get_data()),
        "attachmentNames": [item.name for item in attachment_list],
        "hasAttachmentSentinel": any(SENTINELS["attachment"].encode() in item.content for item in attachment_list),
        "hasScriptSentinel": any(SENTINELS["script"] in action for action in scripts),
        "comments": [str(item.get("/Contents","")) for item in annotations],
        "layers": layers,
        "hasPriorRevision": revision,
        "rawPriorRevisionSentinel": SENTINELS["priorRevision"].encode().replace(b"_",b"\\137") in data,
        "priorRevisionTitle": prior_title,
    }
    with pymupdf.open(stream=data,filetype="pdf") as doc:
        assert not doc.is_repaired
        independent = scan_mupdf(doc, data)
        assert doc.metadata["title"] == inventory["infoTitle"]
        assert bool(SENTINELS["xmp"] in doc.get_xml_metadata()) == inventory["hasXmpSentinel"]
        assert doc.embfile_names() == inventory["attachmentNames"]
        if inventory["hasAttachmentSentinel"]:
            assert doc.embfile_get("synthetic-test.txt") == SENTINELS["attachment"].encode()
        assert bool(doc.get_ocgs()) == bool(layers)
        assert VISIBLE in doc[0].get_text()
        if layers:
            assert SENTINELS["hiddenText"] not in doc[0].get_text(), "hidden layer unexpectedly visible"
            assert independent["hiddenText"]
    return {"inventory":inventory,"independentRawAndDecodedSentinels":independent,"sha256":digest(data)}

def generate(work):
    work.mkdir(parents=True,exist_ok=True)
    fixtures = {
        "eligible":fixture(),
        "complex":fixture(layers=True, prior_revision=True),
        "layers-only":fixture(layers=True),
        "revision-only":fixture(prior_revision=True),
        "unsupported-annotation":fixture(unsupported=True),
    }
    output={}
    for key,data in fixtures.items():
        (work/f"input-{key}.pdf").write_bytes(data)
        output[key]=inspect(data)
    assert all(output["complex"]["independentRawAndDecodedSentinels"].values())
    assert output["complex"]["inventory"]["hasPriorRevision"]
    assert all(output["eligible"]["independentRawAndDecodedSentinels"][kind] for kind in ("info","xmp","attachment","script","comment"))
    (work/"before.json").write_text(json.dumps(output,indent=2)+"\n")

def validate(work):
    before=json.loads((work/"before.json").read_text())
    decisions=json.loads((work/"decisions.json").read_text())
    for name in before:
        assert digest((work/f"input-{name}.pdf").read_bytes()) == before[name]["sha256"]
    source=(work/"input-eligible.pdf").read_bytes()
    target=(work/"candidate-selected.pdf").read_bytes()
    result=inspect(target)
    assert not any(result["independentRawAndDecodedSentinels"].values()), result
    assert not any(result["inventory"][key] for key in ("infoTitle","hasXmpSentinel","attachmentNames","hasAttachmentSentinel","hasScriptSentinel","comments","layers","hasPriorRevision","rawPriorRevisionSentinel"))
    with pymupdf.open(stream=source,filetype="pdf") as old, pymupdf.open(stream=target,filetype="pdf") as new:
        assert len(old)==len(new)==1
        assert old[0].rect==new[0].rect
        assert old[0].get_text()==new[0].get_text()
        # Comments are selected for removal; compare underlying page pixels only.
        assert old[0].get_pixmap(annots=False).samples==new[0].get_pixmap(annots=False).samples
    assert all(not (work/f"candidate-{key}.pdf").exists() for key in ("complex","layers-only","revision-only","unsupported-annotation","no-confirmation","partial-selection"))
    print(json.dumps({"before":before,"candidate":result,"decisions":decisions,
                      "readback":"Independent pypdf/MuPDF inventory and all raw/decoded ASCII sentinel checks; exact visible page text/geometry/pixels excluding selected comment appearance; original bytes unchanged"},indent=2))

if __name__=="__main__":
    command,folder=sys.argv[1:]
    assert command in ("generate","validate")
    (generate if command=="generate" else validate)(Path(folder))
