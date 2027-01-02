"""Independent output checks on this harness's generated synthetic PDFs only."""
import json
import subprocess
import sys
from pathlib import Path
from hashlib import sha256
import fitz

pdf, expected = map(Path,sys.argv[1:])
model=json.loads(expected.read_text())
report=[]
with fitz.open(pdf) as doc:
    assert not doc.is_repaired and len(doc)==len(model["pages"]) and not doc.is_encrypted
    assert doc.embfile_count()==0
    for key in ("OpenAction","AA","AcroForm","Names"):
        assert doc.xref_get_key(doc.pdf_catalog(),key)[0]=="null"
    for i,pg in enumerate(doc):
        assert [pg.rect.width,pg.rect.height]==[595,842]
        assert not pg.get_links() and list(pg.annots() or [])==[] and list(pg.widgets() or [])==[]
        assert not pg.get_images()
        assert doc.xref_get_key(pg.xref,"AA")[0]=="null"
        lines=[line for block in pg.get_text("dict")["blocks"] if block["type"]==0 for line in block["lines"]]
        text=["".join(span["text"] for span in line["spans"]) for line in lines]
        sizes=[line["spans"][0]["size"] for line in lines]
        assert text==model["pages"][i] and sizes==model["sizes"][i]
        assert all(line["bbox"][0]>=47.9 and line["bbox"][2]<=547.1 and line["bbox"][1]>=20 and line["bbox"][3]<=822 for line in lines)
        pix=pg.get_pixmap()
        assert min(pix.samples)<255
        report.append({"lines":len(lines),"exact_text_and_sizes":True,"within_bounds":True,
                       "links_annotations_widgets_images_embeds_and_action_keys_absent":True,"raster_sha256":sha256(pix.samples).hexdigest()})
# Separate Poppler text extraction with exact page-level text lines.
raw=subprocess.check_output(["pdftotext","-layout",str(pdf),"-"],timeout=10).decode()
actual=[[line.strip() for line in page.splitlines() if line.strip()] for page in raw.split("\f") if page.strip()]
assert actual==model["pages"],(actual,model)
print(json.dumps({"pages":report,"poppler_exact_lines":True,"page_count":len(report)}))
