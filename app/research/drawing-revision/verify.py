"""Independent fixed generated drawings only; in-memory verification."""
import base64, io, json, sys
import pymupdf as pdf
from PIL import Image

data=json.load(sys.stdin)
assert set(data)=={'old','donor','output','previews'}
assert all(len(data[k])<200000 for k in ('old','donor','output'))
assert len(data['previews'])==3 and all(len(p)<200000 for p in data['previews'])
def read(k): return pdf.open(stream=base64.b64decode(data[k]),filetype='pdf')
def label(p):
    rows=[line for line in p.get_text().splitlines() if ' REV ' in line]
    assert len(rows)==1
    return rows[0]
def pixels(p):
    pix=p.get_pixmap(annots=False)
    return (pix.width,pix.height,pix.n,pix.samples)
def mark(p):
    a=list(p.annots() or [])
    assert len(a)==1 and a[0].type[1]=='Square'
    a=a[0]
    assert a.info['id']=='editor-shape-review-a101'
    assert abs(a.opacity-.75)<1e-6 and a.border['width']==2
    assert a.colors['stroke']==[224/255,32/255,32/255] or all(abs(c-v)<1e-6 for c,v in zip(a.colors['stroke'],[224/255,32/255,32/255]))
    assert p.parent.xref_get_key(a.xref,'AP')[0]=='dict'
    assert p.parent.xref_get_key(a.xref,'Rect')[1]=='[73 151 119 187]'
    assert p.parent.xref_get_key(a.xref,'RD')[1]=='[2 2 2 2]'
    return tuple(a.rect)
with read('old') as old,read('donor') as donor,read('output') as out:
    assert len(old)==len(out)==3 and len(donor)==2
    assert [label(p) for p in old]==['A101 REV A','A102 REV A','A103 REV A']
    assert [label(p) for p in donor]==['A103 REV B','A101 REV B']
    assert [label(p) for p in out]==['A101 REV B','A102 REV A','A103 REV B']
    assert mark(old[0])==mark(out[0])
    assert not list(out[1].annots() or []) and not list(out[2].annots() or [])
    for i,(ref,p) in enumerate(zip([donor[1],old[1],donor[0]],out)):
        assert ref.rect==p.rect==pdf.Rect(0,0,240,180) and ref.mediabox==p.mediabox and ref.cropbox==p.cropbox and p.rotation==ref.rotation==90
        assert ref.get_text()==p.get_text() and pixels(ref)==pixels(p)
        with Image.open(io.BytesIO(base64.b64decode(data['previews'][i]))) as preview:
            assert preview.size==(240,180)
            # Known interior colors from independently transformed PDF coordinates.
            pix=p.get_pixmap(annots=False)
            image=Image.frombytes('RGB',(pix.width,pix.height),pix.samples)
            for x,y,color in [(35,40,(255,0,0)),(135,65,(0,255,0)),(85,195,(0,0,255))]:
                # PyMuPDF rotation/crop transforms vary by version; compare
                # actual expected displayed coordinates from the fixed crop.
                display=(y-15,x-10)
                assert image.getpixel(display)==color
                assert preview.convert('RGB').getpixel(display)==color
            if i==0:
                # A center sample along the known top rectangle edge. Confirm
                # native appearance renders in both independent and preview readers.
                rendered=p.get_pixmap(annots=True)
                rendered_image=Image.frombytes('RGB',(rendered.width,rendered.height),rendered.samples)
                spot=(170,86)
                assert image.getpixel(spot)==(255,255,255)
                for sample in (rendered_image.getpixel(spot),preview.convert('RGB').getpixel(spot)):
                    assert sample[0]>180 and sample[1]<155 and sample[2]<155
print(json.dumps(dict(reader='PyMuPDF+Pillow',pageIds=['A101','A102','A103'],revisions=['B','A','B'],exactContentPixels=3,nativeRectangle=True,previewPages=3)))
