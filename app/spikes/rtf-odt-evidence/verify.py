"""Independent readback for the two fixed, locally generated positive fixtures."""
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
expected = [
    f"Paragraph {i:02d} contains our fictional report. "
    "Plain text in a controlled document is reconstructed without preserving original layout."
    for i in range(1, 25)
]
# Check the authored literal RTF source exactly with independently constructed bytes.
rtf_expected = ("{\\rtf1\\ansi\\ansicpg1252 " + "\\par ".join(expected) + "}").encode()
assert (root / "fixture.rtf").read_bytes() == rtf_expected
# This is a fixed generated ODT only, not a general XML/archive parser validation.
with zipfile.ZipFile(root / "fixture.odt") as package:
    assert package.namelist() == ["mimetype", "META-INF/manifest.xml", "content.xml"]
    assert all(info.compress_type == zipfile.ZIP_STORED for info in package.infolist())
    assert package.read("mimetype") == b"application/vnd.oasis.opendocument.text"
    doc = ET.fromstring(package.read("content.xml"))
    t = "{urn:oasis:names:tc:opendocument:xmlns:text:1.0}"
    assert [p.text for p in doc.iter(t + "p")] == expected
assert len(receipt["refused"]) == 11
for kind in ("rtf", "odt"):
    source = (root / ("fixture." + kind)).read_bytes()
    path = root / (kind + ".pdf")
    assert hashlib.sha256(source).hexdigest() == receipt["accepted"][kind]["source_sha256"]
    assert hashlib.sha256(path.read_bytes()).hexdigest() == receipt["accepted"][kind]["pdf_sha256"]
    with fitz.open(path) as pdf:
        assert len(pdf) > 1 and len(pdf) <= 8
        assert pdf.embfile_count() == 0
        pages, all_text = [], []
        for page in pdf:
            assert (page.rect.width, page.rect.height) == (612, 792)
            assert not page.get_links() and not list(page.annots() or []) and not page.get_images() and not list(page.widgets() or [])
            spans = [s for b in page.get_text("dict")["blocks"] for l in b["lines"] for s in l["spans"]]
            assert spans and all(s["size"] == 12 and s["bbox"][0] >= 47 and s["bbox"][1] >= 30 and s["bbox"][2] <= 565 and s["bbox"][3] <= 765 for s in spans)
            all_text.extend(page.get_text().split())
            raster = page.get_pixmap()
            assert min(raster.samples) < 10 and max(raster.samples) == 255
            pages.append({"lines":len(spans), "raster_sha256":hashlib.sha256(raster.samples).hexdigest()})
        assert all_text == " ".join(expected).split()
    other = subprocess.check_output(["pdftotext","-enc","UTF-8",str(path),"-"], text=True)
    assert other.split() == " ".join(expected).split()
    assert subprocess.run([qpdf,"--check",str(path)],capture_output=True).returncode == 0
    receipt["accepted"][kind].update(pages=pages, exact_normalized_text=True, margin_check=True, no_active_artifacts=True, qpdf_check=0)
assert [p["raster_sha256"] for p in receipt["accepted"]["rtf"]["pages"]] == [p["raster_sha256"] for p in receipt["accepted"]["odt"]["pages"]]
receipt.update(pymupdf=fitz.VersionBind, qpdf=subprocess.check_output([qpdf,"--version"],text=True).splitlines()[0],
               equal_observed_raster=True, source_structure_checked=True,
               scope="fixed synthetic text reflow only; no source layout fidelity")
print(json.dumps(receipt,sort_keys=True,indent=2))
