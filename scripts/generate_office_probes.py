#!/usr/bin/env python3
"""PT-SP-006: deterministic, synthetic Office structure probes (no user files).

Generate minimal OPC DOCX/XLSX/PPTX documents and independently read their
XML back. This is a parser baseline, NOT a visual fidelity benchmark.
"""
from __future__ import annotations

import argparse
import hashlib
import json
import zipfile
from pathlib import Path
from xml.etree import ElementTree as ET

ROOT = Path(__file__).resolve().parents[1]
OUT = ROOT / "fixtures" / "office"
NS = {
    "w": "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
    "x": "http://schemas.openxmlformats.org/spreadsheetml/2006/main",
    "a": "http://schemas.openxmlformats.org/drawingml/2006/main",
    "c": "http://schemas.openxmlformats.org/drawingml/2006/chart",
}
MARKER = "Synthetic Grüße 2026 — office probe"

def xml(s: str) -> bytes:
    return ('<?xml version="1.0" encoding="UTF-8" standalone="yes"?>' + s).encode("utf-8")

def archive(path: Path, parts: dict[str, bytes]) -> None:
    path.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(path, "w") as z:
        for name, payload in sorted(parts.items()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.compress_type = zipfile.ZIP_DEFLATED
            info.external_attr = 0o644 << 16
            z.writestr(info, payload)

def common(kind: str, main: str, content_type: str, extra_overrides: tuple[tuple[str, str], ...] = ()) -> dict[str, bytes]:
    return {
        "[Content_Types].xml": xml(
            '<Types xmlns="http://schemas.openxmlformats.org/package/2006/content-types">'
            '<Default Extension="rels" ContentType="application/vnd.openxmlformats-package.relationships+xml"/>'
            '<Default Extension="xml" ContentType="application/xml"/>'
            f'<Override PartName="/{main}" ContentType="{content_type}"/>'
            + "".join(f'<Override PartName="/{part}" ContentType="{type_name}"/>' for part, type_name in extra_overrides)
            + '</Types>'
        ),
        "_rels/.rels": xml(
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/{kind}" Target="{main}"/>'
            '</Relationships>'
        ),
    }

def complex_spreadsheet(path: Path) -> None:
    """Generate O-05's synthetic merge, hidden-row and print-area slice."""
    parts = common(
        "officeDocument", "xl/workbook.xml",
        "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml",
        (("xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"),),
    )
    parts["xl/workbook.xml"] = xml(
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="PrintProbe" sheetId="1" r:id="rId1"/></sheets>'
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'
        'PrintProbe!$A$1:$B$4</definedName></definedNames></workbook>'
    )
    parts["xl/_rels/workbook.xml.rels"] = xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" '
        'Target="worksheets/sheet1.xml"/></Relationships>'
    )
    def cell(address: str, token: str) -> str:
        return f'<c r="{address}" t="inlineStr"><is><t>{token}</t></is></c>'

    parts["xl/worksheets/sheet1.xml"] = xml(
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<dimension ref="A1:D7"/><cols><col min="1" max="4" width="24" customWidth="1"/></cols><sheetData>'
        f'<row r="1">{cell("A1", "MergedHeading")}</row>'
        f'<row r="2">{cell("A2", "VisibleLeft")}{cell("B2", "VisibleRight")}'
        f'{cell("D2", "OutsidePrintColumns")}</row>'
        f'<row r="3" hidden="1">{cell("A3", "HiddenRowSentinel")}</row>'
        f'<row r="4">{cell("B4", "PrintAreaEdge")}</row>'
        f'<row r="7">{cell("A7", "OutsidePrintRows")}</row>'
        '</sheetData><mergeCells count="1"><mergeCell ref="A1:B1"/></mergeCells>'
        '<pageMargins left="0.5" right="0.5" top="0.5" bottom="0.5" header="0.2" footer="0.2"/>'
        '<pageSetup paperSize="1" orientation="landscape"/></worksheet>'
    )
    archive(path, parts)


CHART_TITLE = "Mineral Chart"
CHART_VALUES = (("Quartz", 2), ("Mica", 5), ("Slate", 8))
CHART_COLOR = "E06020"
CHART_FIXTURE = "O-05-chart.xlsx"


