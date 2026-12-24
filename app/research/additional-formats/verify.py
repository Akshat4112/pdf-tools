"""Read back only locally generated inert SVG/TIFF and known ordinary PDF bytes."""
import base64
import io
import json
import sys
import xml.etree.ElementTree as ET
from PIL import Image
import pymupdf as pdf

data=json.load(sys.stdin)
assert set(data)=={'pdf','page','png','svg','tiff'} and data['page'] in (1,2)
assert all(isinstance(data[k],str) and len(data[k]) <= 1_400_000 for k in ('pdf','png','svg','tiff'))
raw={k:base64.b64decode(data[k],validate=True) for k in ('pdf','png','svg','tiff')}
assert len(raw['pdf'])<=64*1024 and len(raw['png'])<=512*1024
assert len(raw['svg'])<=1024*1024 and len(raw['tiff'])<=1024*1024
page_no=data['page']
w,h,rotation=((192,240,90),(240,200,270))[page_no-1]
png=Image.open(io.BytesIO(raw['png']))
assert png.format=='PNG' and png.size==(w,h)
assert png.convert('RGBA').getchannel('A').getextrema()==(255,255)
baseline=png.convert('RGB')
# Exact namespace/attributes/tree and data payload; no secondary elements,
# script, links, input markup, DTD or arbitrary XML resource. This is not a
# validator/decoder for externally supplied SVG.
xml=raw['svg']
assert xml.startswith(b'<svg ') and xml.endswith(b'</svg>') and b'<!' not in xml
root=ET.fromstring(xml)
ns='{http://www.w3.org/2000/svg}'
assert root.tag==ns+'svg' and root.attrib=={'width':str(w),'height':str(h),'viewBox':f'0 0 {w} {h}'} and len(root)==1
child=root[0]
uri=child.attrib['{http://www.w3.org/1999/xlink}href']
assert child.tag==ns+'image' and len(child)==0 and not child.text and not child.tail and not root.text
assert child.attrib=={'x':'0','y':'0','width':str(w),'height':str(h),'{http://www.w3.org/1999/xlink}href':uri}
assert uri.startswith('data:image/png;base64,') and base64.b64decode(uri.split(',',1)[1],validate=True)==raw['png']
# Independently render the exact just-validated, one-image generated wrapper.
# Never offer this parser to user-controlled SVG.
with pdf.open(stream=xml,filetype='svg') as svg_doc:
    assert len(svg_doc)==1
    s=svg_doc[0]
    pix=s.get_pixmap(matrix=pdf.Matrix(w/s.rect.width,h/s.rect.height),colorspace=pdf.csRGB,alpha=False)
    assert (pix.width,pix.height)==(w,h)
    svg_image=Image.frombytes('RGB',(w,h),pix.samples)
    assert svg_image.tobytes()==baseline.tobytes()
with Image.open(io.BytesIO(raw['tiff'])) as t:
    assert t.format=='TIFF' and t.mode=='RGB' and t.size==(w,h) and t.n_frames==1
    tags=t.tag_v2
    assert tags[258]==(8,8,8) and tags[259]==1 and tags[262]==2 and tags[274]==1 and tags[277]==3
    assert tags[278]==h and tags[273]==(204,) and tags[279]==(w*h*3,) and tags[284]==1 and tags[296]==2
    assert float(tags[282])==float(tags[283])==96 and len(raw['tiff'])==204+w*h*3
    assert set(tags)=={256,257,258,259,262,273,274,277,278,279,282,283,284,296}
    assert t.tobytes()==baseline.tobytes()
# Independent source renderer: confirm all interior pixels from explicit
# coloured drawing witnesses, not simply two encodings of a blank page.
with pdf.open(stream=raw['pdf'],filetype='pdf') as source:
    p=source[page_no-1]
    assert len(source)==2 and p.rotation==rotation
    pix=p.get_pixmap(dpi=96,colorspace=pdf.csRGB,alpha=False)
    assert (pix.width,pix.height)==(w,h)
    ref=Image.frombytes('RGB',(w,h),pix.samples)
    required={(255,0,0):0,(0,255,0):0,(0,0,255):0,(255,255,255):0}
    for y in range(2,h-2,3):
        for x in range(2,w-2,3):
            colour=ref.getpixel((x,y))
            if colour in required and all(ref.getpixel((x+dx,y+dy))==colour for dx,dy in ((2,0),(-2,0),(0,2),(0,-2))):
                assert all(abs(a-b)<=3 for a,b in zip(baseline.getpixel((x,y)),colour))
                required[colour]+=1
    assert all(n>100 for n in required.values()),required
print(json.dumps(dict(reader='PyMuPDF+Pillow+ElementTree',page=page_no,width=w,height=h,rotation=rotation,svgRasterEqual=True,tiffRasterEqual=True,independentSourceInteriors=True,svgBytes=len(raw['svg']),tiffBytes=len(raw['tiff']))))
