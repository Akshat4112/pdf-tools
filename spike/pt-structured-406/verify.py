"""Independent native PyMuPDF and Poppler readback of synthetic proof PDFs."""
import json
import os
from pathlib import Path
import subprocess
import sys
import pymupdf as fitz


def spans(page):
    return [s for block in page.get_text("dict")["blocks"] if "lines" in block
            for line in block["lines"] for s in line["spans"]]


def no_active_content(document):
    assert len(document) == 1
    page = document[0]
    assert not page.get_links()
    assert not list(page.annots() or [])
    assert not list(page.widgets() or [])
    assert document.embfile_count() == 0
    assert not page.get_images()


def assert_bounds(page):
    content = spans(page)
    assert content
    for s in content:
        x0, y0, x1, y1 = s["bbox"]
        assert 47 <= x0 < x1 <= page.rect.width - 47
        assert 45 <= y0 < y1 <= page.rect.height - 45
    return content


def verify(folder):
    with fitz.open(folder / "markdown.pdf") as doc:
        no_active_content(doc)
        p = doc[0]
        all_spans = assert_bounds(p)
        by_text = {v["text"]: v for v in all_spans}
        expected = ["Project status", "Overview of planned work.", "Work items",
                    "Item", "Owner", "Status", "Draft", "Team A", "Ready",
                    "Review", "Team B", "Open", "Reference (https://example.invalid/brief)"]
        assert [v["text"] for v in all_spans] == expected
        assert by_text["Project status"]["size"] == 20
        assert by_text["Work items"]["size"] == 16
        assert by_text["Overview of planned work."]["size"] == 11
        for row in [["Item", "Owner", "Status"], ["Draft", "Team A", "Ready"], ["Review", "Team B", "Open"]]:
            y = [by_text[v]["bbox"][1] for v in row]
            assert max(y)-min(y) < .02
            assert len({round(by_text[v]["bbox"][0]) for v in row}) == 3
        assert any("PDFToolsSans-Regular" in f[3] for f in p.get_fonts())
        assert any(doc.extract_font(f[0])[3] for f in p.get_fonts())
        assert doc.xref_get_key(doc.pdf_catalog(), "StructTreeRoot")[0] == "null"
    with fitz.open(folder / "email.pdf") as doc:
        no_active_content(doc)
        p = doc[0]
        assert_bounds(p)
        text = p.get_text()
        for value in ["From: Example Sender <sender@example.invalid>",
                      "To: Example Recipient <recipient@example.invalid>",
                      "Date: Thu, 24 Dec 2026 10:00:00 +0000",
                      "Subject: Synthetic meeting notes",
                      "Attachments: 0 (plain fixture only)",
                      "The local message body.", "Reference https://example.invalid/meeting"]:
            assert value in text, value
        assert "SYNTHETIC_ATTACHMENT_ONLY" not in text
    with fitz.open(folder / "visual-only.pdf") as plain, fitz.open(folder / "tagged-fixture.pdf") as tagged:
        assert len(plain) == len(tagged) == 1
        assert plain[0].get_pixmap(matrix=fitz.Matrix(2, 2)).samples == tagged[0].get_pixmap(matrix=fitz.Matrix(2, 2)).samples
        assert plain[0].get_text().split() == tagged[0].get_text().split()
        assert len(plain[0].get_links()) == len(tagged[0].get_links()) == 1
        assert plain.xref_get_key(plain.pdf_catalog(), "StructTreeRoot")[0] == "null"
        assert tagged.xref_get_key(tagged.pdf_catalog(), "StructTreeRoot")[0] == "xref"
    structural = subprocess.check_output(["pdfinfo", "-struct", str(folder/"tagged-fixture.pdf")], text=True)
    for role in ["H1", "Table", "TR", "TH", "TD"]:
        assert role in structural, role
    visual_structure = subprocess.check_output(["pdfinfo", "-struct", str(folder/"visual-only.pdf")], text=True)
    assert not visual_structure.strip()
    for path in sorted(folder.glob("*.pdf")):
        subprocess.run(["qpdf", "--check", str(path)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    assert len(list(folder.glob("*.pdf"))) == 4
    return {
        "schemaVersion": 1,
        "syntheticOnly": True,
        "pdfToMarkdown": {"decision": "defer-structured-export", "visuallyIdenticalAt2x": True, "sameTextWhitespaceNormalized": True, "declaredHeadingAndTableOnlyInTaggedFixture": True, "linksSeparateFromText": True, "markdownOutput": False},
        "markdownToPdf": {"decision": "bounded-offline-visual-feasibility", "pages": 1, "headingSizes": [20, 16], "tableRowsIncludingHeader": 3, "tableColumns": 3, "fontEmbedded": True, "textInBounds": True, "activeLinks": 0, "structureTags": False, "browserIntegration": False},
        "emailToPdf": {"decision": "offline-synthetic-feasibility-defer-browser-mime", "pages": 1, "metadataFields": 4, "plainBody": True, "attachmentCount": 0, "activeLinks": 0, "browserIntegration": False},
        "independentReadback": {"pdfCount": 4, "pymupdf": fitz.VersionBind, "popplerStruct": True, "qpdfCheck": True, "qpdfVersion": subprocess.check_output(["qpdf", "--version"], text=True).splitlines()[0], "qpdfRuntime": os.environ.get("QPDF_RESEARCH_RUNTIME", "caller-provided executable")},
    }


if __name__ == "__main__":
    print(json.dumps(verify(Path(sys.argv[1])), indent=2))
