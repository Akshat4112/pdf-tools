"""Generate bounded, original research fixtures, never user input."""
import datetime as dt
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
from docx import Document
from docx.shared import Inches
from PIL import Image, ImageDraw
import xlsxwriter

OUT = Path(sys.argv[1])
OUT.mkdir(parents=True, exist_ok=False)
FIXED = (2026, 1, 1, 0, 0, 0)

def normalize(source, dest, changes=None):
    with zipfile.ZipFile(source) as src, zipfile.ZipFile(dest, "w", zipfile.ZIP_DEFLATED) as out:
        for name in sorted(src.namelist()):
            data = src.read(name)
            if changes and name in changes:
                data = changes[name](data)
            item = zipfile.ZipInfo(name, FIXED)
            item.compress_type = zipfile.ZIP_DEFLATED
            item.create_system = 0
            out.writestr(item, data)

def make_docx(name, merged=False):
    img = Image.new("RGB", (64, 32), (220, 30, 30))
    ImageDraw.Draw(img).rectangle((32, 0, 63, 31), fill=(20, 70, 220))
    buf = io.BytesIO()
    img.save(buf, format="PNG")
    buf.seek(0)
    doc = Document()
    doc.core_properties.author = "Synthetic fixture"
    doc.core_properties.created = dt.datetime(2026,1,1,tzinfo=dt.timezone.utc)
    doc.core_properties.modified = doc.core_properties.created
    doc.add_paragraph("Fictional document")
    table = doc.add_table(rows=2, cols=2)
    for r, values in zip(table.rows, (("Item","Count"),("Widget","42"))):
        for cell, value in zip(r.cells, values):
            cell.text = value
    if merged:
        table.cell(0,0).merge(table.cell(0,1))
    doc.add_paragraph("Inline image follows")
    doc.add_picture(buf, width=Inches(2))
    doc.add_paragraph("End of document")
    temp = io.BytesIO()
    doc.save(temp)
    normalize(temp, OUT/name)

def make_xlsx():
    temp = io.BytesIO()
    wb = xlsxwriter.Workbook(temp, {"in_memory":True})
    wb.set_properties({"created":dt.datetime(2026,1,1)})
    spare = wb.add_worksheet("Exclude")
    spare.write("A1","OTHER_SHEET_SENTINEL")
    ws = wb.add_worksheet("Selected")
    ws.write("A1","OUTSIDE_RANGE_SENTINEL")
    ws.write("E3","OUTSIDE_COLUMN_SENTINEL")
    ws.write("B33","OUTSIDE_ROW_SENTINEL")
    amount = wb.add_format({"num_format":"0.00"})
    day = wb.add_format({"num_format":"yyyy-mm-dd"})
    ws.write_row("B2", ("Item","Amount","Day"))
    for i in range(1,31):
        r=i+1
        ws.write_string(r,1,f"Row{i:02d}")
        if i==1:
            # Intentionally stale cached result: never recalculate or execute the formula.
            ws.write_formula(r,2,"=1+1",amount,99.25)
        else:
            ws.write_number(r,2,i+0.25,amount)
        ws.write_datetime(r,3,dt.datetime(2026,1,1)+dt.timedelta(days=i-1),day)
    wb.close()
    temp.seek(0)
    normalize(temp,OUT/"range.xlsx")
    # Known negative fixture: missing cached formula result.
    temp.seek(0)
    def remove_cache(data):
        old=b'<f>1+1</f><v>99.25</v>'
        assert old in data
        return data.replace(old,b'<f>1+1</f>')
    normalize(temp,OUT/"missing-cache.xlsx",{"xl/worksheets/sheet2.xml":remove_cache})

make_docx("simple.docx")
make_docx("merged.docx",merged=True)
make_xlsx()
print(json.dumps({p.name:hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(OUT.iterdir())},indent=2))
