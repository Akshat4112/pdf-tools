#!/usr/bin/env python3
"""PT-SP-006: measure synthetic OOXML import in a real LibreOffice renderer.

This is evidence gathering, not a claim of browser-side or Microsoft Office fidelity.
Only generated fixtures are processed. Failures are recorded as unsupported rather
than silently treated as successful conversions.
"""
from __future__ import annotations

import hashlib
import json
import shutil
import subprocess
import tempfile
from pathlib import Path
from measure_office_layout import inspect_writer_columns, measure, measure_chart_bars
from generate_office_probes import CHART_COLOR, CHART_FIXTURE, CHART_TITLE, CHART_VALUES, archive, common, xml
from xml.etree.ElementTree import ParseError

ROOT = Path(__file__).resolve().parents[1]
CORPUS = ROOT / "fixtures" / "office"
REPORT = CORPUS / "renderer-report.json"
DOCX_SLICE = "O-02-table-columns.docx"
PRINT_AREA_SLICE = "O-05-print-area.xlsx"
FIXTURES = ("O-01-basic.docx", "O-04-basic.xlsx", "O-06-basic.pptx", DOCX_SLICE, PRINT_AREA_SLICE, CHART_FIXTURE)
EXPECTED = {
    DOCX_SLICE: ["TableAlpha", "TableBeta", "ColumnLeft", "ColumnRight"],
    "O-01-basic.docx": ["Synthetic", "office probe"],
    "O-04-basic.xlsx": ["Probe", "42"],
    "O-06-basic.pptx": ["Office slide probe"],
    PRINT_AREA_SLICE: ["MergedHeading", "VisibleLeft", "VisibleRight", "PrintAreaEdge"],
    CHART_FIXTURE: [CHART_TITLE, *(label for label, _ in CHART_VALUES)],
}
EXCLUDED = {
    PRINT_AREA_SLICE: ["HiddenRowSentinel", "OutsidePrintColumns", "OutsidePrintRows"],
}


def command(args: list[str], timeout: int = 45) -> subprocess.CompletedProcess[str]:
    return subprocess.run(args, text=True, capture_output=True, timeout=timeout, check=False)


def chart_readback(pdf: Path) -> dict:
    raster = subprocess.run(
        ["pdftoppm", "-f", "1", "-l", "1", "-scale-to", "1100", "-singlefile", str(pdf)],
        capture_output=True, timeout=45, check=False,
    )
    if raster.returncode != 0:
        raise ValueError("Poppler chart rasterization failed")
    rgb = tuple(bytes.fromhex(CHART_COLOR))
    return measure_chart_bars(raster.stdout, rgb, tuple(value for _, value in CHART_VALUES))


