"""Independent readback for the fixed, project-generated review-note scenario only."""
import base64
import json
import sys
import pymupdf as pdf
assert pdf.VersionBind == "1.28.0", "Use the pinned independent reader for this probe"

payload = json.load(sys.stdin)
assert set(payload) == {'original', 'reviewed', 'removed', 'state'}
state = payload.pop('state')
assert state in ('Accepted', 'Rejected')
assert all(len(value) < 100_000 for value in payload.values())

def check_note(doc, a, ident, contents, target, state=None):
    assert a.type[1] == 'Text'
    assert a.info['id'] == ident and a.info['content'] == contents
    assert a.info['title'] == 'Synthetic reviewer'
    assert a.irt_xref == target, (ident, a.irt_xref, target)
    if target:
        assert doc.xref_get_key(a.xref, 'RT') == ('name', '/R')
    if state:
        assert doc.xref_get_key(a.xref, 'StateModel') == ('name', '/Review')
        assert doc.xref_get_key(a.xref, 'State') == ('name', '/' + state)
    assert doc.xref_get_key(a.xref, 'A')[0] == 'null'
    assert doc.xref_get_key(a.xref, 'AA')[0] == 'null'

with pdf.open(stream=base64.b64decode(payload['original']), filetype='pdf') as src, pdf.open(stream=base64.b64decode(payload['reviewed']), filetype='pdf') as reviewed, pdf.open(stream=base64.b64decode(payload['removed']), filetype='pdf') as removed:
    assert len(src) == len(reviewed) == len(removed) == 2
    for i, (p, r, d) in enumerate(zip(src, reviewed, removed)):
        assert p.rect == r.rect == d.rect and p.cropbox == r.cropbox == d.cropbox and p.rotation == r.rotation == d.rotation
        assert p.get_text() == r.get_text() == d.get_text() == f'Synthetic review page {i + 1}\n'
        pixels = p.get_pixmap(annots=False).samples
        assert pixels == r.get_pixmap(annots=False).samples == d.get_pixmap(annots=False).samples
        assert not list(p.annots())
    first, second = reviewed[0], reviewed[1]
    notes, others = list(first.annots()), list(second.annots())
    assert len(notes) == 3 and len(others) == 1
    check_note(reviewed, notes[0], 'review-root', 'Please review – Grüße', 0)
    check_note(reviewed, notes[1], 'review-reply', 'Reviewed the synthetic fixture', notes[0].xref)
    check_note(reviewed, notes[2], 'review-state', state + ' in this probe', notes[0].xref, state)
    check_note(reviewed, others[0], 'review-other', 'Separate note stays', 0)
    assert first.get_pixmap().samples != src[0].get_pixmap().samples
    assert not list(removed[0].annots()) and removed[0].get_pixmap().samples == src[0].get_pixmap().samples
    retained_page = removed[1]
    retained = list(retained_page.annots())
    assert len(retained) == 1
    check_note(removed, retained[0], 'review-other', 'Separate note stays', 0)
    assert retained_page.get_pixmap().samples == second.get_pixmap().samples

print(json.dumps(dict(independentReader='PyMuPDF', stages=3, pages=2, nativeAnnotations=4, threadDeleted=3, unrelatedRetained=1, unchangedPageContentPixels=True, noFlattenedMarks=True)))
