"""Generate and validate self-authored PDFs. No network or user documents."""
import hashlib
import json
import random
import subprocess
import sys
from pathlib import Path
import fitz
import reportlab
from reportlab.pdfgen import canvas

qpdf = Path(sys.argv[1]).resolve(strict=True)
out = Path(sys.argv[2]).resolve()
out.mkdir(parents=True, exist_ok=False)
def run(*args):
    return subprocess.run([str(qpdf), *map(str, args)], check=True, text=True, capture_output=True).stdout
def sha(data):
    return hashlib.sha256(data).hexdigest()
def snapshot(path):
    with fitz.open(path) as doc:
        return [(p.get_text(), tuple(p.rect), p.rotation, sha(p.get_pixmap(matrix=fitz.Matrix(1,1), alpha=False).samples)) for p in doc]
def make(path, pages, dense):
    r = random.Random(397)
    c = canvas.Canvas(str(path), pagesize=(300,400), invariant=1, pageCompression=1)
    for i in range(pages):
        c.setFont("Helvetica", 12)
        c.drawString(20, 380, f"Self-authored page {i+1}")
        for _ in range(dense if i else 6):
            c.setFillColorRGB(r.random(),r.random(),r.random())
            c.rect(r.uniform(10,285), r.uniform(10,355), 5, 5, fill=1, stroke=0)
        c.showPage()
    c.save()
assert run("--version").splitlines()[0] == "qpdf version 12.4.4"
assert reportlab.Version == "4.4.10" and fitz.VersionBind == "1.26.6"
results=[]
for name, pages, dense in [("single",1,0),("multi",32,900)]:
    src, ordinary, linear = [out/f"{name}-{suffix}.pdf" for suffix in ["source","ordinary","linear"]]
    make(src, pages, dense)
    srcsha=sha(src.read_bytes())
    # Same settings, with linearization the only transformation option difference.
    run("--deterministic-id",src,ordinary)
    run("--deterministic-id","--linearize",src,linear)
    assert sha(src.read_bytes())==srcsha
    assert "File is not linearized" in run("--check",ordinary)
    check=run("--check-linearization",linear)
    run("--check",linear)
    original=snapshot(src)
    assert len(original)==pages and original==snapshot(ordinary)==snapshot(linear)
    info=subprocess.run(["pdfinfo",str(linear)],check=True,text=True,capture_output=True).stdout
    assert next(l for l in info.splitlines() if l.startswith("Optimized:")).split()[-1]=="yes"
    results.append(dict(fixture=name,pages=pages,source_sha256=srcsha,ordinary_sha256=sha(ordinary.read_bytes()),linear_sha256=sha(linear.read_bytes()), source_bytes=src.stat().st_size,ordinary_bytes=ordinary.stat().st_size,linear_bytes=linear.stat().st_size,qpdf_check_linearization=check.strip().split(": ")[-1],poppler_optimized=True,all_pages_geometry_rotation_text_raster_equal=True,source_unchanged=True))
print(json.dumps(dict(qpdf=run("--version").splitlines()[0],renderer=f"PyMuPDF {fitz.VersionBind}",generator=f"ReportLab {reportlab.Version}",fixtures=results),indent=2))
