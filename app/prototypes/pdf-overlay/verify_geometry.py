"""Reopen the synthetic receipt using PyMuPDF, independent of both JS engines."""
import sys
import fitz
from pathlib import Path
doc=fitz.open(Path(sys.argv[1]))
expected=[
 ((260,180),(10,140,49,169),(86,104,121,130)),
 ((180,260),(10,10,39,49),(64,81,90,116)),
 ((260,180),(210,10,249,39),(158,59,193,85)),
 ((180,260),(140,210,169,249),(109,153,135,188)),
]
assert len(doc)==len(expected)
for p,(size,base,overlay) in zip(doc,expected):
 assert (p.rect.width,p.rect.height)==size and p.rotation==0
 pix=p.get_pixmap()
 for color,box,count in [((0,0,255),base,1200),((255,127,127),overlay,972)]:
  points=[(x,y) for y in range(pix.height) for x in range(pix.width)
          if max(abs(a-b) for a,b in zip(pix.pixel(x,y),color))<5]
  assert len(points)==count,(p.number,color,len(points))
  xs,ys=zip(*points)
  assert (min(xs),min(ys),max(xs),max(ys))==box
print('Independent rendered geometry and half-opacity color sample verified on four mixed-rotation pages.')
