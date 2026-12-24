"""Independent readback for fixed synthetic tagged-order receipts only.
No content or source-specific identifiers are written to the report output.
"""
import json
from pathlib import Path
import re
import sys
import pymupdf as fitz


def ref(raw):
    match = re.fullmatch(r'\s*(\d+)\s+(\d+)\s+R\s*', raw)
    assert match and int(match.group(2)) == 0
    return int(match.group(1))


def refs(raw):
    return [int(value) for value in re.findall(r'(\d+)\s+0\s+R', raw)]


def verify(folder):
    assert {path.name for path in folder.iterdir()} == {'matching.pdf','matching.json','differing.pdf','differing.json'}
    results = {}
    for name in ('matching','differing'):
        text = (folder / f'{name}.json').read_text(encoding='utf-8')
        report = json.loads(text)
        assert 'PRIVATE_' not in text and 'en-US' not in text and not re.search(r'_mc\d', text)
        with fitz.open(folder / f'{name}.pdf') as doc:
            tagged = 1 if name == 'matching' else 2
            assert len(doc) == tagged + 1 and report['pageCount'] == len(doc)
            typ, raw = doc.xref_get_key(doc.pdf_catalog(), 'StructTreeRoot')
            assert typ == 'xref'
            root = ref(raw)
            typ, raw = doc.xref_get_key(root, 'K')
            assert typ == 'array'
            children = refs(raw)
            assert len(children) == tagged * 2
            typ, raw = doc.xref_get_key(root, 'ParentTree')
            if typ == 'xref':
                typ, raw = doc.xref_get_key(ref(raw), 'Nums')
            else:
                assert typ == 'dict'
                raw = re.search(r'/Nums\s*(\[.*\])', raw).group(1)
                typ = 'array'
            assert typ == 'array'
            parent_values = {int(key): [int(x) if x else None for x in re.findall(r'(?:(\d+)\s+0\s+R|null)', value)] for key,value in re.findall(r'(\d+)\s*\[([^\]]*)\]',raw)}
            assert len(parent_values) == tagged
            declared = {}
            for xref in children:
                typ, parent = doc.xref_get_key(xref, 'P')
                assert typ == 'xref' and ref(parent) == root
                typ, page = doc.xref_get_key(xref, 'Pg')
                assert typ == 'xref'
                typ, mcid = doc.xref_get_key(xref, 'K')
                assert typ == 'int'
                declared.setdefault(ref(page), []).append((int(mcid),xref))
            matches = differences = 0
            for i in range(tagged):
                page = doc[i]
                assert page.get_text().splitlines() == [f'PRIVATE_ORDER_{i}_0',f'PRIVATE_ORDER_{i}_1']
                assert [int(value) for value in re.findall(rb'/MCID\s+(\d+)\s*>>\s*BDC', page.read_contents())] == [0,1]
                assert [mcid for mcid,_ in declared[page.xref]] == [1,0]
                actual = [mcid for mcid,xref in declared[page.xref] if xref in parent_values[i]]
                if actual == [1,0]: matches += 1
                else:
                    assert actual == [0] and name == 'differing' and i == 1
                    differences += 1
            assert doc[-1].get_text().strip() == 'PRIVATE_UNTAGGED_BODY'
            assert doc.xref_get_key(doc[-1].xref,'StructParents')[0] == 'null'
            expected = {'status':'partial' if differences else 'compared','pagesWithDeclaredReferences':tagged,'matchingPages':matches,'differingPages':differences,'unavailablePages':0,'pagesWithoutDeclaredReferences':1}
            assert report['automated']['readingOrder'] == expected
            assert report['manualChecks'] and report['scope']
            results[name] = expected
    return {'syntheticOnly':True,'independentSourceGraphs':2,'actualTaggedPages':3,'orderedDeclarationComparison':results,'reportContainsNoPrivateSentinelsOrIds':True,'notReadingOrderValidation':True,'pymupdf':fitz.VersionBind}


if __name__ == '__main__':
    print(json.dumps(verify(Path(sys.argv[1])),indent=2))