def complex_docx(path: Path) -> None:
    """Generate a synthetic table and explicit two-column section."""
    parts = common("officeDocument", "word/document.xml",
                   "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
    def paragraph(token: str) -> str:
        return f'<w:p><w:r><w:t>{token}</w:t></w:r></w:p>'
    cells = "".join(f'<w:tc><w:tcPr><w:tcW w:w="2000" w:type="dxa"/></w:tcPr>{paragraph(token)}</w:tc>'
                    for token in ("TableAlpha", "TableBeta"))
    parts["word/document.xml"] = xml(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main"><w:body>'
        '<w:tbl><w:tblPr><w:tblW w:w="4000" w:type="dxa"/></w:tblPr>'
        '<w:tblGrid><w:gridCol w:w="2000"/><w:gridCol w:w="2000"/></w:tblGrid>'
        f'<w:tr>{cells}</w:tr></w:tbl>'
        + paragraph("ColumnLeft")
        + '<w:p><w:r><w:br w:type="column"/></w:r></w:p>'
        + paragraph("ColumnRight")
        + '<w:sectPr><w:pgSz w:w="12240" w:h="15840"/>'
          '<w:pgMar w:top="1440" w:right="1440" w:bottom="1440" w:left="1440"/>'
          '<w:cols w:num="2" w:space="720"/></w:sectPr></w:body></w:document>'
    )
    archive(path, parts)


def benchmark() -> dict:
    results = []
    renderer = shutil.which("libreoffice") or shutil.which("soffice")
    renderer_version = None
    if renderer:
        try:
            version = command([renderer, "--version"], timeout=15)
            if version.returncode == 0:
                renderer_version = version.stdout.strip()
        except (OSError, subprocess.TimeoutExpired):
            pass
    with tempfile.TemporaryDirectory(prefix="office-probe-") as tmp:
        output = Path(tmp) / "pdf"
        output.mkdir()
        profile = Path(tmp) / "lo-profile"
        complex_source = Path(tmp) / DOCX_SLICE
        complex_docx(complex_source)
        for name in FIXTURES:
            source = complex_source if name == complex_source.name else CORPUS / name
            record = {
                "fixture": name,
                "source_sha256": hashlib.sha256(source.read_bytes()).hexdigest(),
                "renderer": "LibreOffice headless",
                "renderer_version": renderer_version,
                "status": "unverified",
            }
            try:
                if not renderer:
                    raise FileNotFoundError("libreoffice or soffice not found")
                proc = command([
                    renderer, "-env:UserInstallation=" + profile.as_uri(),
                    "--headless", "--convert-to", "pdf", "--outdir", str(output), str(source)
                ])
                pdf = output / (source.stem + ".pdf")
                record["renderer_exit_code"] = proc.returncode
                record["pdf_generated"] = pdf.is_file() and pdf.stat().st_size > 0
                if proc.returncode != 0 or not record["pdf_generated"]:
                    record["status"] = "import_or_export_failed"
                    record["diagnostic"] = (proc.stderr or proc.stdout)[-500:]
                else:
                    info = command(["pdfinfo", str(pdf)])
                    extracted = command(["pdftotext", "-layout", str(pdf), "-"])
                    pages = next((line.split(":", 1)[1].strip() for line in info.stdout.splitlines() if line.startswith("Pages:")), None)
                    text = extracted.stdout
                    record["page_count"] = int(pages) if pages and pages.isdigit() else None
                    record["expected_text_checks"] = {token: token in text for token in EXPECTED[name]}
                    record["status"] = ("text_readback_pass" if info.returncode == 0 and
                                        extracted.returncode == 0 and record["page_count"] and
                                        all(record["expected_text_checks"].values())
                                        else "text_readback_failed")
                    if name == PRINT_AREA_SLICE:
                        record["excluded_text_checks"] = {token: token not in text for token in EXCLUDED[name]}
                        record["expected_page_count"] = 1
                        record["status"] = (
                            "print_area_readback_pass" if record["status"] == "text_readback_pass"
                            and record["page_count"] == record["expected_page_count"]
                            and all(record["excluded_text_checks"].values())
                            else "print_area_readback_failed"
                        )
                    try:
                        bbox = command(["pdftotext", "-bbox", str(pdf), "-"])
                        if bbox.returncode != 0:
                            raise ValueError("Poppler bbox extraction failed")
                        record["text_geometry"] = measure(bbox.stdout)
                        record["geometry_status"] = "measured"
                        if name == DOCX_SLICE:
                            record["writer_columns"] = inspect_writer_columns(record["text_geometry"])
                            record["status"] = (
                                "writer_columns_readback_pass" if record["status"] == "text_readback_pass"
                                and all(record["writer_columns"]["checks"].values())
                                else "writer_columns_readback_failed"
                            )
                        if name == PRINT_AREA_SLICE:
                            pages = record["text_geometry"]["pages"]
                            record["expected_geometry_checks"] = {
                                "one_landscape_page": len(pages) == 1 and pages[0]["width_pt"] > pages[0]["height_pt"],
                                "no_off_page_words": all(page["outside_page_words"] == 0 for page in pages),
                            }
                            if not all(record["expected_geometry_checks"].values()):
                                record["status"] = "print_area_readback_failed"
                    except (ValueError, ParseError, OSError, subprocess.TimeoutExpired) as exc:
                        record["geometry_status"] = "measurement_failed"
                        record["geometry_diagnostic"] = str(exc)[:500]
                    if name == CHART_FIXTURE:
                        try:
                            record["chart_raster"] = chart_readback(pdf)
                        except (ValueError, OSError, subprocess.TimeoutExpired) as exc:
                            record["chart_diagnostic"] = str(exc)[:500]
                        record["status"] = (
                            "chart_readback_pass" if record["status"] == "text_readback_pass"
                            and record["page_count"] == 1 and record.get("geometry_status") == "measured"
                            and "chart_raster" in record and all(record["chart_raster"]["checks"].values())
                            else "chart_readback_failed"
                        )
            except (OSError, subprocess.TimeoutExpired) as exc:
                record["status"] = "renderer_unavailable_or_timeout"
                record["diagnostic"] = str(exc)[:500]
            results.append(record)
    return {
        "scope": "Synthetic basic, Word table/column and spreadsheet print-area/chart OOXML to PDF through LibreOffice",
        "limitations": [
            "Not a browser-only conversion benchmark",
            "Not Microsoft Office compatibility evidence",
            "Text extraction is not visual-layout or font fidelity",
            "The spreadsheet print-area probe does not verify visual merge fidelity",
            "The chart probe tests one solid-fill column series, not other chart types, font fidelity, or scans"
        ],
        "results": results,
    }


if __name__ == "__main__":
    assert all((CORPUS / name).is_file() for name in FIXTURES if name != DOCX_SLICE), "Generate fixtures first"
    report = benchmark()
    REPORT.write_text(json.dumps(report, indent=2, ensure_ascii=False) + "\n", encoding="utf-8")
    print(REPORT.read_text(encoding="utf-8"))
    writer = next(result for result in report["results"] if result["fixture"] == DOCX_SLICE)
    if writer["status"] != "writer_columns_readback_pass":
        raise SystemExit("O-02 synthetic Writer table/column baseline failed; see renderer-report.json")
    spreadsheet = next(result for result in report["results"] if result["fixture"] == PRINT_AREA_SLICE)
    if spreadsheet["status"] != "print_area_readback_pass" or spreadsheet.get("geometry_status") != "measured":
        raise SystemExit("O-05 synthetic print-area baseline failed; see renderer-report.json")
    chart = next(result for result in report["results"] if result["fixture"] == CHART_FIXTURE)
    if chart["status"] != "chart_readback_pass":
        raise SystemExit("O-05 synthetic chart baseline failed; see renderer-report.json")
