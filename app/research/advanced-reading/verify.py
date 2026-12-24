"""Independent readback for five fixed synthetic source receipts only."""
import hashlib
import json
from pathlib import Path
import sys
import pymupdf as fitz

def verify(folder):
    expected = {
        'reader': ['First page', '', 'Second text'],
        'a': ['INVOICE one needle xx needle', ''],
        'b': ['Needle only', 'second needle'],
        'many': ['a'*40 + ' needle '*8 + 'z'*40],
        'scan': [''],
    }
    assert {p.name for p in folder.glob('*.pdf')} == {f'synthetic-{key}.pdf' for key in expected}
    for key, texts in expected.items():
        with fitz.open(folder / f'synthetic-{key}.pdf') as d:
            assert len(d) == len(texts)
            assert [p.get_text().strip() for p in d] == texts
            if key == 'scan':
                assert len(d[0].get_images(full=True)) == 1
                assert d[0].get_pixmap().samples != bytes([255]) * len(d[0].get_pixmap().samples)
    return {'syntheticOnly':True,'pdfs':len(expected),'sourcePages':sum(map(len,expected.values())), 'exactIndependentText':True,'scanImageWithoutText':True,'pymupdf':fitz.VersionBind,'receiptSha256':{f'synthetic-{key}.pdf':hashlib.sha256((folder / f'synthetic-{key}.pdf').read_bytes()).hexdigest() for key in expected}}

if __name__ == '__main__':
    print(json.dumps(verify(Path(sys.argv[1])), indent=2))
