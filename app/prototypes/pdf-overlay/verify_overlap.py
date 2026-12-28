"""Independent readback for fixed authored rectangle variant receipts only."""
import hashlib
import json
from pathlib import Path
import sys
import fitz

root=Path(sys.argv[1])
# Source bounds independently measured from immutable original fixture renders.
sizes=[(260,180),(180,260),(260,180),(180,260)]
base_boxes=[(10,140,50,170),(10,10,40,50),(210,10,250,40),(140,210,170,250)]
top_boxes=[(10,60,50,90),(10,10,40,50),(90,10,130,40),(60,90,90,130)]
for role,sha,boxes,color in (
  ("base","bdf04368971048c903286d3d397f3aaff852ec4deb050dcc8f85e48c0242b0af",base_boxes,(0,0,255)),
  ("top","1c3d6a0e25893630ce5ce0798d8b5289bfe07240dd35b66b59a5b4dda554d08b",top_boxes,(255,0,0))):
    path=root/("variant-"+role+".pdf")
    assert hashlib.sha256(path.read_bytes()).hexdigest()==sha
    with fitz.open(path) as doc:
        assert len(doc)==4
        for page,box in zip(doc,boxes):
            pix=page.get_pixmap()
            pts=[(x,y) for y in range(pix.height) for x in range(pix.width) if pix.pixel(x,y)==color]
            assert len(pts)==1200
            xs,ys=zip(*pts)
            assert (min(xs),min(ys),max(xs)+1,max(ys)+1)==box

def region(x,y,box):
    # Skip a conservative 2-pixel boundary band; interior and exterior
    # coverage is checked, not potentially renderer-specific antialias edges.
    l,t,r,b=box
    if l+2<=x<r-2 and t+2<=y<b-2: return True
    if l-2<=x<r+2 and t-2<=y<b+2: return None
    return False

result={"scope":"four exact fixture pages; top-left full fit and opacity on simple overlap only","variants":{}}
for label,opacity in (("0.05",.05),("0.5",.5),("1",1)):
    path=root/("top-left-"+label+".pdf")
    pages=[]
    with fitz.open(path) as doc:
        assert len(doc)==4 and doc.embfile_count()==0
        for p,(size,base,top) in zip(doc,zip(sizes,base_boxes,top_boxes)):
            assert (p.rect.width,p.rect.height)==size and p.rotation==0
            assert not list(p.annots() or []) and not p.get_links()
            # All source crop dimensions have same limiting scale 1.8; top-left
            # fit is derived here directly in upright physical pixel coordinates.
            target=tuple(n*1.8 for n in top)
            pix=p.get_pixmap()
            counts={"overlap":0,"base_only":0,"overlay_only":0,"background":0}
            worst=0
            for y in range(pix.height):
                for x in range(pix.width):
                    a,b=region(x+.5,y+.5,base),region(x+.5,y+.5,target)
                    if a is None or b is None: continue
                    key="overlap" if a and b else "base_only" if a else "overlay_only" if b else "background"
                    counts[key]+=1
                    under=(0,0,255) if a else (255,255,255)
                    expected=tuple(round((1-opacity)*v+opacity*r) for v,r in zip(under,(255,0,0))) if b else under
                    pixel=pix.pixel(x,y)
                    err=max(abs(v-e) for v,e in zip(pixel,expected))
                    worst=max(worst,err)
                    assert err<=3,(label,p.number,key,(x,y),pixel,expected)
            assert all(count>0 for count in counts.values()),counts
            pages.append({"dimensions_pt":list(size),"stable_pixel_counts":counts,"max_channel_error":worst,
                          "raster_sha256":hashlib.sha256(pix.samples).hexdigest()})
    result["variants"][label]={"pages":pages,"pdf_sha256":hashlib.sha256(path.read_bytes()).hexdigest()}
result["pymupdf"]=fitz.VersionBind
print(json.dumps(result,sort_keys=True,indent=2))
