"""Read-only inventory of fixed synthetic print fixtures, never a PDF/X validator.

No input-file option: this creates its own fixtures with Pillow/pypdf, reads them,
cross-checks via MuPDF, and verifies that the original bytes were unchanged.
"""
from pathlib import Path
import hashlib
import json
import sys
import pymupdf
from PIL import ImageCms
from pypdf import PdfReader, PdfWriter
from pypdf.generic import (
    ArrayObject, ContentStream, DecodedStreamObject,
    DictionaryObject, FloatObject, NameObject, NumberObject, TextStringObject,
)

BOXES = ("/MediaBox", "/CropBox", "/BleedBox", "/TrimBox", "/ArtBox")
COLOR_OPERATORS = {b"g": "/DeviceGray", b"G": "/DeviceGray", b"rg": "/DeviceRGB",
                   b"RG": "/DeviceRGB", b"k": "/DeviceCMYK", b"K": "/DeviceCMYK"}

def arr(*numbers):
    return ArrayObject([FloatObject(n) for n in numbers])

def make_fixture(path, mode):
    writer = PdfWriter()
    page = writer.add_blank_page(612, 792)
    contents = DecodedStreamObject()
    if mode == "missing":
        contents.set_data(b"0.15 0.5 0.8 rg 10 10 20 20 re f\n")
    else:
        page[NameObject("/CropBox")] = arr(0, 0, 612, 792)
        page[NameObject("/BleedBox")] = arr(5, 5, 607, 787)
        page[NameObject("/TrimBox")] = arr(10, 10, 602, 782) if mode == "mixed" else arr(0, 0, 612, 792)
        # A synthetic RGB profile, explicitly NOT a recommended press condition.
        icc = ImageCms.ImageCmsProfile(ImageCms.createProfile("sRGB")).tobytes()
        profile = DecodedStreamObject()
        profile.set_data(icc)
        profile[NameObject("/N")] = NumberObject(3 if mode == "mixed" else 4)
        intent = DictionaryObject({
            NameObject("/Type"): NameObject("/OutputIntent"),
            NameObject("/S"): NameObject("/GTS_PDFX"),
            NameObject("/OutputConditionIdentifier"): TextStringObject("Synthetic RGB test, not printer-approved"),
            NameObject("/DestOutputProfile"): writer._add_object(profile),
        })
        writer._root_object[NameObject("/OutputIntents")] = ArrayObject([writer._add_object(intent)])
        # Named spot color and a Form with its own CMYK paint operation. No font or
        # print-ready claim. The misleading fixture claims PDF/X-4 intentionally.
        spot = ArrayObject([
            NameObject("/Separation"), NameObject("/SyntheticSpot"), NameObject("/DeviceCMYK"),
            DictionaryObject({NameObject("/FunctionType"): NumberObject(2),
                              NameObject("/Domain"): arr(0, 1),
                              NameObject("/C0"): arr(0, 0, 0, 0),
                              NameObject("/C1"): arr(0, 0.7, 0.8, 0),
                              NameObject("/N"): NumberObject(1)}),
        ])
        form = DecodedStreamObject()
        form.set_data(b"0 0.7 0.8 0 k 0 0 20 20 re f\n")
        form.update({NameObject("/Subtype"): NameObject("/Form"),
                     NameObject("/BBox"): arr(0, 0, 20, 20),
                     NameObject("/Resources"): DictionaryObject()})
        image = DecodedStreamObject()
        image.set_data(bytes([255, 0, 0]))
        image.update({NameObject("/Subtype"): NameObject("/Image"),
                      NameObject("/Width"): NumberObject(1), NameObject("/Height"): NumberObject(1),
                      NameObject("/BitsPerComponent"): NumberObject(8), NameObject("/ColorSpace"): NameObject("/DeviceRGB")})
        page[NameObject("/Resources")] = DictionaryObject({
            NameObject("/ColorSpace"): DictionaryObject({NameObject("/SpotInk"): spot}),
            NameObject("/XObject"): DictionaryObject({NameObject("/Fm"): writer._add_object(form),
                                                        NameObject("/Im"): writer._add_object(image)}),
        })
        contents.set_data(b"1 0 0 rg 10 10 20 20 re f\n0.5 g 50 50 20 20 re f\n"
                          b"/SpotInk cs 0.8 scn 70 70 20 20 re f\n"
                          b"q 1 0 0 1 100 100 cm /Fm Do Q\n"
                          b"q 20 0 0 20 150 150 cm /Im Do Q\n")
        if mode == "misleading":
            writer.add_metadata({"/GTS_PDFXVersion": "PDF/X-4"})
    page[NameObject("/Contents")] = writer._add_object(contents)
    with path.open("wb") as target:
        writer.write(target)