def chart_spreadsheet(path: Path) -> None:
    """Generate one small column chart with data outside its printed range."""
    relationships = "http://schemas.openxmlformats.org/officeDocument/2006/relationships"
    chart_ns = "http://schemas.openxmlformats.org/drawingml/2006/chart"
    parts = common("officeDocument", "xl/workbook.xml",
                   "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", (
        ("xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"),
        ("xl/drawings/drawing1.xml", "application/vnd.openxmlformats-officedocument.drawing+xml"),
        ("xl/charts/chart1.xml", "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"),
    ))

    def relation(kind: str, target: str) -> bytes:
        return xml(
            '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
            f'<Relationship Id="rId1" Type="{relationships}/{kind}" Target="{target}"/></Relationships>'
        )

    parts["xl/workbook.xml"] = xml(
        f'<workbook xmlns="{NS["x"]}" xmlns:r="{relationships}">'
        '<sheets><sheet name="ChartProbe" sheetId="1" r:id="rId1"/></sheets>'
        '<definedNames><definedName name="_xlnm.Print_Area" localSheetId="0">'
        "ChartProbe!$A$1:$H$20</definedName></definedNames></workbook>"
    )
    parts["xl/_rels/workbook.xml.rels"] = relation("worksheet", "worksheets/sheet1.xml")
    parts["xl/worksheets/_rels/sheet1.xml.rels"] = relation("drawing", "../drawings/drawing1.xml")
    parts["xl/drawings/_rels/drawing1.xml.rels"] = relation("chart", "../charts/chart1.xml")
    rows = "".join(
        f'<row r="{i}"><c r="J{i}" t="inlineStr"><is><t>{label}</t></is></c>'
        f'<c r="K{i}"><v>{value}</v></c></row>' for i, (label, value) in enumerate(CHART_VALUES, 2)
    )
    parts["xl/worksheets/sheet1.xml"] = xml(
        f'<worksheet xmlns="{NS["x"]}" xmlns:r="{relationships}">'
        '<dimension ref="J2:K4"/><sheetFormatPr defaultRowHeight="15"/>'
        f'<sheetData>{rows}</sheetData>'
        '<pageMargins left="0.75" right="0.75" top="1" bottom="1" header="0.5" footer="0.5"/>'
        '<drawing r:id="rId1"/></worksheet>'
    )
    parts["xl/drawings/drawing1.xml"] = xml(
        '<wsDr xmlns="http://schemas.openxmlformats.org/drawingml/2006/spreadsheetDrawing" '
        f'xmlns:a="{NS["a"]}" xmlns:c="{chart_ns}" xmlns:r="{relationships}">'
        '<oneCellAnchor><from><col>0</col><colOff>0</colOff>'
        '<row>1</row><rowOff>0</rowOff></from><ext cx="4680000" cy="2880000"/>'
        '<graphicFrame><nvGraphicFramePr><cNvPr id="1" name="Mineral Chart"/><cNvGraphicFramePr/>'
        '</nvGraphicFramePr><xfrm/><a:graphic>'
        f'<a:graphicData uri="{chart_ns}"><c:chart r:id="rId1"/></a:graphicData></a:graphic>'
        '</graphicFrame><clientData/></oneCellAnchor></wsDr>'
    )

    def cache(values: list[str] | list[int]) -> str:
        return f'<ptCount val="{len(values)}"/>' + "".join(
            f'<pt idx="{i}"><v>{value}</v></pt>' for i, value in enumerate(values)
        )

    categories = cache([label for label, _ in CHART_VALUES])
    amounts = cache([amount for _, amount in CHART_VALUES])
    parts["xl/charts/chart1.xml"] = xml(
        f'<chartSpace xmlns="{chart_ns}" xmlns:a="{NS["a"]}"><chart>'
        f'<title><tx><rich><a:bodyPr/><a:p><a:r><a:t>{CHART_TITLE}</a:t></a:r></a:p></rich></tx></title>'
        '<plotArea><barChart><barDir val="col"/><grouping val="clustered"/>'
        '<ser><idx val="0"/><order val="0"/><spPr>'
        f'<a:solidFill><a:srgbClr val="{CHART_COLOR}"/></a:solidFill><a:ln><a:noFill/></a:ln></spPr>'
        f'<cat><strRef><f>ChartProbe!$J$2:$J$4</f><strCache>{categories}</strCache></strRef></cat>'
        f'<val><numRef><f>ChartProbe!$K$2:$K$4</f><numCache><formatCode>General</formatCode>{amounts}'
        '</numCache></numRef></val></ser><gapWidth val="150"/>'
        '<axId val="10"/><axId val="100"/></barChart>'
        '<catAx><axId val="10"/><scaling><orientation val="minMax"/></scaling><axPos val="b"/>'
        '<tickLblPos val="nextTo"/><crossAx val="100"/><crosses val="autoZero"/><lblOffset val="100"/></catAx>'
        '<valAx><axId val="100"/><scaling><orientation val="minMax"/><max val="10"/><min val="0"/></scaling>'
        '<axPos val="l"/><majorGridlines/><tickLblPos val="nextTo"/><crossAx val="10"/>'
        '<crosses val="autoZero"/><crossBetween val="between"/><majorUnit val="2"/></valAx>'
        '</plotArea><plotVisOnly val="1"/><dispBlanksAs val="gap"/></chart></chartSpace>'
    )
    archive(path, parts)


