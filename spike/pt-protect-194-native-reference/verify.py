"""Native-only authorized synthetic reference; not a file-unlocking tool.

The only input PDF is authored in this process, and the only encrypted input
is the just-created protected copy. Credentials are generated in memory for
this test; no user input, password discovery, log output or disk password file.
"""
import hashlib
import json
import os
from pathlib import Path
import secrets
import subprocess
import sys
import tempfile
import fitz

MAX_BYTES=65536
MAX_PAGES=2
qpdf=Path(sys.argv[1]).resolve()
assert qpdf.name=='qpdf'
env={'PATH':os.defpath,'LD_LIBRARY_PATH':str(qpdf.parent.parent/'lib'),'LC_ALL':'C'}
version=subprocess.run([str(qpdf),'--version'],env=env,capture_output=True,check=True,timeout=10).stdout
assert b'qpdf version 12.4.4' in version
credentials=tuple(secrets.token_urlsafe(24) for _ in range(3))
assert len(set(credentials))==3
user,owner,wrong=credentials

def sha(data):
    return hashlib.sha256(data).hexdigest()

diagnostic_matches=[]

def job(config,success=True,label='operation'):
    # All configuration including synthetic passwords goes into a stdin pipe,
    # never arguments, environment variables, a password file, or logs.
    # No raw stdout/stderr is persisted or printed (might contain credentials).
    completed=subprocess.run([str(qpdf),'--job-json-file=/dev/stdin'],input=json.dumps(config).encode(),capture_output=True,env=env,timeout=10)
    outputs=completed.stdout+completed.stderr
    # Detect and record only the operation class, never the diagnostic bytes.
    if any(value.encode() in outputs for value in credentials):
        diagnostic_matches.append(label)
    assert (completed.returncode==0)==success, 'unexpected synthetic reference result'
    return completed.stdout

def page_evidence(path,password=None):
    with fitz.open(path) as doc:
        if password is not None:
            assert doc.needs_pass and doc.authenticate(password)>0
        assert doc.page_count==MAX_PAGES
        return [{'size':list(page.rect),'text':page.get_text(),'raster':sha(page.get_pixmap(alpha=False).samples)} for page in doc]

with tempfile.TemporaryDirectory(prefix='synthetic-protect-reference-') as tmp:
    root=Path(tmp)
    source=root/'source.pdf'; encrypted=root/'protected.pdf'; unlocked=root/'authorized-copy.pdf'
    with fitz.open() as doc:
        for i,(w,h) in enumerate([(180,240),(240,180)]):
            page=doc.new_page(width=w,height=h)
            page.insert_text((20,30),'Synthetic page '+str(i+1))
            page.draw_rect(fitz.Rect(20,50,80,85),color=(0.1,0.3,0.7),fill=(0.1,0.3,0.7))
        doc.save(source)
    original=source.read_bytes()
    assert 0<len(original)<=MAX_BYTES
    source_digest=sha(original)
    expected=page_evidence(source)
    job({'inputFile':str(source),'outputFile':str(encrypted),'encrypt':{'userPassword':user,'ownerPassword':owner,'256bit':{'print':'none','modify':'none','extract':'n'}}})
    protected=encrypted.read_bytes()
    assert 0<len(protected)<=MAX_BYTES
    protected_digest=sha(protected)
    # Fixed positive and negative credential checks on our own generated PDF.
    info=job({'inputFile':str(encrypted),'password':user,'showEncryption':''},label='inspection of encryption')
    assert b'R = 6' in info and b'AESv3' in info
    assert b'print low resolution: not allowed' in info and b'extract for any purpose: not allowed' in info
    job({'inputFile':str(encrypted),'password':owner,'check':''},label='owner check')
    job({'inputFile':str(encrypted),'password':wrong,'check':''},success=False,label='wrong check')
    job({'inputFile':str(encrypted),'check':''},success=False,label='absent check')
    with fitz.open(encrypted) as doc:
        assert doc.needs_pass and doc.authenticate(wrong)==0
    assert page_evidence(encrypted,user)==expected
    assert page_evidence(encrypted,owner)==expected
    # Authorization and exact own output identity are fixed here, not a
    # general-purpose input path or access method.
    authorized=True
    assert authorized and sha(encrypted.read_bytes())==protected_digest
    job({'inputFile':str(encrypted),'password':user,'decrypt':'','outputFile':str(unlocked)})
    plain=unlocked.read_bytes()
    assert 0<len(plain)<=MAX_BYTES
    job({'inputFile':str(unlocked),'check':''})
    with fitz.open(unlocked) as doc:
        assert not doc.needs_pass and not doc.is_encrypted
    assert page_evidence(unlocked)==expected
    assert sha(source.read_bytes())==source_digest and sha(encrypted.read_bytes())==protected_digest
    assert all(value.encode() not in data for data in (original,protected,plain) for value in credentials)
    receipt={
        'engine':'official native qpdf 12.4.4',
        'reader':'PyMuPDF '+fitz.VersionBind,
        'scope':'self-authored synthetic reference only',
        'pages':MAX_PAGES,
        'source_sha256':source_digest,
        'protected_sha256':protected_digest,
        'authorized_copy_sha256':sha(plain),
        'checks':{'aes256_revision6':True,'user_readback':True,'owner_readback':True,'wrong_refused':True,'absent_refused':True,'selected_permissions_reported':True,'authorized_copy_unencrypted':True,'independent_page_geometry_text_raster_equal':True,'source_unchanged':True,'password_not_in_pdf_literal_bytes':True,'diagnostics_containing_runtime_credential':diagnostic_matches,'raw_diagnostics_not_printed_or_persisted':True},
        'limits':{'source_output_bytes':MAX_BYTES,'pages':MAX_PAGES},
        'not_verified':['browser/WASM engine','browser password controls or storage/network lifecycle','process memory or OS-level credential isolation','physical devices','arbitrary input or signature handling'],
    }
print(json.dumps(receipt,indent=2))
