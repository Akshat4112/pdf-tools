"""Generate and independently inspect a complex synthetic PPTX fixture (test only)."""
from datetime import datetime
from io import BytesIO
from pathlib import Path
import zipfile
from pptx import Presentation
from pptx.chart.data import CategoryChartData
from pptx.enum.chart import XL_CHART_TYPE
from pptx.util import Inches

OUT = Path(__file__).resolve().parents[3] / "fixtures" / "office" / "O-07-chart-group-notes.pptx"


def generate():
    deck = Presentation()
    deck.slide_width = Inches(10)
    deck.slide_height = Inches(5.625)
    fixed_time = datetime(2026, 1, 1)
    deck.core_properties.created = fixed_time
    deck.core_properties.modified = fixed_time
    slide = deck.slides.add_slide(deck.slide_layouts[6])
    group = slide.shapes.add_group_shape()
    group.shapes.add_textbox(Inches(1), Inches(1), Inches(2), Inches(1)).text = 'Grouped text fixture'
    data = CategoryChartData()
    data.categories = ['Quartz','Mica','Slate']
    data.add_series('Probe', (2,5,8))
    slide.shapes.add_chart(XL_CHART_TYPE.COLUMN_CLUSTERED, Inches(4), Inches(1), Inches(4), Inches(3), data)
    slide.notes_slide.notes_text_frame.text = 'Synthetic note not visible on the slide'
    stream = BytesIO()
    deck.save(stream)
    stream.seek(0)
    # Normalize nested worksheet ZIP and root ZIP metadata; ZIP_STORED is
    # deterministic across zlib versions. No timestamps enter fixture identity.
    def repack_nested(data):
        src = BytesIO(data)
        dst = BytesIO()
        with zipfile.ZipFile(src) as old, zipfile.ZipFile(dst,'w') as new:
            for name in sorted(old.namelist()):
                content = old.read(name)
                if name == 'docProps/core.xml':
                    # XlsxWriter creates current-time UTC core properties. These
                    # fields are fixture metadata, not content.
                    import re
                    content, count = re.subn(rb'(<dcterms:(?:created|modified)\b[^>]*>)[^<]*(</dcterms:(?:created|modified)>)',
                                              rb'\g<1>2026-01-01T00:00:00Z\g<2>', content)
                    assert count == 2
                info = zipfile.ZipInfo(name,(1980,1,1,0,0,0)); info.create_system=3; info.external_attr=0o644<<16
                new.writestr(info,content,compress_type=zipfile.ZIP_STORED)
        return dst.getvalue()
    OUT.parent.mkdir(parents=True, exist_ok=True)
    with zipfile.ZipFile(stream) as old, zipfile.ZipFile(OUT,'w') as new:
        for name in sorted(old.namelist()):
            info=zipfile.ZipInfo(name,(1980,1,1,0,0,0)); info.create_system=3; info.external_attr=0o644<<16
            content=old.read(name)
            if name.endswith('.xlsx'):
                content=repack_nested(content)
            new.writestr(info,content,compress_type=zipfile.ZIP_STORED)
    # Independent package-level/source assertions via python-pptx API.
    reopened = Presentation(OUT)
    assert len(reopened.slides)==1
    shapes=reopened.slides[0].shapes
    assert shapes[0].shapes[0].text=='Grouped text fixture'
    assert tuple(shapes[1].chart.series[0].values)==(2.0,5.0,8.0)
    assert reopened.slides[0].notes_slide.notes_text_frame.text=='Synthetic note not visible on the slide'

if __name__=='__main__':
    generate()