def generate() -> list[dict]:
    doc = OUT / "O-01-basic.docx"
    parts = common("officeDocument", "word/document.xml", "application/vnd.openxmlformats-officedocument.wordprocessingml.document.main+xml")
    parts["word/document.xml"] = xml(
        '<w:document xmlns:w="http://schemas.openxmlformats.org/wordprocessingml/2006/main">'
        f'<w:body><w:p><w:r><w:t>{MARKER}</w:t></w:r></w:p><w:sectPr/></w:body></w:document>'
    )
    archive(doc, parts)

    book = OUT / "O-04-basic.xlsx"
    parts = common("officeDocument", "xl/workbook.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet.main+xml", (("xl/worksheets/sheet1.xml", "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"),))
    parts["xl/workbook.xml"] = xml(
        '<workbook xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<sheets><sheet name="Probe" sheetId="1" r:id="rId1"/></sheets></workbook>'
    )
    parts["xl/_rels/workbook.xml.rels"] = xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/worksheet" Target="worksheets/sheet1.xml"/>'
        '</Relationships>'
    )
    parts["xl/worksheets/sheet1.xml"] = xml(
        '<worksheet xmlns="http://schemas.openxmlformats.org/spreadsheetml/2006/main">'
        '<sheetData><row r="1"><c r="A1" t="inlineStr"><is><t>Probe</t></is></c>'
        '<c r="B1"><v>42</v></c></row></sheetData></worksheet>'
    )
    archive(book, parts)

    complex_book = OUT / "O-05-print-area.xlsx"
    complex_spreadsheet(complex_book)

    chart_book = OUT / CHART_FIXTURE
    chart_spreadsheet(chart_book)

    deck = OUT / "O-06-basic.pptx"
    parts = common("officeDocument", "ppt/presentation.xml", "application/vnd.openxmlformats-officedocument.presentationml.presentation.main+xml", (("ppt/slides/slide1.xml", "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"),))
    parts["ppt/presentation.xml"] = xml(
        '<p:presentation xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:r="http://schemas.openxmlformats.org/officeDocument/2006/relationships">'
        '<p:sldIdLst><p:sldId id="256" r:id="rId1"/></p:sldIdLst>'
        '<p:sldSz cx="9144000" cy="5143500" type="screen16x9"/>'
        '<p:notesSz cx="6858000" cy="9144000"/></p:presentation>'
    )
    parts["ppt/_rels/presentation.xml.rels"] = xml(
        '<Relationships xmlns="http://schemas.openxmlformats.org/package/2006/relationships">'
        '<Relationship Id="rId1" Type="http://schemas.openxmlformats.org/officeDocument/2006/relationships/slide" Target="slides/slide1.xml"/>'
        '</Relationships>'
    )
    parts["ppt/slides/slide1.xml"] = xml(
        '<p:sld xmlns:p="http://schemas.openxmlformats.org/presentationml/2006/main" '
        'xmlns:a="http://schemas.openxmlformats.org/drawingml/2006/main">'
        '<p:cSld><p:spTree><p:nvGrpSpPr><p:cNvPr id="1" name=""/><p:cNvGrpSpPr/><p:nvPr/></p:nvGrpSpPr>'
        '<p:grpSpPr/><p:sp><p:nvSpPr><p:cNvPr id="2" name="Title"/><p:cNvSpPr/><p:nvPr/></p:nvSpPr>'
        '<p:spPr><a:xfrm><a:off x="914400" y="914400"/><a:ext cx="7315200" cy="1828800"/></a:xfrm>'
        '<a:prstGeom prst="rect"><a:avLst/></a:prstGeom></p:spPr>'
        '<p:txBody><a:bodyPr wrap="square"/><a:lstStyle><a:lvl1pPr/></a:lstStyle>'
        '<a:p><a:r><a:rPr lang="en-US"/><a:t>Office slide probe</a:t></a:r></a:p>'
        '</p:txBody></p:sp></p:spTree></p:cSld></p:sld>'
    )
    archive(deck, parts)
    return [
        {"id": "O-01", "file": doc, "expected": {"text": MARKER}},
        {"id": "O-04", "file": book, "expected": {"sheet": "Probe", "A1": "Probe", "B1": "42"}},
        {"id": "O-05", "file": complex_book, "expected": {
            "sheet": "PrintProbe", "print_area": "A1:B4", "merged_range": "A1:B1", "hidden_row": 3,
            "cell_text": {
                "A1": "MergedHeading", "A2": "VisibleLeft", "B2": "VisibleRight", "D2": "OutsidePrintColumns",
                "A3": "HiddenRowSentinel", "B4": "PrintAreaEdge", "A7": "OutsidePrintRows",
            },
        }},
        {"id": "O-05-chart", "file": chart_book, "expected": {
            "sheet": "ChartProbe", "print_area": "A1:H20", "chart_title": CHART_TITLE,
            "categories_and_values": CHART_VALUES, "fill_rgb": CHART_COLOR,
        }},
        {"id": "O-06", "file": deck, "expected": {"slides": 1, "text": "Office slide probe"}},
    ]

