"""Independent DOCX readback against Poppler, including source page boundaries."""
import argparse
import json
from pathlib import Path
import subprocess
import zipfile
from docx import Document


def verify(source, output):
    raw=subprocess.check_output(['pdftotext','-layout','-enc','UTF-8',str(source),'-'],text=True,timeout=15)
    pages=[[line.strip() for line in page.splitlines() if line.strip()] for page in raw.split('\f') if page.strip()]
    expected=[line for page in pages for line in page]
    with zipfile.ZipFile(output) as package:
        assert package.testzip() is None
        assert sorted(package.namelist())==['[Content_Types].xml','_rels/.rels','word/document.xml']
    target=Document(output)
    actual=[p.text for p in target.paragraphs]
    assert actual==expected,(expected,actual)
    starts=[]
    offset=0
    for page in pages[:-1]:
        offset+=len(page)
        starts.append(offset)
    assert [i for i,p in enumerate(target.paragraphs) if p.paragraph_format.page_break_before]==starts
    assert len(target.tables)==0
    assert len(target.inline_shapes)==0
    assert len(target.sections)==1
    assert int(target.sections[0].page_width)==7772400 # US Letter width, not source fidelity
    print(json.dumps({'source_pages':len(pages),'paragraphs':len(expected),'source_lines_match':True,'explicit_page_breaks':len(starts)}))

if __name__=='__main__':
    parser=argparse.ArgumentParser(); parser.add_argument('source',type=Path); parser.add_argument('output',type=Path)
    args=parser.parse_args(); verify(args.source,args.output)
