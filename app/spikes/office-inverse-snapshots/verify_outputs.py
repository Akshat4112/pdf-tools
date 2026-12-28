"""Independent structure and embedded image readback for synthetic outputs."""
import hashlib
import io
import json
import pathlib
import sys
import zipfile

from openpyxl import load_workbook
from PIL import Image, ImageChops
from pptx import Presentation
from pptx.enum.shapes import MSO_SHAPE_TYPE

out = pathlib.Path(sys.argv[1])
report = json.loads((out / 'browser-report.json').read_text())
xlsx = out / 'reviewed.xlsx'
workbook = load_workbook(xlsx, data_only=False)
assert len(workbook.worksheets) == 1
sheet = workbook.active
expected = [('Item', 'Qty', 'Literal'), ('North\nZone', '00123', '=SUM(1,2)'), ('South', '2026-12-28', '+42')]
assert list(sheet.values) == expected
assert all(cell.data_type == 's' for row in sheet for cell in row)
assert not sheet.merged_cells.ranges
with zipfile.ZipFile(xlsx) as archive:
    assert not any('externalLink' in name for name in archive.namelist())
result = {'workbook': {'rows': len(expected), 'columns': 3, 'all_inline_text': True}, 'decks': {}}
for name, dimensions in [('mixed', [(720,405), (612,792)]), ('scan', [(595,842)])]:
    deck = Presentation(out / (name + '.pptx'))
    assert len(deck.slides) == len(dimensions) == len(report[name])
    assert (deck.slide_width, deck.slide_height) == (12192000,6858000)
    for slide, rec, dim in zip(deck.slides, report[name], dimensions):
        assert len(slide.shapes) == 1
        picture = slide.shapes[0]
        assert picture.shape_type == MSO_SHAPE_TYPE.PICTURE
        assert (picture.left,picture.top,picture.width,picture.height) == tuple(rec['picture'][k] for k in ('x','y','width','height'))
        assert abs(2*picture.left + picture.width - deck.slide_width) <= 1
        assert abs(2*picture.top + picture.height - deck.slide_height) <= 1
        assert abs(picture.width*dim[1] - picture.height*dim[0]) <= max(dim)
        assert hashlib.sha256(picture.image.blob).hexdigest() == rec['pngSha256']
        with Image.open(io.BytesIO(picture.image.blob)) as im:
            assert im.format == 'PNG' and im.size == dim
            rgb = im.convert('RGB')
            assert ImageChops.difference(rgb, Image.new('RGB', rgb.size, 'white')).getbbox()
    result['decks'][name] = {'slides': len(dimensions), 'one_picture_each': True, 'centred_aspect_fit': True}
print(json.dumps(result))
