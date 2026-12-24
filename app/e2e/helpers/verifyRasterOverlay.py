"""Independent readback of actual synthetic browser downloads; no source changes."""
import sys
import hashlib
from pathlib import Path
import fitz
root=Path(sys.argv[1])
mode=sys.argv[2]
assert mode in ('original','tinted','image')
base=root/'base.pdf';top=root/'top.pdf';out=root/'result.pdf'
for path,digest in zip((base,top),sys.argv[3:5]):
 assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
samples=[
 ((260,180),(25,155),(100,115)),
 ((180,260),(25,25),(75,95)),
 ((260,180),(230,25),(175,70)),
 ((180,260),(155,230),(120,165)),
]
with fitz.open(base) as original,fitz.open(top) as overlay,fitz.open(out) as result:
 assert len(original)==len(overlay)==len(result)==4
 for i,(p,(size,base_point,top_point)) in enumerate(zip(result,samples)):
  assert (p.rect.width,p.rect.height)==size and p.rotation==0
  assert 'Selectable source text' in original[i].get_text()
  assert not p.get_text().strip() and len(p.get_images(full=True))==1 and not list(p.annots() or [])
  pix=p.get_pixmap()
  for point,wanted in [(base_point,(0,0,255)),(top_point,(255,127,127))]:
   got=pix.pixel(*point)
   assert max(abs(a-b) for a,b in zip(got,wanted))<=10,(i,mode,point,got,wanted)
  if mode=='tinted':
   before=original[i].get_pixmap().pixel(*base_point)
   assert max(before)<10,(i,'source black',before)
for path,digest in zip((base,top),sys.argv[3:5]):
 assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
print(mode,'4/4 independently rendered geometry and channel/opacity samples; image-only output, source PDFs unchanged')
