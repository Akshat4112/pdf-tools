"""Generate the bounded PDF Tools Sans Bold from approved Noto Sans 5.3.0 source.

Use the unpacked @fontsource/noto-sans@5.3.0 files/noto-sans-latin-700-normal.woff;
the exact source SHA and matching OFL license are required.
"""
import base64
import hashlib
import io
import json
from pathlib import Path
import sys

from fontTools import subset
from fontTools.ttLib import TTFont

root = Path(__file__).resolve().parents[1]
source = Path(sys.argv[1])
if hashlib.sha256(source.read_bytes()).hexdigest() != 'cac2e44ebc446d5c71a9a16fd5592bf80abf6f56dd564a7b90eb01c5f9d29793':
    raise ValueError('Unexpected Noto Sans Bold source')
if (source.parent.parent / 'LICENSE').read_bytes() != (root / 'app/public/licenses/overlay-font.txt').read_bytes():
    raise ValueError('Source license does not match the shipped OFL notice')
points = json.loads((root / 'app/src/assets/overlayCoverage.ts').read_text().split(' = ', 1)[1])
font = TTFont(source, recalcTimestamp=False)
if font['OS/2'].usWeightClass != 700:
    raise ValueError('Expected source weight 700')
options = subset.Options()
options.recalc_timestamp = False
subsetter = subset.Subsetter(options=options)
subsetter.populate(unicodes=points)
subsetter.subset(font)
if sorted(font.getBestCmap()) != points:
    raise ValueError('Bold must cover precisely the existing regular editor repertoire')
names = {1:'PDF Tools Sans', 2:'Bold', 3:'PDFToolsSans-Bold-1', 4:'PDF Tools Sans Bold',
         6:'PDFToolsSans-Bold', 16:'PDF Tools Sans', 17:'Bold'}
for record in font['name'].names:
    if record.nameID in names:
        record.string = names[record.nameID].encode(record.getEncoding())
font.flavor = None
output = io.BytesIO()
font.save(output)
data = output.getvalue()
(root / 'app/src/assets/editorBoldFont.ts').write_text(
    '// OFL-1.1 derivative of Noto Sans Bold; see licenses/overlay-font.txt and build_editor_bold_font.py.\n'
    'export const EDITOR_BOLD_FONT_BASE64 = ' + repr(base64.b64encode(data).decode()) + '\n')
print(f'{len(data)} bytes; SHA256 {hashlib.sha256(data).hexdigest()}')
