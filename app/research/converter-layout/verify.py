"""Private in-process readback of generated synthetic TXT/CSV PDFs only."""
import base64
import collections
import json
import math
import sys
import pymupdf as pdf

assert pdf.VersionBind == "1.28.0"
data=json.load(sys.stdin)
assert data["mode"] in ("txt","csv") and len(data["pdf"])<2_000_000

def compact(text):
    return "".join(c for c in text if not c.isspace())

def common(doc,page):
    assert not doc.is_repaired
    assert doc.embfile_count()==0
    for key in ("OpenAction","AA","AcroForm","Names"):
        assert doc.xref_get_key(doc.pdf_catalog(),key)[0]=="null"
    assert not list(page.annots()) and not list(page.widgets()) and not page.get_links()
    assert any(doc.xref_get_key(f[0],"ToUnicode")[0]=="xref" for f in page.get_fonts(full=True))
    assert any(doc.extract_font(f[0])[3] for f in page.get_fonts(full=True))

def characters(page):
    return [c for b in page.get_text("rawdict")["blocks"] if "lines" in b
            for line in b["lines"] for span in line["spans"] for c in span["chars"]]

def matrix_dimensions(page,width,height):
    assert abs(page.rect.width-width)<0.02 and abs(page.rect.height-height)<0.02