def inspect_colors(stream, reader, resources, depth=0):
    # Synthetic fixture scope. Never advertise these bounded observations as a
    # comprehensive object, separation, overprint or transparency traversal.
    if depth > 3:
        raise ValueError("Synthetic Form depth unexpectedly high")
    observed = set()
    declarations = set()
    limits = set()
    if stream is None:
        return observed, declarations, limits
    named = resources.get("/ColorSpace", {}).get_object() if "/ColorSpace" in resources else {}
    for key, value in named.items():
        resolved = value.get_object()
        declarations.add(f"{key}: {resolved[0]} {resolved[1]}" if isinstance(resolved, ArrayObject) else f"{key}: {resolved}")
    for operands, operator in ContentStream(stream, reader).operations:
        if operator in COLOR_OPERATORS:
            observed.add(COLOR_OPERATORS[operator])
        elif operator in (b"cs", b"CS"):
            name = operands[0]
            space = named.get(name, name)
            resolved = space.get_object()
            if isinstance(resolved, ArrayObject):
                observed.add(str(resolved[0]) + " " + str(resolved[1]))
            else:
                observed.add(str(resolved))
        elif operator == b"Do":
            resource = resources["/XObject"].get_object()[operands[0]].get_object()
            if resource["/Subtype"] == "/Form":
                sub = inspect_colors(resource, reader, resource.get("/Resources", resources).get_object(), depth + 1)
                observed.update(sub[0]); declarations.update(sub[1]); limits.update(sub[2])
            elif resource["/Subtype"] == "/Image":
                observed.add("image " + str(resource.get("/ColorSpace", "unknown")))
            else:
                limits.add("unsupported XObject subtype")
        elif operator in (b"sh", b"INLINE IMAGE"):
            limits.add("uninspected shading or inline image")
    return observed, declarations, limits

def inspect(path):
    reader = PdfReader(path, strict=True)
    root = reader.trailer["/Root"]
    intents = []
    for intent_ref in root.get("/OutputIntents", []):
        intent = intent_ref.get_object()
        embedded = intent.get("/DestOutputProfile")
        embedded = embedded.get_object() if embedded is not None else None
        profile = embedded.get_data() if embedded is not None else b""
        intents.append({
            "subtype": str(intent.get("/S", "missing")),
            "identifier": str(intent.get("/OutputConditionIdentifier", "missing")),
            "iccBytes": len(profile), "iccDeclaredChannels": int(embedded["/N"]) if embedded is not None else None,
            "iccHeaderColorSpace": profile[16:20].decode("ascii").strip() if len(profile) >= 128 else None,
            "iccHeaderMagic": profile[36:40].decode("ascii") if len(profile) >= 128 else None,
        })
    pages = []
    for page in reader.pages:
        boxes = {key: [float(n) for n in page[key]] if key in page else None for key in BOXES}
        resources = page.get("/Resources").get_object() if "/Resources" in page else {}
        observed, declarations, limits = inspect_colors(page.get_contents(), reader, resources)
        pages.append({"explicitBoxesPt": boxes, "observedColorSpaceOperators": sorted(observed),
                      "declaredColorResources": sorted(declarations), "uninspected": sorted(limits)})
    findings = []
    if not intents:
        findings.append("No output intent found")
    for item in intents:
        if item["iccHeaderColorSpace"] == "RGB" and item["iccDeclaredChannels"] != 3:
            findings.append("ICC stream channel declaration disagrees with RGB profile header")
    for page in pages:
        boxes = page["explicitBoxesPt"]
        trim, bleed = boxes["/TrimBox"], boxes["/BleedBox"]
        if trim and bleed and (trim[0] < bleed[0] or trim[1] < bleed[1] or trim[2] > bleed[2] or trim[3] > bleed[3]):
            findings.append("Explicit TrimBox extends beyond BleedBox")
    return {"claimedProfile": str((reader.metadata or {}).get("/GTS_PDFXVersion", "none")),
            "outputIntents": intents, "pages": pages, "observedFindings": findings,
            "conformance": "Not evaluated; independent PDF/X preflight required"}

