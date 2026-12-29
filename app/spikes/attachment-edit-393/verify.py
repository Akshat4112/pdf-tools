"""Independent PyMuPDF readback of synthetic attachment and page evidence."""
import hashlib
import json
import re
from pathlib import Path
import sys
import fitz

root = Path(sys.argv[1])
expected = {
    'original.txt': b'Synthetic original evidence: line one.\n',
    'retained.txt': 'Synthetic retained evidence: Grüße.\n'.encode(),
    'added.txt': b'Synthetic newly attached text.\n',
}
def sha(data):
    return hashlib.sha256(data).hexdigest()

def inspect(name, names, portfolio=False):
    p = root / name
    with fitz.open(p) as doc:
        assert len(doc) == 2
        assert set(doc.embfile_names()) == set(names)
        cat = doc.pdf_catalog()
        assert (doc.xref_get_key(cat, 'Collection')[0] != 'null') == portfolio
        assert doc.xref_get_key(cat, 'OpenAction')[0] == 'null'
        attachments = {}
        for n in names:
            content = doc.embfile_get(n)
            assert content == expected[n]
            assert doc.embfile_info(n)['size'] == len(content)
            attachments[n] = {'bytes': len(content), 'sha256': sha(content)}
        # Inspect raw embedded streams without opening attached files: exact
        # fixture has one stream per named entry and no orphan embedded files.
        streams = []
        # Exact ASCII object headers in our authored, classic-xref fixtures
        # avoid calling the reader on deleted/free slots. Not a general parser.
        object_ids = [int(n) for n in re.findall(rb'(?m)^(\d+) 0 obj\n', p.read_bytes())]
        assert len(object_ids) == len(set(object_ids))
        for xref in object_ids:
            if doc.xref_is_stream(xref) and doc.xref_get_key(xref, 'Type') == ('name', '/EmbeddedFile'):
                streams.append(sha(doc.xref_stream_raw(xref)))
        assert sorted(streams) == sorted(v['sha256'] for v in attachments.values())
        pages = []
        for page in doc:
            pix = page.get_pixmap(matrix=fitz.Matrix(1,1), alpha=False)
            pages.append({
                'rect': list(page.rect), 'text': page.get_text(),
                'contents': [sha(doc.xref_stream_raw(x)) for x in page.get_contents()],
                'raster': sha(pix.samples),
            })
        return {'sha256': sha(p.read_bytes()), 'attachments': attachments, 'pages': pages, 'portfolio': portfolio}
result = {
    'source': inspect('source.pdf',['original.txt','retained.txt']),
    'added': inspect('synthetic-added.pdf',['added.txt','original.txt','retained.txt']),
    'removed': inspect('synthetic-removed.pdf',['retained.txt']),
    'portfolio': inspect('portfolio.pdf',['original.txt','retained.txt'],True),
    'pages': inspect('pages.pdf',[]),
}
assert result['source']['pages'] == result['added']['pages'] == result['removed']['pages'] == result['portfolio']['pages'] == result['pages']['pages']
assert (root/'attachment-1.txt').read_bytes() == expected['original.txt']
assert expected['original.txt'] not in (root/'synthetic-removed.pdf').read_bytes()
result['extracted'] = {'sha256': sha((root/'attachment-1.txt').read_bytes()), 'bytes': len(expected['original.txt'])}
result['reader_version'] = fitz.VersionBind
print(json.dumps(result, indent=2))