def verify_ink(page, margin):
    pix=page.get_pixmap(colorspace=pdf.csGRAY,annots=True)
    ink=[i for i,v in enumerate(pix.samples) if v<220]
    assert ink
    xs=[i%pix.width for i in ink];ys=[i//pix.width for i in ink]
    assert min(xs)>=margin and min(ys)>=margin and max(xs)<pix.width-margin+1 and max(ys)<pix.height-margin+1

def glyph_gap(chars):
    xA=[c["origin"][0] for c in chars if c["c"]=="A"]
    xB=[c["origin"][0] for c in chars if c["c"]=="B"]
    assert len(xA)==len(xB)==1
    return xB[0]-xA[0]

def verify_csv(doc):
    width,height=(595.28,841.89) if data["orientation"]=="portrait" else (841.89,595.28)
    rows=[]
    empty_cells=0
    blank_rows=0
    multiline=False
    gaps={}
    for page in doc:
        common(doc,page)
        matrix_dimensions(page,width,height)
        verify_ink(page,34)
        # Reconstruct the actual drawn table grid from independent vector paths;
        # do not infer cell positions from the text or writer's intended output.
        bands=collections.defaultdict(list)
        for draw in page.get_drawings():
            rect=draw["rect"]
            assert draw["fill"] is not None
            assert rect.x0>=35.9 and rect.x1<=width-35.9 and rect.y0>=35.9 and rect.y1<=height-35.9
            bands[(round(rect.y0,2),round(rect.y1,2))].append(rect)
        grid=[sorted(bands[key],key=lambda r:r.x0) for key in sorted(bands)]
        assert grid
        for ri,cells in enumerate(grid):
            assert len(cells)==4, (page.number,ri,len(cells))
            assert abs(cells[0].x0-36)<0.02 and abs(cells[-1].x1-(width-36))<0.03
            assert all(abs(a.x1-b.x0)<0.03 for a,b in zip(cells,cells[1:]))
            if ri: assert abs(grid[ri-1][0].y1-cells[0].y0)<0.03
        actual=[[[] for _ in row] for row in grid]
        for char in characters(page):
            rect=pdf.Rect(char["bbox"])
            if not compact(char["c"]):continue
            center=(rect.x0+rect.x1)/2,(rect.y0+rect.y1)/2
            matches=[(r,c,box) for r,row in enumerate(grid) for c,box in enumerate(row)
                     if box.x0<=center[0]<box.x1 and box.y0<=center[1]<box.y1]
            assert len(matches)==1
            r,c,box=matches[0]
            assert rect.x0>=box.x0+4 and rect.x1<=box.x1-3 and rect.y0>=box.y0 and rect.y1<=box.y1
            actual[r][c].append(char)
        def value(chars):
            ordered=sorted(chars,key=lambda c:(round(c["origin"][1],2),c["origin"][0]))
            return "".join(c["c"] for c in ordered)
        expected_header=[compact(x) for x in data["rows"][0]]
        assert [value(c) for c in actual[0]]==expected_header
        for rects,cells in zip(grid[1:],actual[1:]):
            row=[value(c) for c in cells]
            rows.append(row)
            empty_cells+=sum(not x for x in row)
            if not any(row):blank_rows+=1
            if row[0] in ('R01','R07','R08'):
                gaps[row[0]]=glyph_gap(cells[2])
            if row[0]=="R06":
                # The original quoted cell contains a deliberately blank line.
                origins=sorted({round(c["origin"][1],2) for c in cells[2]})
                assert len(origins)==2 and abs(origins[1]-origins[0]-28)<0.03
                assert abs(rects[2].height-54)<0.03
                multiline=True
    assert rows==[[compact(x) for x in row] for row in data["rows"][1:]]
    assert blank_rows==1 and multiline
    assert abs(gaps['R01']-gaps['R07'])<0.03 and gaps['R01']-gaps['R08']>5
    return dict(rows=len(rows),columns=4,repeatedHeaders=len(doc),emptyCells=empty_cells,entirelyEmptyRows=blank_rows,
                preservedMultilineBlank=multiline,tabAdvanceRetained=True,literalDataOnly=True,inactivePdf=True)

def verify_txt(doc):
    width,height=(595.28,841.89) if data["paper"]=="a4" else (612,792)
    extracted=[]
    special={}
    for page in doc:
        common(doc,page)
        matrix_dimensions(page,width,height)
        # A text extractor uses font-level ascender/descender bounds, which
        # can extend just beyond the nominal line box (e.g. 40.896 pt).
        # Check actual raster ink separately against the printable margins.
        verify_ink(page,41)
        by_line=collections.defaultdict(list)
        for c in characters(page):
            rect=pdf.Rect(c["bbox"])
            assert rect.x0>=41.5 and rect.x1<=width-41.5 and rect.y0>=40.5 and rect.y1<=height-40, (page.number,rect,width,height)
            by_line[round(c["origin"][1],2)].append(c)
        for y,chars in sorted(by_line.items()):
            # Normalize whitespace only for text extraction; the independent
            # baseline/glyph origin checks below verify the actual gaps.
            raw="".join(c["c"] for c in sorted(chars,key=lambda c:c["origin"][0]))
            if not compact(raw):continue
            extracted.append(compact(raw))
            for marker in ("Before blank","After blank","Tab A","Space A","Four A"):
                if raw.startswith(marker):
                    special[marker]=(page.number,y,chars)
    assert extracted==[compact(s) for s in [data["heading"],*data["lines"]] if compact(s)]
    a,b=special["Before blank"],special["After blank"]
    assert a[0]==b[0] and abs(b[1]-a[1]-32)<0.03
    # Independent x-progression comparison with explicit one- and four-space
    # references: four-space tab rendering, not merely nonwhitespace text.
    tab=glyph_gap(special["Tab A"][2]);one=glyph_gap(special["Space A"][2]);four=glyph_gap(special["Four A"][2])
    assert abs(tab-four)<0.03 and tab-one>5
    return dict(markers=sum(x.startswith("Marker") for x in extracted),blankLineRetained=True,tabAdvanceRetained=True,
                literalDataOnly=True,inactivePdf=True)

with pdf.open(stream=base64.b64decode(data["pdf"]),filetype="pdf") as doc:
    assert len(doc)==data["pages"] and len(doc)>1
    print(json.dumps(verify_csv(doc) if data["mode"]=="csv" else verify_txt(doc)))
