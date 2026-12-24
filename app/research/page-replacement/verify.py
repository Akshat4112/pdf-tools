"""Independent fixed synthetic page replacement readback, in-memory buffers only."""
import base64
import json
import re
import sys
import pymupdf as pdf

payload = json.load(sys.stdin)
assert set(payload) == {'target', 'donor', 'result'}
assert all(len(value) < 200_000 for value in payload.values())

def read(key):
    return pdf.open(stream=base64.b64decode(payload[key]), filetype='pdf')

def verify_links(doc):
    facts = []
    for i, page in enumerate(doc):
        for link in page.get_links():
            kind, dest = doc.xref_get_key(link['xref'], 'Dest')
            assert kind == 'array'
            direct = re.fullmatch(r'\[\s*(\d+)\s+0\s+R\s*/Fit\s*\]', dest)
            assert direct, dest
            xref = int(direct.group(1))
            targets = [i for i, p in enumerate(doc) if p.xref == xref]
            assert len(targets) == 1
            # MuPDF 1.26 reports a direct /Fit as LINK_NAMED with a 1-based
            # page string and view=Fit; accept only the matching explicit ref.
            if link['kind'] == pdf.LINK_NAMED:
                assert link['view'] == 'Fit' and int(link['page']) == targets[0] + 1
            else:
                assert link['kind'] == pdf.LINK_GOTO and link['page'] == targets[0]
            facts.append((i, targets[0], tuple(link['from']), xref))
    return facts

with read('target') as target, read('donor') as donor, read('result') as result:
    assert len(target) == len(result) == 4 and len(donor) == 2
    labels = ['i', 'ii', 'Appendix-7', 'Appendix-8']
    assert [p.get_label() for p in target] == [p.get_label() for p in result] == labels
    assert target.get_page_labels() == result.get_page_labels()
    assert target.xref_get_key(target.pdf_catalog(), 'PageLabels') == result.xref_get_key(result.pdf_catalog(), 'PageLabels')
    outline = [[1,'Section one',2],[2,'Nested destination',4],[1,'Unchanged destination',3]]
    assert target.get_toc() == result.get_toc() == outline
    for doc in (target,result):
        for entry in doc.get_toc(simple=False):
            target_ref = doc[entry[2]-1].xref
            typ, dest = doc.xref_get_key(entry[3]['xref'], 'Dest')
            assert typ == 'array' and re.fullmatch(r'\[\s*'+str(target_ref)+r'\s+0\s+R\s*/Fit\s*\]',dest), dest
    assert verify_links(target) == verify_links(result)
    assert [(x[0],x[1]) for x in verify_links(result)] == [(0,3),(2,1)]
    assert [p.xref for p in target] == [p.xref for p in result]
    expected = [target[0],donor[1],target[2],donor[0]]
    assert [p.rotation for p in result] == [0,270,0,90]
    for i, (src, out) in enumerate(zip(expected,result)):
        assert src.rect == out.rect and src.mediabox == out.mediabox and src.cropbox == out.cropbox and src.rotation == out.rotation
        assert src.get_text() == out.get_text()
        assert out.get_text().strip() == ['Target original 1','Donor beta','Target original 3','Donor alpha'][i]
        assert src.read_contents() == out.read_contents()
        a, b = src.get_pixmap(annots=False), out.get_pixmap(annots=False)
        assert (a.width,a.height,a.n)==(b.width,b.height,b.n) and a.samples == b.samples, i

print(json.dumps(dict(reader='PyMuPDF',pages=4,replacements=2,unchangedSlots=2,outlineEntries=3,internalLinks=2,labels=labels,exactPixels=4,rotation=[0,270,0,90])))
