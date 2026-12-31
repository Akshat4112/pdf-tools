"""Independent PyMuPDF structural readback, not a hidden-content sweep."""
import hashlib
import json
from pathlib import Path
import re
import sys
import fitz

root=Path(sys.argv[1])
reports=json.loads((root/'browser-compatible-reports.json').read_text())
result={}
for role in ('ordinary','declarations','revised'):
    source=(root/(role+'.pdf')).read_bytes()
    with fitz.open(stream=source,filetype='pdf') as doc:
        report=reports[role]
        assert len(doc)==report['pageCount']==1
        catalog=doc.pdf_catalog()
        page=doc[0]
        d=report['declarations']
        assert bool(doc.metadata['title']) == bool(d['infoTitle'])
        assert (doc.xref_get_key(catalog,'Metadata')[0]=='xref') == bool(d['catalogMetadata'])
        assert (doc.xref_get_key(page.xref,'Metadata')[0]=='xref') == bool(d['pageMetadata'])
        annotations=list(page.annots() or [])
        assert sum(a.type[1]=='Text' for a in annotations)==d['comments']
        assert len(doc.get_ocgs())==d['registeredLayers']
        assert len(doc.embfile_names())==d['embeddedNames']
        af_type, af=doc.xref_get_key(catalog,'AF')
        assert len(re.findall(r'\b\d+\s+0\s+R\b',af))==d['associatedFiles'] if af_type=='array' else d['associatedFiles']==0
        # The synthetic fixture deliberately has only the empty tree,
        # no executable script action. Inspect declarations, not payloads.
        names_type,names_value=doc.xref_get_key(catalog,'Names')
        if names_type=='xref':
            names_value=doc.xref_object(int(names_value.split()[0]))
        if role=='ordinary':
            assert '/JavaScript' not in names_value
        else:
            assert re.search(r'/JavaScript\s*<<\s*/Names\s*\[\s*\]\s*>>',names_value)
        assert doc.xref_get_key(catalog,'OpenAction')[0]=='null'
        assert d['scriptEntries']==0
        prior_confirmed=False
        if role=='revised':
            prior=(root/'prior.pdf').read_bytes()
            assert source.startswith(prior)
            with fitz.open(stream=prior,filetype='pdf') as older:
                assert older.metadata['title']!=doc.metadata['title']
                prior_confirmed=True
        assert prior_confirmed==(d['earlierRevision']=='declared-in-fixture')
        result[role]={'sha256':hashlib.sha256(source).hexdigest(),'declarations':d,'prior_prefix_independent_reopen':prior_confirmed}
assert 'SYNTHETIC_' not in json.dumps(reports)
print(json.dumps({'reader_version':fitz.VersionBind,'verified':result},indent=2))
