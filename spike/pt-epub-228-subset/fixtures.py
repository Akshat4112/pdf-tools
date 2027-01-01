"""Generate entirely original, inert synthetic EPUB3 packages, with fixed hashes."""
import hashlib
import io
import json
import sys
import zipfile
from pathlib import Path
from PIL import Image, ImageDraw

out=Path(sys.argv[1])
out.mkdir(parents=True,exist_ok=False)
image=Image.new("RGB",(64,32),(20,150,80))
ImageDraw.Draw(image).rectangle((32,0,63,31),fill=(240,130,20))
buffer=io.BytesIO()
image.save(buffer,format="PNG")
PNG=buffer.getvalue()
container='''<?xml version="1.0" encoding="UTF-8"?>
<container version="1.0" xmlns="urn:oasis:names:tc:opendocument:xmlns:container"><rootfiles><rootfile full-path="EPUB/package.opf" media-type="application/oebps-package+xml"/></rootfiles></container>'''
def chapter(title,body):
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xml:lang="en"><head><title>{title}</title></head><body><h1>{title}</h1>{body}</body></html>'''
a=chapter("Garden Notes","<p>Garden entry follows the harbor chapter.</p><p><strong>Fictional closing observation</strong></p><p>End of the authored sample.</p>")
long_line="This original fictional harbor has a quiet dock, a small bench, a bright painted railing, and a long path that leads away from the water."
b_parts=[f"<p>{long_line}</p>"]
for n in range(1,34):
    b_parts.append(f"<p>Harbor entry {n:02d}: a fictional marker.</p>")
    if n==12:
        b_parts.append('<p><img src="diagram.png" alt="Original green and orange rectangles"/></p>')
b=chapter("Harbor Notes","".join(b_parts))
nav='''<?xml version="1.0" encoding="UTF-8"?>
<html xmlns="http://www.w3.org/1999/xhtml" xmlns:epub="http://www.idpf.org/2007/ops" xml:lang="en"><head><title>Contents</title></head><body><nav epub:type="toc" id="toc"><h1>Contents</h1><ol><li><a href="chapter-b.xhtml">Harbor Notes</a></li><li><a href="chapter-a.xhtml">Garden Notes</a></li></ol></nav></body></html>'''
def opf(properties="",layout=""):
    extra=f' properties="{properties}"' if properties else ""
    meta='<meta property="rendition:layout">pre-paginated</meta>' if layout else ""
    prefix=' prefix="rendition: http://www.idpf.org/vocab/rendition/#"' if layout else ""
    return f'''<?xml version="1.0" encoding="UTF-8"?>
<package xmlns="http://www.idpf.org/2007/opf" version="3.0" unique-identifier="bookid"{prefix}><metadata xmlns:dc="http://purl.org/dc/elements/1.1/"><dc:identifier id="bookid">urn:uuid:ad9796f1-614d-49d4-a874-06bd57a749cf</dc:identifier><dc:title>Original fictional notes</dc:title><dc:language>en</dc:language><meta property="dcterms:modified">2026-01-01T00:00:00Z</meta>{meta}</metadata><manifest><item id="a" href="chapter-a.xhtml" media-type="application/xhtml+xml"/><item id="b" href="chapter-b.xhtml" media-type="application/xhtml+xml"{extra}/><item id="nav" href="nav.xhtml" media-type="application/xhtml+xml" properties="nav"/><item id="diagram" href="diagram.png" media-type="image/png"/></manifest><spine><itemref idref="b"/><itemref idref="a"/></spine></package>'''
def make(name,properties="",layout="",marker=False):
    # mimetype must be first and stored; all entries are stored to avoid conflating
    # fixture parsing with approval of arbitrary compressed archives.
    entries=[("mimetype",b"application/epub+zip"),("META-INF/container.xml",container),
             ("EPUB/package.opf",opf(properties,layout)),
             ("EPUB/chapter-a.xhtml",a),("EPUB/chapter-b.xhtml",b),
             ("EPUB/nav.xhtml",nav),("EPUB/diagram.png",PNG)]
    if marker:
        # Metadata-only synthetic marker, not actual encryption or DRM.
        entries.append(("META-INF/encryption.xml",'<encryption xmlns="urn:oasis:names:tc:opendocument:xmlns:container"/>'))
    with zipfile.ZipFile(out/name,"w",compression=zipfile.ZIP_STORED) as z:
        for path, data in entries:
            entry=zipfile.ZipInfo(path,(2026,1,1,0,0,0))
            entry.compress_type=zipfile.ZIP_STORED
            entry.create_system=0
            z.writestr(entry,data)
make("original.epub")
make("scripted-marker.epub",properties="scripted")
make("remote-marker.epub",properties="remote-resources")
make("fixed-layout-marker.epub",layout="fixed")
make("encryption-marker.epub",marker=True)
print(json.dumps({f.name:hashlib.sha256(f.read_bytes()).hexdigest() for f in sorted(out.iterdir())},indent=2))
