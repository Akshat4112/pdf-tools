"""Independent PyMuPDF readback of generated synthetic layer bytes only."""
import base64
import json
import math
import sys
import unicodedata
import pymupdf as pdf

assert pdf.VersionBind == "1.28.0"
payload = json.load(sys.stdin)
assert set(payload) == {"source", "output", "pages", "expected", "scale"}
assert all(len(payload[k]) < 3_000_000 for k in ("source", "output"))
assert payload["scale"] == 2 and len(payload["pages"]) == 6

def normalize(text):
    return " ".join(unicodedata.normalize("NFC", text).split())

worst = 0.0
words = 0
with pdf.open(stream=base64.b64decode(payload["source"]), filetype="pdf") as source, pdf.open(stream=base64.b64decode(payload["output"]), filetype="pdf") as output:
    assert len(source) == len(output) == 6
    for i, (a, b, meta, expected) in enumerate(zip(source, output, payload["pages"], payload["expected"])):
        assert a.mediabox == b.mediabox and a.cropbox == b.cropbox and a.rect == b.rect
        assert a.rotation == b.rotation == meta["rotation"]
        matrix = pdf.Matrix(2, 2)
        assert a.get_pixmap(matrix=matrix, annots=True).samples == b.get_pixmap(matrix=matrix, annots=True).samples
        assert normalize(a.get_text()) == ("Native header" if i == 4 else "")
        assert normalize(b.get_text()) == expected
        if not meta["words"]:
            assert i in (4, 5)
            continue
        found = b.get_text("words")
        assert len(found) == len(meta["words"])
        for word, reference in zip(found, meta["words"]):
            assert unicodedata.normalize("NFC", word[4]) == reference["text"]
            rotated = pdf.Rect(word[:4]) * b.rotation_matrix
            x0, y0, x1, y1 = [reference["box"][key] / 2 for key in ("x0", "y0", "x1", "y1")]
            deltas = [abs(rotated.x0-x0), abs(rotated.x1-x1), abs((rotated.y0+rotated.y1)/2-(y0+y1)/2)]
            assert all(math.isfinite(delta) for delta in deltas)
            worst = max(worst, *deltas)
            words += 1
assert worst <= 3, "Independent word alignment differs by more than 3 pt"
print(json.dumps({"mupdfPixelsIdentical": True, "mupdfWords": words, "maxAlignmentDeltaPt": round(worst, 3), "mupdfGeometryUnchanged": True}))
