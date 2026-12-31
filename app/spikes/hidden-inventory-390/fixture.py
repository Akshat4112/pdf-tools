"""Authored inert declaration fixtures. No script action or script body."""
import hashlib
from io import BytesIO
from pathlib import Path
import sys
from pypdf import PdfWriter
from pypdf.generic import ArrayObject, DecodedStreamObject, DictionaryObject, NameObject, NumberObject, TextStringObject

N=NameObject
def dictionary(**keys):
    return DictionaryObject({N('/'+k):v for k,v in keys.items()})

def source(complexity=False, older=False):
    writer=PdfWriter()
    page=writer.add_blank_page(350,240)
    writer.add_metadata({'/Title':'SYNTHETIC_OLD_TITLE' if older else 'SYNTHETIC_CURRENT_TITLE'})
    if complexity:
        catalog=writer._root_object
        for parent, sentinel in [(catalog,'SYNTHETIC_DOCUMENT_XMP'),(page,'SYNTHETIC_PAGE_XMP')]:
            stream=DecodedStreamObject()
            stream.set_data(("<x:xmpmeta xmlns:x='adobe:ns:meta/'><rdf:RDF xmlns:rdf='http://www.w3.org/1999/02/22-rdf-syntax-ns#'><rdf:Description xmlns:test='urn:synthetic:test' test:value='"+sentinel+"'/></rdf:RDF></x:xmpmeta>").encode())
            stream.update(dictionary(Type=N('/Metadata'),Subtype=N('/XML')))
            parent[N('/Metadata')]=writer._add_object(stream)
        comment=dictionary(Type=N('/Annot'),Subtype=N('/Text'),Rect=ArrayObject([NumberObject(x) for x in [5,5,20,20]]),Contents=TextStringObject('SYNTHETIC_COMMENT_BODY'))
        page[N('/Annots')]=ArrayObject([writer._add_object(comment)])
        layer=writer._add_object(dictionary(Type=N('/OCG'),Name=TextStringObject('SYNTHETIC_LAYER_LABEL')))
        catalog[N('/OCProperties')]=dictionary(OCGs=ArrayObject([layer]),D=dictionary(BaseState=N('/OFF'),Order=ArrayObject([layer])))
        page[N('/Resources')]=dictionary(Properties=dictionary(Research=layer))
        attachment=writer.add_attachment('synthetic-hidden-note.txt',b'SYNTHETIC_ATTACHMENT_BODY')
        catalog[N('/AF')]=ArrayObject([attachment.pdf_object.indirect_reference])
        # Declaration only, empty names array; no JavaScript action/payload.
        catalog[N('/Names')][N('/JavaScript')]=dictionary(Names=ArrayObject([]))
    output=BytesIO();writer.write(output)
    return output.getvalue()

def fixtures():
    baseline=source(True,True)
    updater=PdfWriter(BytesIO(baseline),incremental=True)
    updater.add_metadata({'/Title':'SYNTHETIC_CURRENT_TITLE'})
    out=BytesIO();updater.write(out)
    assert out.getvalue().startswith(baseline)
    return {'ordinary':source(),'declarations':source(True),'revised':out.getvalue(),'prior':baseline}

if __name__=='__main__':
    dest=Path(sys.argv[1]);dest.mkdir(parents=True,exist_ok=True)
    for role,bytes_ in fixtures().items():
        (dest/(role+'.pdf')).write_bytes(bytes_)
        print(role,len(bytes_),hashlib.sha256(bytes_).hexdigest())
