"""Generate bounded damaged synthetic PDFs and independently check candidate copies."""
from io import BytesIO
from pathlib import Path
import hashlib
import json
import re
import sys
import pymupdf
from pypdf import PdfReader

ROOT = Path(__file__).resolve().parents[2]

def sha(data):
    return hashlib.sha256(data).hexdigest()

def stream(text):
    body = b"BT /F1 14 Tf 40 100 Td (" + text + b") Tj ET\n"
    return b"<< /Length " + str(len(body)).encode() + b" >>\nstream\n" + body + b"endstream"

def reference():
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Count 2 /Kids [3 0 R 5 0 R] >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 200] /Rotate 90 /Contents 4 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
        stream(b"REPAIR SYNTHETIC PAGE ALPHA"),
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 320 240] /Contents 6 0 R /Resources << /Font << /F1 7 0 R >> >> >>",
        stream(b"REPAIR SYNTHETIC PAGE BRAVO"),
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    pdf = bytearray(b"%PDF-1.7\n%\xe2\xe3\xcf\xd3\n")
    offsets = []
    for i, body in enumerate(objects, 1):
        offsets.append(len(pdf))
        pdf += f"{i} 0 obj\n".encode() + body + b"\nendobj\n"
    xref = len(pdf)
    pdf += b"xref\n0 8\n0000000000 65535 f \n"
    pdf += b"".join(f"{offset:010d} 00000 n \n".encode() for offset in offsets)
    pdf += b"trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n"+str(xref).encode()+b"\n%%EOF\n"
    return bytes(pdf), xref

def structure(data):
    """Fixed classic-xref fixture checker, not a general PDF syntax validator."""
    match = re.search(rb"startxref\s+(\d+)\s+%%EOF\s*$", data)
    if not match:
        raise ValueError("Missing complete terminal startxref/EOF")
    offset = int(match.group(1))
    if not data[offset:].startswith(b"xref"):
        raise ValueError("startxref does not point to a classic xref table")
    table = re.match(rb"xref\s+0\s+(\d+)\s+", data[offset:])
    if not table:
        raise ValueError("Unexpected xref fixture shape")
    count = int(table.group(1))
    lines = data[offset+table.end():].splitlines()
    if len(lines) < count:
        raise ValueError("Incomplete xref")
    for number, line in enumerate(lines[:count]):
        entry = re.fullmatch(rb"(\d{10}) (\d{5}) ([nf])\s*", line)
        if not entry:
            raise ValueError("Invalid xref entry")
        if entry.group(3) == b"n":
            position = int(entry.group(1))
            generation = int(entry.group(2))
            if not data[position:].startswith(f"{number} {generation} obj".encode()):
                raise ValueError("Xref points away from object")
    return "Classic xref entries and terminal pointer checked"

def diagnoses(data):
    result = {"sha256": sha(data), "bytes": len(data)}
    try:
        result["classicXref"] = structure(data)
    except Exception as e:
        result["classicXref"] = str(e)
    try:
        parsed = PdfReader(BytesIO(data), strict=True)
        if parsed.is_encrypted:
            result["strictReader"] = "Refused locked file"
        else:
            result["strictReader"] = "Read pages/text"
            result["strictReaderPageCount"] = len(parsed.pages)
            for page in parsed.pages:
                page.extract_text()
    except Exception:
        result["strictReader"] = "Failed"
    try:
        with pymupdf.open(stream=data, filetype="pdf") as doc:
            result["mupdf"] = "Locked" if doc.needs_pass else ("Repair mode" if doc.is_repaired else "Opened without repair")
            result["mupdfPageCount"] = len(doc)
    except Exception:
        result["mupdf"] = "Failed"
    return result

def generate(work):
    work.mkdir(parents=True, exist_ok=True)
    original, xref = reference()
    variants = {
        "clean": original,
        "bad-startxref": re.sub(rb"startxref\n\d+", b"startxref\n1", original),
        "missing-xref": original[:xref] + b"%%EOF\n",
        "missing-eof": original.removesuffix(b"%%EOF\n"),
        "missing-page-stream": re.sub(rb"6 0 obj\n.*?endobj\n", b"", original, count=1, flags=re.S),
    }
    assert len(set(variants.values())) == len(variants)
    for name, file in {"truncated": "F-011-malformed-truncated.pdf", "empty": "F-012-empty.pdf",
                       "locked": "F-010-encrypted-aes256.pdf", "form": "F-005-form-acroform.pdf"}.items():
        variants[name] = (ROOT / "fixtures/pdf" / file).read_bytes()
    report = {}
    for name, data in variants.items():
        (work / f"input-{name}.pdf").write_bytes(data)
        report[name] = diagnoses(data)
    (work / "before.json").write_text(json.dumps(report, indent=2)+"\n")

def compare(reference_bytes, actual_bytes):
    structure(actual_bytes)
    result = PdfReader(BytesIO(actual_bytes), strict=True)
    ref = PdfReader(BytesIO(reference_bytes), strict=True)
    assert len(ref.pages) == len(result.pages), "Strict-reader page count mismatch"
    assert [p.extract_text() for p in ref.pages] == [p.extract_text() for p in result.pages], "Strict-reader page text/reference mismatch"
    with pymupdf.open(stream=reference_bytes, filetype="pdf") as old, pymupdf.open(stream=actual_bytes, filetype="pdf") as new:
        assert not new.is_repaired and not new.needs_pass, "Independent result requires repair or password"
        assert len(new) == len(old), "Independent page count mismatch"
        for before, after in zip(old, new):
            assert before.rect == after.rect and before.rotation == after.rotation, "Independent page size/rotation mismatch"
            assert before.get_text() == after.get_text(), "Independent page text mismatch"
            assert before.get_pixmap().samples == after.get_pixmap().samples, "Independent page pixel mismatch"

def validate(work):
    before = json.loads((work / "before.json").read_text())
    candidates = json.loads((work / "candidates.json").read_text())
    original = (work / "input-clean.pdf").read_bytes()
    rows = {}
    for name, state in candidates.items():
        input_bytes = (work / f"input-{name}.pdf").read_bytes()
        assert sha(input_bytes) == before[name]["sha256"], "Input modified"
        row = {"inputDiagnosis": before[name], **state}
        if state["candidateWritten"]:
            candidate = work / f"candidate-{name}.pdf"
            output = candidate.read_bytes()
            row["candidateBytes"] = len(output)
            try:
                compare(original, output)
                row["classification"] = "Recovered synthetic reference copy"
                row["validation"] = "Classic xref, strict pypdf page text, PyMuPDF non-repair geometry/rotation/text/pixels"
            except Exception as exc:
                row["classification"] = "Failed independent readback"
                row["validation"] = "Mismatch/refusal; deleted candidate"
                row["syntheticDiagnostic"] = str(exc)
                candidate.unlink()
        rows[name] = row
    assert rows["clean"]["classification"] == "Parseable; no repair offered"
    assert rows["missing-page-stream"]["classification"] != "Recovered synthetic reference copy"
    assert all(not rows[name]["candidateWritten"] for name in ("locked","form","empty","truncated"))
    assert any(v["classification"] == "Recovered synthetic reference copy" for v in rows.values())
    print(json.dumps(rows, indent=2))

if __name__ == "__main__":
    command, folder = sys.argv[1:]
    assert command in ("generate", "validate")
    (generate if command == "generate" else validate)(Path(folder))
