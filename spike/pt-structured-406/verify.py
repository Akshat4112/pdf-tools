"""Independent native PyMuPDF and Poppler readback of synthetic proof PDFs."""
import json
import hashlib
import os
import re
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


def verify_semantics(folder):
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
    # Independent Poppler role+text readback, not visual layout inference.
    assert hashlib.sha256((folder/"tagged-fixture.pdf").read_bytes()).hexdigest()=="58d988396867fcc7e53c327ab492189a4a9b2c595dfa2bec8ef33cee0d2c9685"
    tagged_text = subprocess.check_output(["pdfinfo", "-struct-text", str(folder/"tagged-fixture.pdf")], text=True)
    expected = re.fullmatch(r'Document\n  H1 \(block\)\n    "([^"\n]+)"\n  Table \(block\)\n    TR\n      TH\n        "([^"\n]+)"\n      TH\n        "([^"\n]+)"\n    TR\n      TD\n        "([^"\n]+)"\n      TD\n        "([^"\n]+)"\n  P \(block\)\n    "([^"\n]+)"\n?', tagged_text)
    assert expected, tagged_text
    h,a,b,c,d,p = expected.groups()
    with fitz.open(folder/"tagged-fixture.pdf") as doc:
        links=doc[0].get_links(); assert len(links)==1
        link=links[0]; assert link["kind"]==fitz.LINK_URI and link["uri"]=="https://example.invalid/brief"
        assert doc[0].get_textbox(link["from"]).strip()==p
        expected_markdown=f"# {h}\n\n| {a} | {b} |\n| --- | --- |\n| {c} | {d} |\n\n[{p}]({link['uri']})\n"
        assert (folder/"tagged-output.md").read_text(encoding="utf-8")==expected_markdown
    # Compare the exact project-built MIME receipt to independent PDF text,
    # never decode the selected attachment's payload or retrieve URL assets.
    source=(folder/"selected-source.eml").read_bytes()
    head,_,multipart=source.partition(b"\r\n\r\n")
    fields=[]
    for key in (b"From",b"To",b"Date",b"Subject"):
        matches=re.findall(rb"^"+key+rb": ([ -~]+)\r?$",head,re.M);assert len(matches)==1
        fields.append(key.decode()+": "+matches[0].decode())
    assert multipart.count(b'Content-Disposition: attachment; filename="note.txt"')==1
    assert b'Content-Type: text/plain' in multipart and b'Content-Transfer-Encoding: base64' in multipart
    assert b'The local message body.\r\nReference https://example.invalid/meeting\r\n' in multipart
    with fitz.open(folder/"email-selected.pdf") as doc:
        no_active_content(doc); assert_bounds(doc[0]); actual=doc[0].get_text().splitlines()
        assert actual==["Email research copy",*fields,"Attachments: 1 (explicit label only)","Selected attachment: note.txt (declared text/plain)","Attachment content omitted; no file embedded.","Message body","The local message body.","Reference https://example.invalid/meeting"]
        assert "SYNTHETIC_SELECTED_ATTACHMENT_BODY" not in "\n".join(actual)
    assert len(list(folder.glob("*.pdf"))) == 5
    assert {p.name for p in folder.iterdir()}=={"markdown.pdf","email.pdf","email-selected.pdf","visual-only.pdf","tagged-fixture.pdf","tagged-output.md","selected-source.eml"}
    return {
        "schemaVersion": 1,
        "syntheticOnly": True,
        "pdfToMarkdown": {"decision": "known-tagged-fixture-only-defer-general-export", "visuallyIdenticalAt2x": True, "sameTextWhitespaceNormalized": True, "declaredHeadingAndTableOnlyInTaggedFixture": True, "linksSeparateFromText": True, "markdownOutput": True, "independentPopplerTextRolesAndPyMuPDFLink": True},
        "markdownToPdf": {"decision": "bounded-offline-visual-feasibility", "pages": 1, "headingSizes": [20, 16], "tableRowsIncludingHeader": 3, "tableColumns": 3, "fontEmbedded": True, "textInBounds": True, "activeLinks": 0, "structureTags": False, "browserIntegration": False},
        "emailToPdf": {"decision": "offline-synthetic-feasibility-defer-browser-mime", "pages": 1, "metadataFields": 4, "plainBody": True, "attachmentCount": 0, "explicitSelectedAttachmentLabelProof": True, "attachmentContentIncluded": False, "activeLinks": 0, "browserIntegration": False},
        "independentReadback": {"pdfCount": 5, "pymupdf": fitz.VersionBind, "popplerStruct": True},
    }


def verify(folder):
    result=verify_semantics(folder)
    # Existing mandatory native syntax gate remains unchanged for every PDF.
    for path in sorted(folder.glob("*.pdf")):
        subprocess.run(["qpdf", "--check", str(path)], check=True, stdout=subprocess.DEVNULL, stderr=subprocess.PIPE)
    result["independentReadback"].update(qpdfCheck=True,qpdfVersion=subprocess.check_output(["qpdf", "--version"], text=True).splitlines()[0],qpdfRuntime=os.environ.get("QPDF_RESEARCH_RUNTIME", "caller-provided executable"))
    return result


if __name__ == "__main__":
    print(json.dumps(verify(Path(sys.argv[1])), indent=2))
