"""Fixed authored fixtures only; not a general HTML sanitizer or input API."""
import hashlib
from html.parser import HTMLParser
import io
import json
from pathlib import Path
import tempfile
import subprocess
import sys
import unittest.mock

import fitz
import reportlab
from reportlab.pdfgen import canvas

FIXTURES = {
    "single": "<h1>Local report</h1><p>First line &amp; second phrase.</p><h2>Notes</h2><p>Text only.</p>",
    "two_pages": "<h1>Page layout</h1>" + "".join(f"<p>Paragraph {i:02d}</p>" for i in range(1, 21)),
    "script_declared": "<h1>Report</h1><script>INERT_SCRIPT_MARKER</script>",
    "external_image_declared": '<p>Report</p><img src="https://example.invalid/inert-image.png">',
    "external_stylesheet_declared": '<link rel="stylesheet" href="https://example.invalid/inert-style.css">',
    "link_declared": '<p><a href="https://example.invalid/inert-target">Link</a></p>',
    "style_declared": '<p style="color: red">Report</p>',
    "nesting": "<p><strong>Unsupported</strong></p>",
    "unclosed": "<h1>Open heading",
    "non_ascii": "<p>Grüße</p>",
    "oversize": "<p>" + "A" * 4097 + "</p>",
    "wide": "<p>" + "W" * 100 + "</p>",
    "page_overflow": "".join("<p>Extra paragraph</p>" for _ in range(41)),
}
EXPECTED = {
    "single": [["Local report", "First line & second phrase.", "Notes", "Text only."]],
    "two_pages": [["Page layout"] + [f"Paragraph {i:02d}" for i in range(1, 20)],
                  ["Paragraph 20"]],
}


class Refused(ValueError):
    pass


class FixtureBlocks(HTMLParser):
    def __init__(self):
        super().__init__(convert_charrefs=True)
        self.open = None
        self.parts = []
        self.blocks = []

    def handle_starttag(self, tag, attrs):
        if self.open is not None or tag not in {"h1", "h2", "p"} or attrs:
            raise Refused("outside-fixed-block-profile")
        self.open, self.parts = tag, []

    def handle_endtag(self, tag):
        if tag != self.open:
            raise Refused("unbalanced-blocks")
        text = "".join(self.parts)
        if not text or not text.isascii() or not text.isprintable():
            raise Refused("outside-printable-ascii")
        self.blocks.append((tag, text))
        self.open = None

    def handle_data(self, data):
        if self.open is None:
            if data.strip():
                raise Refused("outside-block")
        else:
            self.parts.append(data)

    def unsupported(self, *_):
        raise Refused("outside-fixed-block-profile")

    handle_comment = handle_decl = unknown_decl = handle_pi = handle_startendtag = unsupported


def render_fixture(name):
    # There is deliberately no file/URL input API, only authored fixture keys.
    source = FIXTURES[name]
    if len(source.encode()) > 4096:
        raise Refused("source-limit")
    parser = FixtureBlocks()
    parser.feed(source)
    parser.close()
    if parser.open is not None or not parser.blocks:
        raise Refused("unbalanced-blocks")
    if len(parser.blocks) > 40:
        raise Refused("page-limit")
    output = io.BytesIO()
    doc = canvas.Canvas(output, pagesize=(595, 842), invariant=1, pageCompression=0)
    # Plain text, never an HTML rendering engine or hyperlink annotation.
    for i, (tag, text) in enumerate(parser.blocks):
        if i and i % 20 == 0:
            doc.showPage()
        font, size = ("Helvetica-Bold", 20) if tag == "h1" else (
            ("Helvetica-Bold", 16) if tag == "h2" else ("Helvetica", 11)
        )
        if doc.stringWidth(text, font, size) > 499:
            raise Refused("line-width")
        doc.setFont(font, size)
        doc.drawString(48, 790 - 37 * (i % 20), text)
    doc.save()
    return output.getvalue()


def readback(name, pdf, directory, qpdf):
    expected = EXPECTED[name]
    path = directory / (name + ".pdf")
    path.write_bytes(pdf)
    with fitz.open(stream=pdf, filetype="pdf") as handle:
        assert len(handle) == len(expected)
        assert handle.embfile_count() == 0
        pages = []
        for page, lines in zip(handle, expected):
            assert [round(page.rect.width), round(page.rect.height)] == [595, 842]
            assert page.get_text().splitlines() == lines
            assert not page.get_links() and not list(page.annots() or [])
            assert not page.get_images() and not list(page.widgets() or [])
            spans = [s for b in page.get_text("dict")["blocks"] for l in b["lines"] for s in l["spans"]]
            assert len(spans) == len(lines)
            assert all(s["bbox"][0] >= 47 and s["bbox"][1] >= 20 and s["bbox"][2] <= 548 and s["bbox"][3] <= 822 for s in spans)
            assert all(abs(s["size"] - (20 if s["text"] in ("Local report", "Page layout") else 16 if s["text"] == "Notes" else 11)) < .01 for s in spans)
            raster = page.get_pixmap(matrix=fitz.Matrix(1,1), alpha=False)
            assert min(raster.samples) < 10 and max(raster.samples) == 255
            pages.append({"lines": len(lines), "raster_sha256": hashlib.sha256(raster.samples).hexdigest(),
                          "font_sizes": sorted(set(s["size"] for s in spans)), "margin_check": True})
    poppler = subprocess.run(["pdftotext","-layout",str(path),"-"], check=True, capture_output=True, text=True)
    assert [s.strip() for s in poppler.stdout.splitlines() if s.strip()] == [s for p in expected for s in p]
    syntax = subprocess.run([qpdf, "--check", str(path)], capture_output=True, text=True)
    assert syntax.returncode == 0, "qpdf syntax check failed"
    return {"pdf_sha256": hashlib.sha256(pdf).hexdigest(), "pages": pages, "qpdf_check": 0, "poppler_exact_lines": True}


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Pass local qpdf executable, not an input document.")
    qpdf = sys.argv[1]
    result = {"scope": "fixed synthetic text-only HTML-like block proof; not production",
              "python": sys.version.split()[0], "reportlab": reportlab.Version,
              "pymupdf": fitz.VersionBind, "qpdf": subprocess.check_output([qpdf,"--version"], text=True).splitlines()[0],
              "accepted": {}, "refused": {}, "python_client_attempts": 0}
    with tempfile.TemporaryDirectory() as tmp:
        targets = ["socket.create_connection", "socket.socket.connect", "urllib.request.urlopen"]
        mocks = [unittest.mock.patch(target, side_effect=AssertionError("network forbidden")) for target in targets]
        for mock in mocks:
            mock.start()
        try:
            for name in FIXTURES:
                source_sha = hashlib.sha256(FIXTURES[name].encode()).hexdigest()
                try:
                    output = render_fixture(name)
                except Refused as failure:
                    assert name not in EXPECTED
                    result["refused"][name] = {"reason": str(failure), "source_sha256": source_sha, "output_written": False}
                else:
                    assert name in EXPECTED
                    result["accepted"][name] = {"source_sha256": source_sha, **readback(name,output,Path(tmp),qpdf)}
            result["python_client_attempts"] = sum(mock.target.__dict__[mock.attribute].call_count for mock in mocks)
            assert result["python_client_attempts"] == 0
        finally:
            for mock in reversed(mocks):
                mock.stop()
    assert len(result["accepted"]) == 2 and len(result["refused"]) == 11
    print(json.dumps(result, indent=2, sort_keys=True))


if __name__ == "__main__":
    main()
