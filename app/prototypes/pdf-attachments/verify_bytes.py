"""Reopen fixed ordinary specimens with an independent reader and verify selected downloaded bytes."""
import sys
import hashlib
from pathlib import Path
import fitz
root=Path(sys.argv[1])
expected={
 'checklist.txt':b'Synthetic checklist: review geometry.\n',
 'notes.txt':'Synthetic notes: Grüße.\n'.encode('utf-8'),
}
with fitz.open(root/'attached.pdf') as doc:
 assert len(doc)==2 and sorted(doc.embfile_names())==sorted(expected)
 for name,value in expected.items():
  info=doc.embfile_info(name)
  assert info['size']==len(value)
  independently_extracted=doc.embfile_get(name)
  assert independently_extracted==value==(root/name).read_bytes()
  print(name,len(value),'bytes',hashlib.sha256(value).hexdigest())
with fitz.open(root/'pages.pdf') as doc:
 assert len(doc)==2 and not doc.embfile_names()
print('Independent reader verified both selected output byte sequences and pages-only specimen.')