def verify(path: Path, fixture_id: str) -> None:
    with zipfile.ZipFile(path) as z:
        names = z.namelist()
        assert len(names) == len(set(names)), "duplicate ZIP entries"
        assert "[Content_Types].xml" in names and "_rels/.rels" in names
        assert all(not n.startswith("/") and ".." not in Path(n).parts for n in names)
        assert all(i.file_size < 1024 * 1024 for i in z.infolist())
        for name in names:
            if name.endswith((".xml", ".rels")) or name == "[Content_Types].xml":
                ET.fromstring(z.read(name))
        content_types = ET.fromstring(z.read("[Content_Types].xml"))
        overrides = {node.attrib["PartName"]: node.attrib["ContentType"] for node in content_types.findall("{http://schemas.openxmlformats.org/package/2006/content-types}Override")}
        if fixture_id in {"O-04", "O-05", "O-05-chart"}:
            assert overrides.get("/xl/worksheets/sheet1.xml") == "application/vnd.openxmlformats-officedocument.spreadsheetml.worksheet+xml"
        elif fixture_id == "O-06":
            assert overrides.get("/ppt/slides/slide1.xml") == "application/vnd.openxmlformats-officedocument.presentationml.slide+xml"
        if fixture_id == "O-01":
            root = ET.fromstring(z.read("word/document.xml"))
            assert "".join(t.text or "" for t in root.findall(".//w:t", NS)) == MARKER
        elif fixture_id == "O-04":
            root = ET.fromstring(z.read("xl/workbook.xml"))
            assert root.find(".//x:sheet", NS).attrib["name"] == "Probe"
            root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
            assert root.find(".//x:c[@r='A1']/x:is/x:t", NS).text == "Probe"
            assert root.find(".//x:c[@r='B1']/x:v", NS).text == "42"
        elif fixture_id == "O-05":
            root = ET.fromstring(z.read("xl/workbook.xml"))
            assert root.find(".//x:sheet", NS).attrib["name"] == "PrintProbe"
            name = root.find(".//x:definedName[@name='_xlnm.Print_Area']", NS)
            assert name is not None and name.attrib["localSheetId"] == "0" and name.text == "PrintProbe!$A$1:$B$4"
            root = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
            assert [node.attrib["ref"] for node in root.findall(".//x:mergeCell", NS)] == ["A1:B1"]
            assert [node.attrib["r"] for node in root.findall(".//x:row[@hidden='1']", NS)] == ["3"]
            assert root.find("x:pageSetup", NS).attrib["orientation"] == "landscape"
            assert {node.attrib["r"]: node.find("x:is/x:t", NS).text for node in root.findall(".//x:c", NS)} == {
                "A1": "MergedHeading", "A2": "VisibleLeft", "B2": "VisibleRight", "D2": "OutsidePrintColumns",
                "A3": "HiddenRowSentinel", "B4": "PrintAreaEdge", "A7": "OutsidePrintRows",
            }
        elif fixture_id == "O-05-chart":
            assert overrides.get("/xl/drawings/drawing1.xml") == "application/vnd.openxmlformats-officedocument.drawing+xml"
            assert overrides.get("/xl/charts/chart1.xml") == "application/vnd.openxmlformats-officedocument.drawingml.chart+xml"
            workbook = ET.fromstring(z.read("xl/workbook.xml"))
            assert workbook.find(".//x:definedName[@name='_xlnm.Print_Area']", NS).text == "ChartProbe!$A$1:$H$20"
            sheet = ET.fromstring(z.read("xl/worksheets/sheet1.xml"))
            assert sheet.find("x:drawing", NS) is not None
            cells = [(row.find("x:c/x:is/x:t", NS).text, int(row.find("x:c/x:v", NS).text))
                     for row in sheet.findall("x:sheetData/x:row", NS)]
            assert tuple(cells) == CHART_VALUES
            drawing = ET.fromstring(z.read("xl/drawings/drawing1.xml"))
            assert drawing.find(".//c:chart", NS) is not None
            chart = ET.fromstring(z.read("xl/charts/chart1.xml"))
            assert chart.find("c:chart/c:title//a:t", NS).text == CHART_TITLE
            series = chart.find(".//c:barChart/c:ser", NS)
            assert series.find("c:cat/c:strRef/c:f", NS).text == "ChartProbe!$J$2:$J$4"
            assert series.find("c:val/c:numRef/c:f", NS).text == "ChartProbe!$K$2:$K$4"
            assert series.find("c:spPr/a:solidFill/a:srgbClr", NS).attrib["val"] == CHART_COLOR
            assert [item.text for item in series.findall("c:cat/c:strRef/c:strCache/c:pt/c:v", NS)] == [label for label, _ in CHART_VALUES]
            assert [int(item.text) for item in series.findall("c:val/c:numRef/c:numCache/c:pt/c:v", NS)] == [value for _, value in CHART_VALUES]
        elif fixture_id == "O-06":
            root = ET.fromstring(z.read("ppt/presentation.xml"))
            assert len(root.findall(".//{http://schemas.openxmlformats.org/presentationml/2006/main}sldId")) == 1
            root = ET.fromstring(z.read("ppt/slides/slide1.xml"))
            assert "Office slide probe" in [t.text for t in root.findall(".//a:t", NS)]
            shape = root.find(".//{http://schemas.openxmlformats.org/presentationml/2006/main}sp/{http://schemas.openxmlformats.org/presentationml/2006/main}spPr", NS)
            assert shape is not None and shape.find("{http://schemas.openxmlformats.org/drawingml/2006/main}xfrm") is not None, "slide shape needs explicit geometry"
            assert shape.find("{http://schemas.openxmlformats.org/drawingml/2006/main}prstGeom") is not None, "slide shape needs preset geometry"

def main() -> None:
    parser = argparse.ArgumentParser()
    parser.add_argument("--check", action="store_true", help="Verify generated files match committed manifest")
    args = parser.parse_args()
    entries = generate()
    manifest = []
    for entry in entries:
        path = entry["file"]
        verify(path, entry["id"])
        manifest.append({
            "id": entry["id"], "file": str(path.relative_to(ROOT)),
            "sha256": hashlib.sha256(path.read_bytes()).hexdigest(),
            "bytes": path.stat().st_size, "expected": entry["expected"],
            "verification": "stdlib ZIP/XML structural readback only; no Office rendering or fidelity claim",
        })
    output = json.dumps({"generator": "Python standard library OOXML synthetic probe v1", "fixtures": manifest}, indent=2, ensure_ascii=False) + "\n"
    manifest_path = OUT / "manifest.json"
    if args.check:
        assert manifest_path.exists(), "Run generator first and commit manifest"
        assert manifest_path.read_text(encoding="utf-8") == output, "Fixture manifest drift"
    else:
        manifest_path.write_text(output, encoding="utf-8")
    print(f"Verified {len(entries)} synthetic Office structure probes")

if __name__ == "__main__":
    main()
