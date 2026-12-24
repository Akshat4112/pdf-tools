"""Independent target-writer readback and measured layout differences, not fidelity pass scores."""
from __future__ import annotations
import argparse
import json
from pathlib import Path
import os
import shutil
import subprocess
import tempfile
from xml.etree import ElementTree as ET

ROOT=Path(__file__).resolve().parents[3]
FIXTURES=ROOT/'fixtures'


def command(args, env=None):
    return subprocess.run(args,capture_output=True,check=True,text=True,timeout=60,env=env).stdout


def geometry(pdf):
    parsed=ET.fromstring(command(['pdftotext','-bbox','-enc','UTF-8',str(pdf),'-']))
    pages=[]
    for node in parsed.findall('.//{*}page'):
        size=[float(node.attrib[k]) for k in ('width','height')]
        words=[(word.text or '',[float(word.attrib[k]) for k in ('xMin','yMin','xMax','yMax')]) for word in node.findall('.//{*}word')]
        assert words and all(0<=xy[0]<xy[2]<=size[0]+0.1 and 0<=xy[1]<xy[3]<=size[1]+0.1 for _,xy in words),pdf
        pages.append((size,words))
    assert pages,pdf
    return pages


def compare(source, target):
    a,b=geometry(source),geometry(target)
    assert len(a)==len(b),(source,target)
    measures=[]
    for (a_size,a_words),(b_size,b_words) in zip(a,b):
        assert [word for word,_ in a_words]==[word for word,_ in b_words],(source,target)
        avg=sum(abs(v-w) for (_,xy),(_,zy) in zip(a_words,b_words) for v,w in zip(xy,zy))/(4*len(a_words))
        max_diff=max(abs(v-w) for (_,xy),(_,zy) in zip(a_words,b_words) for v,w in zip(xy,zy))
        measures.append({'reference_size_pt':a_size,'comparison_size_pt':b_size,'word_count':len(a_words),
                         'mean_word_edge_displacement_pt':round(avg,2),'max_word_edge_displacement_pt':round(max_diff,2)})
    return {'same_page_count':len(a),'same_words_in_page_order':True,'pages':measures,
            'reference_fonts':command(['pdffonts',str(source)]).splitlines()[2:],
            'comparison_fonts':command(['pdffonts',str(target)]).splitlines()[2:]}


def render(renderer, source, out, env):
    outfile=out/(source.stem+'.pdf')
    assert not outfile.exists()
    command([renderer,'-env:UserInstallation='+(out/'profile').as_uri(),'--headless','--convert-to','pdf','--outdir',str(out),str(source)],env=env)
    assert outfile.is_file() and outfile.stat().st_size>0,source
    return outfile


def evaluate(output_dir):
    renderer=shutil.which('libreoffice') or shutil.which('soffice')
    if not renderer: raise RuntimeError('LibreOffice is required for independent target readback')
    with tempfile.TemporaryDirectory(prefix='office-layout-readback-') as name:
        temp=Path(name); env={**os.environ,'XDG_CACHE_HOME':str(temp/'cache')}
        inputs={
            'word-basic.pdf':'O-01-basic.docx','word-wrapped.pdf':'O-03-wrapped-paragraphs.docx',
            'sheet-basic.pdf':'O-04-basic.xlsx','deck-basic.pdf':'O-06-basic.pptx',
        }
        inverse={'inverse-basic.docx':FIXTURES/'pdf/F-001-plain-text-3p.pdf',
                 'inverse-embedded.docx':FIXTURES/'office/O-08-embedded-font.pdf'}
        results=[]
        for browser_pdf, fixture in inputs.items():
            reference=render(renderer,FIXTURES/'office'/fixture,temp,env)
            results.append({'fixture':fixture,'direction':'Office input → PDF','reference':'LibreOffice export','comparison':'browser reflow',
                            **compare(reference,output_dir/browser_pdf)})
        for browser_docx,source in inverse.items():
            target=render(renderer,output_dir/browser_docx,temp,env)
            results.append({'fixture':source.name,'direction':'PDF → DOCX','reference':'source PDF','comparison':'LibreOffice reopened browser DOCX',
                            **compare(source,target)})
        return {'renderer':command([renderer,'--version']).strip(),'measure':'Poppler word box edge differences, not visual similarity or fidelity threshold','results':results}

if __name__=='__main__':
    cli=argparse.ArgumentParser();cli.add_argument('browser_outputs',type=Path);args=cli.parse_args()
    print(json.dumps(evaluate(args.browser_outputs.resolve()),indent=2,ensure_ascii=False))
