"""Independent PyMuPDF verification of fixed synthetic scan-PDF only."""
import base64
import hashlib
import json
import sys
import pymupdf as pdf

assert pdf.VersionBind == "1.28.0"
payload = json.load(sys.stdin)
assert set(payload) == {"pdfBytes", "pages"}
assert len(payload["pdfBytes"]) < 2_000_000 and len(payload["pages"]) == 3
with pdf.open(stream=base64.b64decode(payload["pdfBytes"]), filetype="pdf") as doc:
    assert len(doc) == 3
    for page, expected in zip(doc, payload["pages"]):
        width, height = expected["width"], expected["height"]
        assert page.rect == pdf.Rect(0, 0, width, height) and page.rotation == 0
        assert len(page.get_images(full=True)) == 1
        assert page.get_text() == "" and not list(page.annots()) and not list(page.widgets())
        rendered = page.get_pixmap(matrix=pdf.Matrix(1,1), alpha=False)
        assert rendered.width == width and rendered.height == height and rendered.n == 3
        assert hashlib.sha256(rendered.samples).hexdigest() == expected["rgbSha256"], "Rendered pixels differ from reviewed raster"
print(json.dumps({"independentReader": "PyMuPDF 1.28.0", "pages": 3, "orderAndGeometryVerified": True, "exactReviewedRgbPixels": True, "noOcrTextLayer": True}))
