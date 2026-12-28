"""Independent readback of generated self-authored Office and PDF outputs."""
import hashlib
import json
import sys
from pathlib import Path
import fitz
import docx
import openpyxl
from docx import Document
from openpyxl import load_workbook

fixtures, results = map(Path, sys.argv[1:3])
def sha(raw): return hashlib.sha256(raw).hexdigest()
assert fitz.VersionBind == "1.26.6" and docx.__version__ == "1.2.0" and openpyxl.__version__ == "3.1.5"
expected_sources = {
    "simple.docx":"f25fb0c69f1efa2573c919bc7db395f833833b9f90bc1b714f4811f67dc0649b",
    "merged.docx":"cec59d9b74fa5c7f187e1192384df6ead247f6fbc0772d11def6a1a2c76c9581",
    "range.xlsx":"8ef363d92976fb400f27650456d830d488964d8206a00c7265832ba111c528be",
    "missing-cache.xlsx":"52d08a4a04883c5bf90dc38fd1f45ad1f5c8371eec53a949cfb7fbce39ae2985",
}
for file, expected in expected_sources.items():
    source=fixtures/file
    assert source.stat().st_size <= 65536 and sha(source.read_bytes())==expected, "not frozen synthetic source"

def rectclose(actual, expected):
    assert max(abs(a-b) for a,b in zip(actual,expected)) < .1, (actual,expected)
def one(seq):
    assert len(seq)==1, seq
    return seq[0]
def capture(path, doc):
    pages=[]
    for i, page in enumerate(doc):
        pix=page.get_pixmap(alpha=False)
        pix.save(str(results/(path.name+f".page{i+1}.png")))
        pages.append(sha(pix.samples))
    return pages

src=Document(fixtures/"simple.docx")
assert [[c.text for c in r.cells] for r in src.tables[0].rows]==[["Item","Count"],["Widget","42"]]
assert [p.text for p in src.paragraphs if p.text]==["Fictional document","Inline image follows","End of document"]
assert len(src.inline_shapes)==1 and src.inline_shapes[0].width==1828800 and src.inline_shapes[0].height==914400
merged=Document(fixtures/"merged.docx")
assert merged.tables[0]._tbl.xpath(".//w:gridSpan")
def check_docx(path):
    with fitz.open(path) as doc:
        assert not doc.is_repaired and len(doc)==1
        p=doc[0];rectclose(p.rect,(0,0,612,792))
        # The exact author-created order, and all four cells boxed independently.
        assert p.get_text().split()==["Fictional","document","Item","Count","Widget","42","Inline","image","follows","End","of","document"]
        table=src.tables[0]
        for ri,r in enumerate(table.rows):
            for ci,c in enumerate(r.cells):
                box=fitz.Rect(48+240*ci,78+26*ri,48+240*(ci+1),78+26*(ri+1))
                assert p.get_textbox(box).strip()==c.text
                assert box.contains(one(p.search_for(c.text)))
        image=one(p.get_image_info())
        rectclose(image["bbox"],(54,170,198,242))
        assert image["width"]==64 and image["height"]==32
        pix=p.get_pixmap(alpha=False)
        assert pix.pixel(64,180)==(220,30,30)
        assert pix.pixel(187,180)==(20,70,220)
        # Each of the four expected table border rectangles must survive actual rendering.
        expected=[(48+240*c,78+26*r,48+240*(c+1),78+26*(r+1)) for r in range(2) for c in range(2)]
        drawing=p.get_drawings()
        assert len(drawing)==4
        for d,e in zip(drawing,expected):
            rectclose(d["rect"],e)
        assert one(p.search_for("Inline image follows")).y1 < image["bbox"][1]
        assert one(p.search_for("End of document")).y0 > image["bbox"][3]
        return capture(path,doc)

wb=load_workbook(fixtures/"range.xlsx",data_only=True,read_only=True)
formula_book=load_workbook(fixtures/"range.xlsx",data_only=False,read_only=True)
negative=load_workbook(fixtures/"missing-cache.xlsx",data_only=True,read_only=True)
assert wb.sheetnames==["Exclude","Selected"] and wb["Exclude"]["A1"].value=="OTHER_SHEET_SENTINEL"
assert formula_book["Selected"]["C3"].value=="=1+1" and wb["Selected"]["C3"].value==99.25
assert negative["Selected"]["C3"].value is None
ws=wb["Selected"]
assert (ws["A1"].value,ws["E3"].value,ws["B33"].value)==("OUTSIDE_RANGE_SENTINEL","OUTSIDE_COLUMN_SENTINEL","OUTSIDE_ROW_SENTINEL")
assert ws["C3"].number_format=="0.00" and ws["D3"].number_format=="yyyy-mm-dd"
rows=[]
for r in ws.iter_rows(min_row=2,max_row=32,min_col=2,max_col=4,values_only=True):
    rows.append(list(r) if not rows else [r[0],format(r[1],".2f"),r[2].strftime("%Y-%m-%d")])
assert len(rows)==31 and rows[1][1]=="99.25"
def check_xlsx(path):
    with fitz.open(path) as doc:
        assert not doc.is_repaired and len(doc)==2
        recovered=[]
        for i,p in enumerate(doc):
            rectclose(p.rect,(0,0,612,792))
            assert "Selected B2:D32 - cached values; not recalculated" in p.get_text()
            assert "SENTINEL" not in p.get_text()
            expected_rows=[rows[0],*rows[(1 if i==0 else 25):(25 if i==0 else 31)]]
            drawing=p.get_drawings()
            assert len(drawing)==len(expected_rows)*3
            k=0
            for ri,expected_row in enumerate(expected_rows):
                y=74+26*ri
                actual_row=[]
                for ci,expected in enumerate(expected_row):
                    box=fitz.Rect(48+160*ci,y,48+160*(ci+1),y+26)
                    actual=p.get_textbox(box).strip()
                    assert actual==expected,(i,ri,ci,actual,expected)
                    rectclose(drawing[k]["rect"],box)
                    k+=1
                    actual_row.append(actual)
                if ri: recovered.append(actual_row)
            assert all(p.rect.contains(fitz.Rect(w[:4])) for w in p.get_text("words"))
        assert recovered==rows[1:]
        return capture(path,doc)

records={}
for name,fn in [("simple.docx",check_docx),("range.xlsx",check_xlsx)]:
    first=results/(name+".pdf")
    repeat=results/(name+".repeat.pdf")
    a,b=fn(first),fn(repeat)
    assert a==b
    records[name]={"source_sha256":sha((fixtures/name).read_bytes()),
                   "first_pdf_sha256":sha(first.read_bytes()),"repeat_pdf_sha256":sha(repeat.read_bytes()),
                   "render_page_sha256":a,"repeat_render_matches":True}
wb.close();formula_book.close();negative.close()
print(json.dumps({"reader":f"PyMuPDF {fitz.VersionBind}", "sources":f"Independent python-docx {docx.__version__} and openpyxl {openpyxl.__version__}",
                  "docx_table_image_paragraph_geometry_verified":True,
                  "xlsx_93_selected_source_cells_and_96_rendered_cells_verified":True,
                  "xlsx_cached_numeric_formula_preserved_not_recalculated":True,
                  "xlsx_outside_selection_excluded":True,"xlsx_pages_data_rows":[24,6],
                  "outputs":records},indent=2))
