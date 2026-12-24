"""Synthetic-only offline raster feasibility probe. No user file interface."""
from io import BytesIO
from pathlib import Path
import json, tempfile, subprocess, re
import pymupdf as fitz
from PIL import Image

DPI = 144
MAX_PAGES = 6
MAX_PAGE_PIXELS = 2_000_000
MAX_PIXELS = 6_000_000
MAX_BYTES = 16 * 1024 * 1024
class Cancelled(Exception): pass

def synthetic():
    pdf = fitz.open()
    for i, size in enumerate([(180,120),(200,140),(200,160)]):
        page=pdf.new_page(width=size[0],height=size[1])
        page.draw_rect(fitz.Rect(20,20,80,70),color=None,fill=(1,0,0) if i==0 else (.4,) if i==1 else (1,0,0),fill_opacity=.5 if i==2 else 1)
        page.draw_rect(fitz.Rect(90,20,150,70),color=None,fill=(0,1,0) if i==0 else (.75,) if i==1 else (0,0,1),fill_opacity=.4 if i==2 else 1)
        page.insert_text((25,95),f'SYNTHETIC SELECTABLE {i}',fontsize=10)
        if i==1: page.set_rotation(90)
        if i==2: page.set_cropbox(fitz.Rect(10,10,190,150));page.set_rotation(270)
    data=pdf.tobytes();pdf.close();return data

def transform(rgb, mode):
    r,g,b=rgb
    if mode=='gray':
        y=(2126*r+7152*g+722*b+5000)//10000
        return (y,y,y)
    if mode=='invert': return (255-r,255-g,255-b)
    raise ValueError('unsupported mode')

def check(cancel):
    if cancel(): raise Cancelled()

def raster_copy(source,mode,cancel=lambda:False):
    """Return only a complete image-only result, never a partial file."""
    check(cancel)
    if mode not in ('gray','invert') or len(source)>MAX_BYTES: raise ValueError('unsupported mode or size')
    with fitz.open(stream=source,filetype='pdf') as src, fitz.open() as out:
        if src.is_encrypted or not 1<=len(src)<=MAX_PAGES: raise ValueError('unsupported source')
        # Whole-document preflight before allocating a raster.
        plans=[];total=0
        for page in src:
            check(cancel);r=page.rect*fitz.Matrix(DPI/72,DPI/72);w,h=r.irect.width,r.irect.height
            if w<=0 or h<=0 or w*h>MAX_PAGE_PIXELS: raise ValueError('per-page pixel limit')
            total+=w*h
            if total>MAX_PIXELS: raise ValueError('total pixel limit')
            plans.append((page.rect.width,page.rect.height,w,h))
        retained=0
        for i,(width,height,w,h) in enumerate(plans):
            check(cancel);pix=src[i].get_pixmap(dpi=DPI,colorspace=fitz.csRGB,alpha=False,annots=False)
            if (pix.width,pix.height)!=(w,h): raise ValueError('raster geometry mismatch')
            # A single page's raster; white-composited transparency is baked in.
            im=Image.frombytes('RGB',(w,h),pix.samples);del pix
            output=Image.new('RGB',(w,h))
            for top in range(0,h,64):
                check(cancel);row=im.crop((0,top,w,min(h,top+64)));row.putdata([transform(x,mode) for x in row.get_flattened_data()]);output.paste(row,(0,top));row.close()
            im.close();png=BytesIO();output.save(png,format='PNG');output.close();payload=png.getvalue();retained+=len(payload)
            if retained>MAX_BYTES:raise ValueError('encoded limit')
            page=out.new_page(width=width,height=height);page.insert_image(page.rect,stream=payload)
        check(cancel);result=out.tobytes(garbage=4,deflate=True);check(cancel)
        if len(result)>MAX_BYTES:raise ValueError('output limit')
        return result

