"""Independent geometry and color readback of a reordered/reused synthetic overlay."""
import hashlib
from pathlib import Path
import sys
import fitz

root=Path(sys.argv[1])
base,top,out=(root/f for f in ('base.pdf','top.pdf','result.pdf'))
for path,digest in zip((base,top),sys.argv[2:4]):
    assert hashlib.sha256(path.read_bytes()).hexdigest()==digest

def bounds(pix, matches):
    points=[(x,y) for y in range(pix.height) for x in range(pix.width)
            if matches(pix.pixel(x,y))]
    assert points
    return (min(x for x,y in points), min(y for x,y in points),
            max(x for x,y in points)+1, max(y for x,y in points)+1)

with fitz.open(base) as b, fitz.open(top) as t, fitz.open(out) as o:
    assert len(b)==len(o)==4 and len(t)==2
    for i, index in enumerate((1,0,1,0)):
        src, overlay, result=b[i],t[index],o[i]
        w,h=src.rect.width,src.rect.height
        tw,th=overlay.rect.width,overlay.rect.height
        assert (result.rect.width,result.rect.height)==(w,h)
        assert result.rotation==0 and not result.get_text().strip()
        assert len(result.get_images(full=True))==1 and not list(result.annots() or [])
        # Derive the visible red source rectangle from a different PDF renderer,
        # not the JS planner. Convert its bounds through centered half-fit.
        rect=bounds(overlay.get_pixmap(),lambda c:c[0]>245 and c[1]<10 and c[2]<10)
        scale=min(w/tw,h/th)*0.5
        x,y=(w-tw*scale)/2,(h-th*scale)/2
        expected=(x+rect[0]*scale,y+rect[1]*scale,x+rect[2]*scale,y+rect[3]*scale)
        pix=result.get_pixmap()
        actual=bounds(pix,lambda c:c[0]>245 and 117<=c[1]<=137 and 117<=c[2]<=137)
        assert max(abs(a-e) for a,e in zip(actual,expected))<=3,(i,index,actual,expected)
        source_blue=bounds(src.get_pixmap(),lambda c:c[2]>245 and c[0]<10 and c[1]<10)
        actual_blue=bounds(pix,lambda c:c[2]>245 and c[0]<10 and c[1]<10)
        assert max(abs(a-e) for a,e in zip(actual_blue,source_blue))<=2,(i,actual_blue,source_blue)
for path,digest in zip((base,top),sys.argv[2:4]):
    assert hashlib.sha256(path.read_bytes()).hexdigest()==digest
print('4/4 mapped output pages: independent geometry/opacity and base ink; original synthetic sources unchanged')
