#!/usr/bin/env python3
"""Generate and independently verify the pinned multiline test case."""
import argparse
import json
from pathlib import Path
import subprocess
import sys
from xml.etree import ElementTree as ET
from xml.sax.saxutils import escape
import zipfile

ROOT = Path(__file__).resolve().parents[3]
sys.path.insert(0, str(ROOT / "scripts"))
from generate_office_probes import common, xml

FIXTURE = ROOT / "fixtures" / "office" / "O-03-wrapped-paragraphs.docx"
PARAGRAPHS = [
    "First paragraph: Grüße aus Köln.",
    "Middle paragraph: Wide wording walks past the available line width so the synthetic text wraps at a word boundary and continues on the next line.",
    "Final paragraph: München & Straße.",
]


def generate():
    parts = common("officeDocument", "word/document.xml",
                   "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
    paragraphs = "".join(f"<w:p><w:r><w:t>{escape(p)}</w:t></w:r></w:p>" for p in PARAGRAPHS)
    parts["word/document.xml"] = xml(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f"<w:body>{paragraphs}<w:sectPr/></w:body></w:document>"
    )
    FIXTURE.parent.mkdir(parents=True, exist_ok=True)
    # Store instead of deflate so this fixture's hash doesn't depend on zlib.
    with zipfile.ZipFile(FIXTURE, "w") as archive:
        for name, data in sorted(parts.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o644 << 16
            archive.writestr(info, data, compress_type=zipfile.ZIP_STORED)


def verify(pdf):
    result = subprocess.run(["pdftotext", "-bbox-layout", "-enc", "UTF-8", str(pdf), "-"],
                            check=True, capture_output=True, timeout=15)
    doc = ET.fromstring(result.stdout)
    pages = doc.findall(".//{*}page")
    assert len(pages) == 1
    page = pages[0]
    assert (float(page.attrib["width"]), float(page.attrib["height"])) == (612, 792)
    lines = sorted(page.findall(".//{*}line"), key=lambda line: float(line.attrib["yMin"]))
    assert len(lines) == 4, "Expected two wrapped middle lines and two single-line paragraphs"
    words = [line.findall("{*}word") for line in lines]
    text = [" ".join(w.text or "" for w in line) for line in words]
    assert [text[0], " ".join(text[1:3]), text[3]] == PARAGRAPHS, text
    starts = [float(line.attrib["yMin"]) for line in lines]
    # The paragraph boundaries must have more space than the internal wrap.
    gaps = [b - a for a, b in zip(starts, starts[1:])]
    assert all(abs(got - want) < 0.1 for got, want in zip(gaps, [26, 18, 26])), gaps
    for line in words:
        assert line and abs(float(line[0].attrib["xMin"]) - 48) < 0.1
        for word in line:
            x0, y0, x1, y1 = [float(word.attrib[k]) for k in ("xMin", "yMin", "xMax", "yMax")]
            assert 47.8 <= x0 < x1 <= 564.2 and 34 <= y0 < y1 <= 740, word.attrib
    print(json.dumps({"lines": len(lines), "words": sum(map(len, words)), "line_gaps_pt": gaps}))


if __name__ == "__main__":
    cli = argparse.ArgumentParser()
    cli.add_argument("--verify", type=Path)
    args = cli.parse_args()
    if args.verify:
        verify(args.verify)
    else:
        generate()