def verify(source,result,mode,folder):
    src_path=folder/'source.pdf';out_path=folder/f'{mode}.pdf';src_path.write_bytes(source);out_path.write_bytes(result)
    # Independent Poppler rendering of input and output; exact interior samples
    # deliberately avoid antialiased edge/glyph positions.
    for label,path in [('source',src_path),(mode,out_path)]:
        subprocess.run(['pdftoppm','-r',str(DPI),'-png','-cropbox',str(path),str(folder/label)],check=True,stdout=subprocess.DEVNULL,stderr=subprocess.PIPE)
    info=subprocess.check_output(['pdfinfo','-f','1','-l','3',str(out_path)],text=True)
    sizes=re.findall(r'Page\s+(\d+) size:\s+([0-9.]+) x ([0-9.]+) pts',info)
    rotations=re.findall(r'Page\s+(\d+) rot:\s+(\d+)',info)
    assert len(sizes)==len(rotations)==3 and all(int(r)==0 for _,r in rotations)
    source_text=subprocess.check_output(['pdftotext',str(src_path),'-'],text=True)
    output_text=subprocess.check_output(['pdftotext',str(out_path),'-'],text=True)
    assert 'SYNTHETIC SELECTABLE' in source_text and not output_text.strip()
    results=[]
    with fitz.open(stream=source,filetype='pdf') as src,fitz.open(stream=result,filetype='pdf') as out:
        assert len(src)==len(out)
        for i,(a,b) in enumerate(zip(src,out)):
            assert a.rect==b.rect and b.rotation==0 and len(b.get_images())==1 and not b.get_text().strip()
            assert int(sizes[i][0])==i+1 and [float(sizes[i][1]),float(sizes[i][2])]==[a.rect.width,a.rect.height]
            with Image.open(folder/f'source-{i+1}.png').convert('RGB') as orig,Image.open(folder/f'{mode}-{i+1}.png').convert('RGB') as actual:
                assert orig.size==actual.size
                # Uniform 11×11 patches: compare every qualifying pixel, not only one color anchor.
                tested=0;worst=0
                for y in range(6,orig.height-6,9):
                    for x in range(6,orig.width-6,9):
                        p=orig.getpixel((x,y));patch=[orig.getpixel((x+dx,y+dy)) for dx in range(-5,6) for dy in range(-5,6)]
                        if any(v!=p for v in patch):continue
                        expected=transform(p,mode);got=actual.getpixel((x,y));delta=max(abs(e-g) for e,g in zip(expected,got));worst=max(worst,delta);tested+=1
                        assert delta<=3,(mode,i,x,y,expected,got,delta)
                assert tested>100
                results.append({'page':i+1,'sizePoints':[a.rect.width,a.rect.height],'inputRotation':a.rotation,'outputRotation':b.rotation,'pixels':list(actual.size),'uniformSamples':tested,'maxChannelDelta':worst,'outputTextEmpty':True})
    return results

def main():
    source=synthetic();original=bytes(source);report={'scope':'synthetic image-only feasibility; not browser, preview, production, colorimetric or redaction validation','dpi':DPI,'modes':{},'cancelledWithoutResult':False,'preflightRefusals':{},'limits':{'sourceBytes':MAX_BYTES,'pages':MAX_PAGES,'pixelsPerPage':MAX_PAGE_PIXELS,'totalPixels':MAX_PIXELS}}
    with tempfile.TemporaryDirectory() as d:
        for mode in ('gray','invert'):
            result=raster_copy(source,mode);report['modes'][mode]={'outputBytes':len(result),'independentPoppler':verify(source,result,mode,Path(d))}
        counter=0
        def cancel():
            nonlocal counter
            counter+=1;return counter>8
        try:raster_copy(source,'gray',cancel);raise AssertionError('cancel did not stop')
        except Cancelled: report['cancelledWithoutResult']=True
    for name,pages,size in [('oversize-page',1,(1000,1000)),('total-pixels',4,(700,700)),('page-count',7,(100,100))]:
        with fitz.open() as invalid:
            for _ in range(pages):invalid.new_page(width=size[0],height=size[1])
            try:raster_copy(invalid.tobytes(),'gray');raise AssertionError('limit accepted '+name)
            except ValueError as exc:report['preflightRefusals'][name]=str(exc)
    assert source==original;report['syntheticSourceBytesUnchanged']=True
    print(json.dumps(report,indent=2))
if __name__=='__main__':main()
