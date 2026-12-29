"""Maintained native reference on previously authored synthetic defects only."""
import hashlib
from io import BytesIO
import json
import os
from pathlib import Path
import re
import subprocess
import sys
import tempfile

import fitz
from PIL import Image
from pypdf import PdfReader

# Reuse the repository's existing project-authored reference and independent
# classic-xref verification. No source path, arbitrary PDF input or password.
sys.path.insert(0,str(Path(__file__).resolve().parents[1]))
from synthetic import reference, structure

MAX_BYTES=65536
MAX_PAGES=2
qpdf=Path(sys.argv[1]).resolve()
assert qpdf.name=='qpdf'
env={'PATH':os.defpath,'LD_LIBRARY_PATH':str(qpdf.parent.parent/'lib'),'LC_ALL':'C'}
version=subprocess.run([str(qpdf),'--version'],env=env,capture_output=True,check=True,timeout=10).stdout
assert b'qpdf version 12.4.4' in version
sha=lambda value:hashlib.sha256(value).hexdigest()

def native(args):
    # Synthetic filenames and bounded inputs only. Never publish raw diagnostics.
    return subprocess.run([str(qpdf),*map(str,args)],env=env,capture_output=True,timeout=10).returncode

def independent(path):
    data=path.read_bytes()
    if not 0<len(data)<=MAX_BYTES:
        raise ValueError('output-size')
    structure(data) # known fixtures and classic xref only
    strict=PdfReader(BytesIO(data),strict=True)
    if strict.is_encrypted or len(strict.pages)!=MAX_PAGES:
        raise ValueError('strict-reader-shape')
    text=[page.extract_text() for page in strict.pages]
    with fitz.open(path) as doc:
        if doc.is_repaired or doc.needs_pass or len(doc)!=MAX_PAGES:
            raise ValueError('independent-repair-or-shape')
        mupdf=[{'rect':list(page.rect),'rotation':page.rotation,'text':page.get_text(),'raster':sha(page.get_pixmap(alpha=False).samples)} for page in doc]
    ppm_prefix=path.with_suffix('')
    # Third-party independent Poppler rendering, capture all diagnostics.
    proc=subprocess.run(['pdftoppm','-r','72','-png',str(path),str(ppm_prefix)],capture_output=True,timeout=10)
    if proc.returncode:
        raise ValueError('poppler-render-failed')
    renders=[]
    for i in range(1,MAX_PAGES+1):
        output=Path(str(ppm_prefix)+'-'+str(i)+'.png')
        with Image.open(output) as image:
            rgb=image.convert('RGB')
            renders.append({'size':rgb.size,'raster':sha(rgb.tobytes())})
        output.unlink()
    return {'strict_text':text,'mupdf':mupdf,'poppler':renders}

def form_fixture():
    with fitz.open() as doc:
        page=doc.new_page(width=200,height=200)
        field=fitz.Widget()
        field.field_name='synthetic-field';field.field_type=fitz.PDF_WIDGET_TYPE_TEXT
        field.field_value='synthetic-value';field.rect=fitz.Rect(10,10,180,30)
        page.add_widget(field)
        return doc.tobytes()

original,xref=reference()
fixtures={
    'clean':original,
    'bad-startxref':re.sub(rb'startxref\n\d+',b'startxref\n1',original),
    'missing-xref':original[:xref]+b'%%EOF\n',
    'missing-eof':original.removesuffix(b'%%EOF\n'),
    'missing-page-stream':re.sub(rb'6 0 obj\n.*?endobj\n',b'',original,count=1,flags=re.S),
    'empty':b'',
    'truncated-severe':original[:40],
    'interactive-form':form_fixture(),
}
# Every operation is an internally-generated specimen with role-bound bytes.
# No password input or attempts; no external file picker or path.
results={}
with tempfile.TemporaryDirectory(prefix='synthetic-native-repair-') as folder:
    root=Path(folder)
    source=root/'input-clean.pdf';source.write_bytes(original)
    expected=independent(source)
    for role,content in fixtures.items():
        before=sha(content)
        path=root/('input-'+role+'.pdf');path.write_bytes(content)
        output=root/('candidate-'+role+'.pdf')
        row={'input_sha256':before,'input_bytes':len(content),'classification':'failed/refused','candidate_written':False}
        if role in ('empty','truncated-severe','interactive-form'):
            row['reason']='unsupported fixed research role; no repair attempted'
        else:
            assert 0<len(content)<=MAX_BYTES
            status=native(['--check',path])
            row['input_qpdf_check_exit']=status
            if role=='clean':
                assert status==0
                row['classification']='parseable; no rewrite offered'
            else:
                status=native(['--object-streams=disable',path,output])
                row['repair_qpdf_exit']=status
                if status in (0,3) and output.exists():
                    row['candidate_written']=True
                    row['candidate_bytes']=output.stat().st_size
                    try:
                        if not 0<row['candidate_bytes']<=MAX_BYTES:
                            raise ValueError('output-size')
                        row['candidate_sha256']=sha(output.read_bytes())
                        row['candidate_qpdf_check_exit']=native(['--check',output])
                        actual=independent(output)
                        matches={
                          'strict_page_text':actual['strict_text']==expected['strict_text'],
                          'mupdf_geometry_text_raster':actual['mupdf']==expected['mupdf'],
                          'poppler_raster':actual['poppler']==expected['poppler'],
                        }
                        row['independent_reference_matches']=matches
                        if row['candidate_qpdf_check_exit']==0 and all(matches.values()):
                            row['classification']='recovered synthetic reference copy'
                        else:
                            row['reason']='syntax/content mismatch; candidate discarded'
                    except Exception:
                        row['reason']='independent syntax/render refusal; candidate discarded'
                else:
                    row['reason']='native repair failed; no qualified output'
        row['original_unchanged']=sha(path.read_bytes())==before
        assert row['original_unchanged']
        if output.exists():
            # Only synthetic evidence is retained, no repaired file published.
            output.unlink()
        results[role]=row
assert results['clean']['classification']=='parseable; no rewrite offered'
assert results['missing-page-stream']['classification']=='failed/refused'
assert all(results[r]['classification']=='failed/refused' for r in ('empty','truncated-severe','interactive-form'))
assert any(row['classification']=='recovered synthetic reference copy' for row in results.values())
print(json.dumps({'native_engine':'qpdf 12.4.4','independent_readers':{'pypdf':__import__('pypdf').__version__,'PyMuPDF':fitz.VersionBind,'Poppler':subprocess.run(['pdftoppm','-v'],capture_output=True).stderr.decode().splitlines()[0]},'scope':'fixed self-authored synthetic specimens; no general repair','limits':{'source_output_bytes':MAX_BYTES,'pages':MAX_PAGES},'cases':results},indent=2))
