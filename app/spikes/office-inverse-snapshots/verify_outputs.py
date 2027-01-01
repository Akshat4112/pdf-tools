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
mixed_pixels = []
repeat_differences = []
for name, file_name, dimensions in [('mixed', 'mixed', [(720,405), (612,792)]), ('scan', 'scan', [(595,842)]), ('repeat', 'mixed-repeat', [(720,405), (612,792)])]:
    deck = Presentation(out / (file_name + '.pptx'))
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
            if name in ('mixed', 'repeat'):
                # Solid painted rectangle and white margins check known source
                # content, in addition to independent structure checks.
                assert rgb.getpixel((40, 100))[2] > rgb.getpixel((40, 100))[0] + 50
                assert all(channel >= 245 for channel in rgb.getpixel((5, 5)))
            if name == 'mixed':
                mixed_pixels.append(rgb.copy())
            elif name == 'repeat':
                original = mixed_pixels[rec['page']-1]
                changed = sum(a != b for a,b in zip(original.get_flattened_data(), rgb.get_flattened_data()))
                repeat_differences.append({'page': rec['page'], 'changed_decoded_pixels': changed, 'total_pixels': rgb.width*rgb.height, 'png_bytes_equal': rec['pngSha256'] == report['mixed'][rec['page']-1]['pngSha256']})
    result['decks'][name] = {'slides': len(dimensions), 'one_picture_each': True, 'centred_aspect_fit': True}
result['repeat_comparison'] = repeat_differences
(out / 'independent-repeat-comparison.json').write_text(json.dumps(result, indent=2))
# Same-engine repeat of the exact source has no justified raster tolerance.
# If decoded pixels differ, retain evidence and require engineering review.
assert all(item['changed_decoded_pixels'] == 0 for item in repeat_differences), repeat_differences
print(json.dumps(result))
