"""Independent output and fixed generated source inspection; no arbitrary inputs."""
from pathlib import Path
import hashlib
import json
import subprocess
import sys
import xml.etree.ElementTree as ET
import zipfile

import fitz

root, qpdf = Path(sys.argv[1]), sys.argv[2]
receipt = json.loads((root / "node.json").read_text())
rows = [["Item","Display text","Count text"]] + [
    [f"Item {i}",f"Code {i:03d}",f"{i:04d}"] for i in range(1,24)
]
slides = [["First slide","First text","Second detail"],["Second slide","Another text"],["Third slide","Final text"]]
expected = {"ods":[" | ".join(row) for row in rows],"odp":[line for slide in slides for line in slide]}
t = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
table = "{urn:oasis:names:tc:opendocument:xmlns:table:1.0}"
draw = "{urn:oasis:names:tc:opendocument:xmlns:drawing:1.0}"
svg = "{urn:oasis:names:tc:opendocument:xmlns:svg-compatible:1.0}"
assert len(receipt["refused"]) == 9
for kind, mime in (("ods","spreadsheet"),("odp","presentation")):
    source = root / ("fixture." + kind)
    with zipfile.ZipFile(source) as pkg:
        assert pkg.namelist() == ["mimetype","META-INF/manifest.xml","content.xml"]
        assert pkg.read("mimetype").decode() == "application/vnd.oasis.opendocument." + mime
        assert all(i.compress_type == zipfile.ZIP_STORED for i in pkg.infolist())
        doc = ET.fromstring(pkg.read("content.xml"))
        if kind == "ods":
            observed = [[cell.find(t+"p").text for cell in row] for row in doc.iter(table+"table-row")]
            assert observed == rows
            assert len(list(doc.iter(table+"table"))) == 1
            assert all(c.get("{urn:oasis:names:tc:opendocument:xmlns:office:1.0}value-type") == "string" for c in doc.iter(table+"table-cell"))
            receipt["accepted"][kind].update(source_rows=24, source_cells=72, source_sheets=1)
        else:
            observed = [[s.get(draw+"name")] + [p.text for p in s.iter(t+"p")] for s in doc.iter(draw+"page")]
            assert observed == slides
            assert all(f.get(svg+"width") == "10cm" and f.get(svg+"height") == "3cm" for f in doc.iter(draw+"frame"))
            receipt["accepted"][kind].update(source_slides=3, source_frames=3)
    path = root / (kind + ".pdf")
    assert hashlib.sha256(source.read_bytes()).hexdigest() == receipt["accepted"][kind]["source_sha256"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == receipt["accepted"][kind]["pdf_sha256"]
    with fitz.open(path) as pdf:
        # Intentional negative fidelity check: 3 source slides become ONE page.
        assert len(pdf) == 1
        page = pdf[0]
        assert (page.rect.width,page.rect.height) == (612,792)
        assert page.get_text().splitlines() == expected[kind]
        assert not page.get_links() and not list(page.annots() or []) and not page.get_images() and not list(page.widgets() or []) and pdf.embfile_count() == 0
        spans = [s for b in page.get_text("dict")["blocks"] for l in b["lines"] for s in l["spans"]]
        assert len(spans) == len(expected[kind])
        assert all(s["size"] == 12 and s["bbox"][0] >= 47 and s["bbox"][1] >= 30 and s["bbox"][2] <= 565 and s["bbox"][3] <= 765 for s in spans)
        assert all(abs(s["bbox"][0]-48) < .1 for s in spans)  # all text blocks left aligned, no preserved source cells/frames
        raster = page.get_pixmap()
        assert min(raster.samples)<10 and max(raster.samples)==255
        receipt["accepted"][kind].update(pdf_pages=1,pdf_dimensions_pt=[612,792],exact_lines=True,margin_check=True,
            raster_sha256=hashlib.sha256(raster.samples).hexdigest(),no_active_artifacts=True)
    poppler=subprocess.check_output(["pdftotext","-enc","UTF-8",str(path),"-"],text=True)
    assert [s.strip() for s in poppler.splitlines() if s.strip()] == expected[kind]
    assert subprocess.run([qpdf,"--check",str(path)],capture_output=True).returncode == 0
    receipt["accepted"][kind].update(poppler_exact_lines=True,qpdf_check=0)
receipt.update(pymupdf=fitz.VersionBind,qpdf=subprocess.check_output([qpdf,"--version"],text=True).splitlines()[0],
    source_structure_checked=True, source_slide_fidelity=False, spreadsheet_print_fidelity=False,
    scope="fixed synthetic text reflow; ODP page count mismatch proves no slide rendering")
print(json.dumps(receipt,sort_keys=True,indent=2))
