"""Generate and independently validate only the fixed synthetic evaluation files."""
from pathlib import Path
import hashlib
import json
import random
import re
import sys
import pymupdf
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]

def generate(work):
    work.mkdir(parents=True, exist_ok=True)
    (work / "small.pdf").write_bytes((ROOT / "fixtures/pdf/F-001-plain-text-3p.pdf").read_bytes())
    # First page is light; seven later pages contain deterministic noisy images.
    rng = random.Random(397)
    with pymupdf.open() as doc:
        for i in range(8):
            page = doc.new_page(width=612, height=792)
            page.insert_text((48, 48), f"FAST WEB VIEW SYNTHETIC PAGE {i + 1}")
            if i:
                raw = rng.randbytes(640 * 480)
                pixmap = pymupdf.Pixmap(pymupdf.csGRAY, 640, 480, raw, False)
                page.insert_image(pymupdf.Rect(48, 72, 560, 456), pixmap=pixmap)
        doc.save(work / "large.pdf", garbage=0, deflate=True)

def validate(work):
    rows = []
    for stem in ("small", "large"):
        before, after = work / f"{stem}.pdf", work / f"{stem}-linearized.pdf"
        b, a = before.read_bytes(), after.read_bytes()
        first_object = re.search(rb"\d+\s+\d+\s+obj\s*(<<[^>]*>>)", a[:2048], re.S)
        assert first_object and b"/Linearized" in first_object.group(1)
        fields = {}
        for key in (b"L", b"O", b"E", b"N", b"T"):
            match = re.search(rb"/" + key + rb"\s+(\d+)", first_object.group(1))
            assert match, key
            fields[key.decode()] = int(match.group(1))
        assert fields["L"] == len(a) and 0 < fields["E"] <= len(a) and 0 < fields["T"] < len(a)
        with pymupdf.open(before) as source, pymupdf.open(after) as result:
            assert not source.is_repaired and not result.is_repaired
            assert len(source) == len(result) == fields["N"]
            for old, new in zip(source, result):
                assert old.rect == new.rect and old.rotation == new.rotation
                assert old.get_text() == new.get_text()
                assert old.get_pixmap().samples == new.get_pixmap().samples
        for old, new in zip(PdfReader(before, strict=True).pages, PdfReader(after, strict=True).pages):
            assert old.extract_text() == new.extract_text()
        rows.append({"fixture": stem, "inputBytes": len(b), "outputBytes": len(a),
                     "byteDelta": len(a)-len(b), "firstPageSectionEnd": fields["E"],
                     "pageCount": fields["N"], "inputSha256": hashlib.sha256(b).hexdigest(),
                     "independentReaderReadback": "PyMuPDF geometry/rotation/text/pixels and strict pypdf text matched"})
    print(json.dumps(rows, indent=2))

if __name__ == "__main__":
    command, folder = sys.argv[1:]
    assert command in ("generate", "validate"), "Expected generate or validate"
    (generate if command == "generate" else validate)(Path(folder))
