"""Independent read-only verification of the exact fixed synthetic declarations and selected/kept plan."""
import sys,json,hashlib
from pathlib import Path
import fitz
root=Path(sys.argv[1])
expected_hashes={
 'metadata':'e3c5e8cb8943c60d09c73ca16a5078dafb21c58c929cdb4a5ddf15350134b088',
 'attachment':'d243888b3ebb395e1ba8f8d52ec4467c48761a090d3ff8ca8d6614342a9c8577',
}
for role,digest in expected_hashes.items():
 source=root/(role+'.pdf')
 assert hashlib.sha256(source.read_bytes()).hexdigest()==digest
 receipt=json.loads((root/(role+'.json')).read_text())
 report,plan=receipt['report'],receipt['plan']
 with fitz.open(source) as doc:
  assert len(doc)==report['pageCount']==1
  assert report['role']==role
  fields={row['id']:row['value'] for row in report['findings']}
  assert fields['info-title']==doc.metadata['title']
  assert fields['info-author']==doc.metadata['author']
  assert fields['info-subject']==doc.metadata['subject']=='Plain link label only; no target or link action'
  assert not doc[0].get_links()
  if role=='attachment':
   assert doc.embfile_names()==['review-note.txt']
   info=doc.embfile_info('review-note.txt')
   assert info['size']==23
   assert fields['attachment-declaration']=='review-note.txt · 23 declared bytes · text/plain'
   assert report['attachmentDeclaration']=='declared'
  else:
   assert not doc.embfile_names()
   assert 'attachment-declaration' not in fields
   assert report['attachmentDeclaration']=='not-declared-in-fixed-catalog'
 # No embfile_get, stream decode, extraction or source write.
 selected=[row['id'] for row in plan['selected']]
 kept=[row['id'] for row in plan['kept']]
 assert selected==(['info-title','attachment-declaration'] if role=='attachment' else ['info-title'])
 assert kept==['info-author','info-subject']
 assert sorted(selected+kept)==sorted(fields)
 assert plan['unassessed']==report['unassessed'] and len(plan['unassessed'])==7
 assert plan['action']=='review-only-no-removal'
 assert hashlib.sha256(source.read_bytes()).hexdigest()==digest
 print(role,'metadata/declaration and in-memory plan independently verified; unchanged source')