def validate_independent(path, report):
    with pymupdf.open(path) as doc:
        assert not doc.is_repaired and len(doc) == 1
        catalog = doc.pdf_catalog()
        output_type, output_value = doc.xref_get_key(catalog, "OutputIntents")
        assert (output_type != "null") == bool(report["outputIntents"])
        page = doc[0]
        for key, value in report["pages"][0]["explicitBoxesPt"].items():
            typ, raw = doc.xref_get_key(page.xref, key[1:])
            if value is None:
                assert typ == "null", (key, typ, raw)
            else:
                assert typ == "array"
                assert [float(n) for n in raw.strip("[]").split()] == value
        raw_content = page.read_contents()
        assert b" rg " in raw_content
        if report["outputIntents"]:
            # Raw independent MuPDF lookup of referenced intent and embedded profile.
            intent_xref = int(output_value.strip("[]").split()[0])
            assert doc.xref_get_key(intent_xref, "S")[1] == "/GTS_PDFX"
            kind, profile_ref = doc.xref_get_key(intent_xref, "DestOutputProfile")
            assert kind == "xref"
            profile_xref = int(profile_ref.split()[0])
            expected = report["outputIntents"][0]
            assert int(doc.xref_get_key(profile_xref, "N")[1]) == expected["iccDeclaredChannels"]
            assert len(doc.xref_stream(profile_xref)) == expected["iccBytes"]
            assert b"/SpotInk cs" in raw_content
            assert any(b" k " in doc.xref_stream(entry[0]) for entry in page.get_xobjects())
            assert any(image[5] == "DeviceRGB" for image in page.get_images())
        assert page.get_pixmap().width > 0

def main(work):
    work.mkdir(parents=True, exist_ok=True)
    reports = {}
    for mode in ("mixed", "missing", "misleading"):
        path = work / f"synthetic-{mode}.pdf"
        make_fixture(path, mode)
        digest = hashlib.sha256(path.read_bytes()).hexdigest()
        result = inspect(path)
        validate_independent(path, result)
        assert hashlib.sha256(path.read_bytes()).hexdigest() == digest
        reports[mode] = result
    mixed, missing, misleading = (reports[k] for k in ("mixed", "missing", "misleading"))
    assert not mixed["observedFindings"]
    assert set(mixed["pages"][0]["observedColorSpaceOperators"]) == {
        "/DeviceGray", "/DeviceRGB", "/DeviceCMYK", "/Separation /SyntheticSpot", "image /DeviceRGB"}
    assert missing["observedFindings"] == ["No output intent found"]
    assert misleading["claimedProfile"] == "PDF/X-4"
    assert len(misleading["observedFindings"]) == 2
    assert all(r["conformance"].startswith("Not evaluated") for r in reports.values())
    print(json.dumps(reports, indent=2))

if __name__ == "__main__":
    main(Path(sys.argv[1]))
