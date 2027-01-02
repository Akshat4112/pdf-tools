"""Synthetic-only follow-up: native qpdf metadata preservation and refusal.

No existing documents or supplied passwords, no arbitrary decrypt interface.
Unlike the earlier reference, do not request showEncryption: the independent
reader inspects the encryption dictionary after known credential admission.
Raw subprocess output is always suppressed and inspected solely for the test
sentinels. This is not a mitigation claim for other native/browser operations.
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

MAX_BYTES = 65536
assert len(sys.argv) == 2, 'Supply only the verified native reference executable'
qpdf = Path(sys.argv[1]).resolve()
assert qpdf.name == 'qpdf'
env = {'PATH': os.defpath, 'LD_LIBRARY_PATH': str(qpdf.parent.parent / 'lib'), 'LC_ALL': 'C'}
assert b'qpdf version 12.4.4' in subprocess.run([str(qpdf), '--version'], env=env, capture_output=True, check=True, timeout=10).stdout
assert fitz.VersionBind == '1.28.0', 'Use the pinned independent reader'
user, owner, wrong = credentials = tuple(secrets.token_urlsafe(24) for _ in range(3))
assert len(set(credentials)) == 3
metadata = {'title':'Synthetic Metadata title','author':'Invented author','subject':'Fictional PDF test','keywords':'local, sample','creator':'Synthetic fixture generator','producer':'Synthetic test','creationDate':'D:20260101000000Z','modDate':'D:20260102000000Z'}
xmp = '''<?xpacket begin="" id="W5M0MpCehiHzreSzNTczkc9d"?><x:xmpmeta xmlns:x="adobe:ns:meta/"><rdf:RDF xmlns:rdf="http://www.w3.org/1999/02/22-rdf-syntax-ns#"><rdf:Description rdf:about="" xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:title><rdf:Alt><rdf:li xml:lang="x-default">Synthetic XMP title</rdf:li></rdf:Alt></dc:title></rdf:Description></rdf:RDF></x:xmpmeta><?xpacket end="w"?>'''

def sha(data):
    return hashlib.sha256(data).hexdigest()

observed = []
def job(config, label, success=True):
    # Synthetic credentials enter through stdin only. No raw diagnostics ever
    # leave this function or are persisted, including on failure.
    result = subprocess.run([str(qpdf), '--job-json-file=/dev/stdin'], input=json.dumps(config).encode(), capture_output=True, env=env, timeout=10)
    observed.append({'operation': label, 'credential_in_raw_diagnostics': any(value.encode() in (result.stdout + result.stderr) for value in credentials)})
    assert (result.returncode == 0) == success, 'Unexpected synthetic job outcome'
    return result.returncode

def evidence(doc):
    return {'pages':[{'rect':list(page.rect),'mediabox':list(page.mediabox),'cropbox':list(page.cropbox),'rotation':page.rotation,'text':page.get_text(),'raster':sha(page.get_pixmap(alpha=False).samples)} for page in doc], 'metadata':{k:doc.metadata[k] for k in metadata},'xmp':doc.get_xml_metadata()}

def encryption_parameters(doc):
    kind, ref = doc.xref_get_key(-1, 'Encrypt')
    assert kind == 'xref'
    enc = int(ref.split()[0])
    # Read only fixed nonsecret scalar fields. Never enumerate or emit the
    # password verifier entries O/U/OE/UE or permission key material.
    fields = {k:doc.xref_get_key(enc,k) for k in ['Filter','V','R','Length','StmF','StrF','EncryptMetadata','P','CF/StdCF/CFM']}
    assert fields['Filter'] == ('name','/Standard') and fields['V'] == ('int','5') and fields['R'] == ('int','6') and fields['Length'] == ('int','256')
    assert fields['StmF'] == fields['StrF'] == ('name','/StdCF') and fields['CF/StdCF/CFM'] == ('name','/AESV3')
    assert fields['EncryptMetadata'] in (('null','null'),('bool','true'))
    # Only informational reader flags, not absolute security enforcement.
    permissions = int(fields['P'][1])
    assert permissions & (fitz.PDF_PERM_PRINT | fitz.PDF_PERM_COPY | fitz.PDF_PERM_MODIFY | fitz.PDF_PERM_PRINT_HQ) == 0

with tempfile.TemporaryDirectory(prefix='synthetic-protect-metadata-') as tmp:
    root = Path(tmp)
    source, protected, unlocked = [root / name for name in ('source.pdf','protected.pdf','authorized-copy.pdf')]
    with fitz.open() as doc:
        for i,(w,h) in enumerate([(180,240),(240,180)]):
            page = doc.new_page(width=w,height=h)
            page.insert_text((20,30),'Synthetic metadata page '+str(i+1))
            page.draw_rect(fitz.Rect(20,50,80,85),color=(0.1,0.3,0.7),fill=(0.1,0.3,0.7))
        doc[1].set_cropbox(fitz.Rect(10,10,220,160));doc[1].set_rotation(90)
        doc.set_metadata(metadata);doc.set_xml_metadata(xmp);doc.save(source)
    original = source.read_bytes()
    assert 0 < len(original) <= MAX_BYTES
    with fitz.open(source) as doc:
        expected = evidence(doc)
        assert expected['metadata'] == metadata and expected['xmp'] == xmp
    job({'inputFile':str(source),'outputFile':str(protected),'encrypt':{'userPassword':user,'ownerPassword':owner,'256bit':{'print':'none','modify':'none','extract':'n'}}}, 'protect')
    encrypted = protected.read_bytes()
    assert 0 < len(encrypted) <= MAX_BYTES
    for supplied in (wrong, ''):
        with fitz.open(protected) as doc:
            assert doc.needs_pass and doc.authenticate(supplied)==0
            assert not doc.metadata
    for supplied in (user,owner):
        with fitz.open(protected) as doc:
            assert doc.needs_pass and doc.authenticate(supplied)>0
            encryption_parameters(doc)
            assert evidence(doc)==expected
    # Wrong/absent known synthetic negative controls attempt only our own just-
    # created encrypted output; no retries, discovery, or arbitrary file input.
    for label,supplied in (('wrong decrypt refused',wrong),('absent decrypt refused',None)):
        rejected = root / 'rejected-copy.pdf'
        cfg={'inputFile':str(protected),'decrypt':'','outputFile':str(rejected)}
        if supplied is not None:cfg['password']=supplied
        job(cfg,label,success=False)
        assert not rejected.exists(), 'Refusal produced an output path'
    authorization = True
    assert authorization and protected.read_bytes()==encrypted
    job({'inputFile':str(protected),'password':owner,'decrypt':'','outputFile':str(unlocked)},'authorized owner copy')
    plain = unlocked.read_bytes()
    assert 0 < len(plain)<=MAX_BYTES
    with fitz.open(unlocked) as doc:
        assert not doc.needs_pass and not doc.is_encrypted and doc.xref_get_key(-1,'Encrypt')==('null','null')
        assert evidence(doc)==expected
    assert source.read_bytes()==original and protected.read_bytes()==encrypted
    assert all(value.encode() not in data for data in (original,encrypted,plain) for value in credentials)
    assert not any(row['credential_in_raw_diagnostics'] for row in observed), 'Credential diagnostic sentinel detected; release gate remains held'
    receipt={'engine':'official native qpdf 12.4.4','reader':'PyMuPDF 1.28.0','scope':'invented two-page native reference only','checks':{'aes256_revision6_independent_dictionary':True,'metadata_encryption_default_or_true':True,'permissions_flags_observed':True,'locked_metadata_inaccessible':True,'both_valid_passwords_reopen':True,'wrong_and_absent_refused_no_output_path':True,'authorized_owner_copy_unencrypted':True,'info_and_xmp_preserved':True,'geometry_text_pixels_preserved':True,'original_and_protected_unchanged':True,'credential_literals_absent_in_pdf_bytes':True,'raw_diagnostics_not_printed_or_persisted':True},'operations':observed,'not_verified':['showEncryption (earlier diagnostic failure remains)','other diagnostic encodings/process memory','browser/WASM engine','browser password controls or storage/network lifecycle','physical devices','arbitrary input or signature handling']}
print(json.dumps(receipt,indent=2))
