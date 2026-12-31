#!/usr/bin/env python3
"""Offline, fixture-only repair evaluation for #386; NOT a user-file repair CLI."""
import argparse
import hashlib
import io
import json
import logging
import re
import subprocess
import shutil
from pathlib import Path
from importlib.metadata import version

from pypdf import PdfReader, PdfWriter

EXPECTED = "6.21.4"


def fixture():
    """Invented two-page PDF with visible distinct text/geometry and a valid xref."""
    objects = [
        b"<< /Type /Catalog /Pages 2 0 R >>",
        b"<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 120] /Resources << /Font << /F1 7 0 R >> >> /Contents 5 0 R >>",
        b"<< /Type /Page /Parent 2 0 R /MediaBox [0 0 180 120] /Resources << /Font << /F1 7 0 R >> >> /Contents 6 0 R >>",
        b"0.3 0.4 0.8 rg 12 12 45 34 re f 0 g BT /F1 12 Tf 12 75 Td (Fixture alpha) Tj ET",
        b"0.8 0.4 0.3 rg 72 22 58 44 re f 0 g BT /F1 12 Tf 12 85 Td (Fixture beta) Tj ET",
        b"<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>",
    ]
    for index in (4, 5):
        body = objects[index]
        objects[index] = b"<< /Length %d >>\nstream\n%s\nendstream" % (len(body), body)
    data = b"%PDF-1.4\n%\xe2\xe3\xcf\xd3\n"
    offsets = []
    for index, obj in enumerate(objects, 1):
        offsets.append(len(data))
        data += b"%d 0 obj\n%s\nendobj\n" % (index, obj)
    xref = len(data)
    data += b"xref\n0 8\n0000000000 65535 f \n"
    for off in offsets:
        data += b"%010d 00000 n \n" % off
    data += b"trailer\n<< /Size 8 /Root 1 0 R >>\nstartxref\n%d\n%%%%EOF\n" % xref
    return data, offsets, xref


def cases():
    clean, offsets, xref = fixture()
    # Corrupt pointers independently without changing visible content.
    bad_start = clean.replace(b"startxref\n%d\n" % xref, b"startxref\n%d\n" % (xref + 7))
    bad_entry = clean.replace(b"%010d 00000 n " % offsets[4], b"%010d 00000 n " % (offsets[4] + 8))
    # Missing object and hard truncation are negative controls; no reconstructing erased text.
    erased_stream = clean[:offsets[4]] + b" " * (offsets[5] - offsets[4]) + clean[offsets[5]:]
    encrypted = io.BytesIO()
    w = PdfWriter(clone_from=io.BytesIO(clean))
    w.encrypt("fictional-test-only")
    w.write(encrypted)
    return {
        "clean": clean, "bad-startxref": bad_start, "bad-object-offset": bad_entry,
        "missing-eof": clean.removesuffix(b"%%EOF\n"), "truncated-before-xref": clean[:xref],
        "missing-content-object": erased_stream, "encrypted-refused": encrypted.getvalue(),
        "not-pdf": b"fictional bytes, not a document",
    }


def run_poppler(command, data):
    result = subprocess.run(command, input=data, capture_output=True, timeout=15, check=False)
    if result.returncode or result.stderr:
        raise ValueError(f"{command[0]} returned an error or diagnostic")
    return result.stdout


def qpdf_check(data):
    """Require independent structural validation when qpdf is available."""
    # qpdf accepts stdin as "-" only for some commands; use a private scratch file.
    import tempfile
    with tempfile.TemporaryDirectory(prefix="synthetic-repair-") as directory:
        path = Path(directory) / "fixture.pdf"
        path.write_bytes(data)
        result = subprocess.run(["qpdf", "--check", str(path)], capture_output=True, timeout=15, check=False)
        if result.returncode != 0 or result.stderr:
            raise ValueError("qpdf structural check returned an error or warning")


def independent_observation(data):
    """Independent parser diagnostics and every-page raster readback, not a full syntax certification."""
    info = run_poppler(["pdfinfo", "-"], data)
    match = re.search(rb"^Pages:\s+(\d+)\s*$", info, re.MULTILINE)
    if match is None or int(match[1]) != 2:
        raise ValueError("unexpected page count")
    return [
        hashlib.sha256(run_poppler(["pdftoppm", "-f", str(page), "-l", str(page), "-r", "72", "-"], data)).hexdigest()
        for page in (1, 2)
    ]


def strict_read(data):
    reader = PdfReader(io.BytesIO(data), strict=True)
    if reader.is_encrypted:
        raise ValueError("encrypted inputs unsupported")
    # Force materialization of each page stream and extracted text.
    return [page.extract_text().strip() for page in reader.pages]


def attempt(data, baseline, require_qpdf):
    result = {"input_sha256": hashlib.sha256(data).hexdigest(), "input_bytes": len(data)}
    try:
        if not data.startswith(b"%PDF-"):
            raise ValueError("not a PDF header")
        reader = PdfReader(io.BytesIO(data), strict=False)
        if reader.is_encrypted:
            raise ValueError("encrypted input refused")
        try:
            if strict_read(data) == ["Fixture alpha", "Fixture beta"] and independent_observation(data) == baseline:
                if require_qpdf:
                    qpdf_check(data)
                return result | {"status": "parseable", "reason": "strict reader and independent render matched"}, None
        except Exception:
            pass
        buf = io.BytesIO()
        PdfWriter(clone_from=reader).write(buf)
        recovered = buf.getvalue()
        if strict_read(recovered) != ["Fixture alpha", "Fixture beta"]:
            raise ValueError("known synthetic text/page content did not survive")
        if require_qpdf:
            qpdf_check(recovered)
        if independent_observation(recovered) != baseline:
            raise ValueError("known synthetic rendered pages did not survive")
        return result | {
            "status": "recovered", "output_bytes": len(recovered),
            "output_sha256": hashlib.sha256(recovered).hexdigest(),
            "reason": "strict re-open, independent diagnostic-free parse and both known rasters matched",
            "warning": "possible unobserved data loss; not a fidelity or safe recovery guarantee",
        }, recovered
    except Exception as exc:
        # Fixture-only diagnostics: no sensitive user content, no password output.
        return result | {"status": "failed", "reason": type(exc).__name__ + ": " + str(exc)}, None


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--require-qpdf", action="store_true", help="Require independent qpdf structural check for every accepted copy")
    parser.add_argument("--new-output-dir", type=Path, help="Optional fresh directory for synthetic copies; cannot exist")
    args = parser.parse_args()
    if version("pypdf") != EXPECTED:
        raise SystemExit(f"Use pypdf=={EXPECTED} for this evaluation")
    if args.require_qpdf and shutil.which("qpdf") is None:
        raise SystemExit("Native qpdf is required for independent syntax qualification")
    logging.basicConfig(level=logging.WARNING)
    clean, _, _ = fixture()
    baseline = independent_observation(clean)
    report = {}
    copies = {}
    for name, data in cases().items():
        result, output = attempt(data, baseline, args.require_qpdf)
        if result["input_sha256"] != hashlib.sha256(data).hexdigest():
            raise AssertionError("input changed")
        report[name] = result
        if output is not None:
            copies[name] = output
    assert report["clean"]["status"] == "parseable"
    assert report["bad-startxref"]["status"] == "recovered"
    assert report["bad-object-offset"]["status"] == "recovered"
    for name in ("missing-eof", "truncated-before-xref", "missing-content-object", "encrypted-refused", "not-pdf"):
        assert report[name]["status"] == "failed"
    if args.new_output_dir:
        args.new_output_dir.mkdir(exist_ok=False)
        for name, data in copies.items():
            path = args.new_output_dir / f"{name}.recovered.pdf"
            with path.open("xb") as handle:
                handle.write(data)
            if hashlib.sha256(path.read_bytes()).hexdigest() != report[name]["output_sha256"]:
                raise AssertionError("saved copy changed")
    print(json.dumps({"pypdf": EXPECTED, "qpdf_checked": args.require_qpdf, "reference_raster_sha256": baseline, "cases": report}, indent=2))


if __name__ == "__main__":
    main()
