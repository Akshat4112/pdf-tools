"""Owned, deterministic synthetic slides for isolated PPTX rendering research."""
from datetime import datetime
from io import BytesIO
from pathlib import Path
import hashlib
import json
import sys
import zipfile

from PIL import Image
from pptx import Presentation
from pptx.dml.color import RGBColor
from pptx.enum.shapes import MSO_SHAPE, MSO_SHAPE_TYPE
from pptx.enum.text import MSO_ANCHOR, MSO_AUTO_SIZE, PP_ALIGN
from pptx.util import Pt

FIXED = datetime(2026, 1, 1)


def png_bytes():
    image = Image.new("RGB", (32, 16), (240, 190, 30))
    image.paste((20, 190, 210), (16, 0, 32, 16))
    buf = BytesIO()
    image.save(buf, format="PNG", compress_level=0)
    return buf.getvalue()


def rectangle(slide, box, color):
    shape = slide.shapes.add_shape(MSO_SHAPE.RECTANGLE, *map(Pt, box))
    shape.fill.solid()
    shape.fill.fore_color.rgb = RGBColor(*color)
    shape.line.fill.background()
    # Do not rely on theme style inheritance for this fixture.
    style = shape._element.find("{http://schemas.openxmlformats.org/presentationml/2006/main}style")
    if style is not None:
        shape._element.remove(style)
    return shape


def text_box(slide, text, font_name):
    shape = slide.shapes.add_textbox(Pt(32), Pt(20), Pt(640), Pt(45))
    shape.fill.background()
    shape.line.fill.background()
    frame = shape.text_frame
    frame.margin_left = frame.margin_right = frame.margin_top = frame.margin_bottom = Pt(0)
    frame.vertical_anchor = MSO_ANCHOR.TOP
    frame.auto_size = MSO_AUTO_SIZE.NONE
    frame.word_wrap = False
    paragraph = frame.paragraphs[0]
    paragraph.alignment = PP_ALIGN.LEFT
    run = paragraph.add_run()
    run.text = text
    run.font.name = font_name
    run.font.size = Pt(24)
    run.font.bold = False
    run.font.italic = False
    run.font.color.rgb = RGBColor(0, 0, 0)
    return shape


def fixture(kind):
    if kind not in ("supported", "rotated", "font"):
        raise ValueError("unknown synthetic fixture")
    deck = Presentation()
    deck.slide_width, deck.slide_height = Pt(720), Pt(405)
    deck.core_properties.created = deck.core_properties.modified = FIXED
    deck.core_properties.author = "Synthetic PPTX fixture"
    deck.core_properties.title = "Local visual subset"
    deck.core_properties.last_modified_by = "Synthetic PPTX fixture"
    first, second = [deck.slides.add_slide(deck.slide_layouts[6]) for _ in range(2)]
    for slide in (first, second):
        slide.background.fill.solid()
        slide.background.fill.fore_color.rgb = RGBColor(255, 255, 255)
    left = rectangle(first, (72, 80, 200, 130), (30, 90, 160))
    first.shapes.add_picture(BytesIO(png_bytes()), *map(Pt, (100, 110, 120, 60)))
    rectangle(first, (180, 145, 120, 60), (200, 40, 50))
    text_box(first, "North layer", "Courier New" if kind == "font" else "Arial")
    rectangle(second, (50, 100, 120, 100), (30, 140, 80))
    second.shapes.add_picture(BytesIO(png_bytes()), *map(Pt, (250, 115, 128, 64)))
    text_box(second, "South layer", "Arial")
    if kind == "rotated":
        left.rotation = 15
    raw = BytesIO()
    deck.save(raw)
    normalized = BytesIO()
    with zipfile.ZipFile(raw) as old, zipfile.ZipFile(normalized, "w") as new:
        for name in sorted(old.namelist()):
            info = zipfile.ZipInfo(name, (1980, 1, 1, 0, 0, 0))
            info.create_system = 3
            info.external_attr = 0o644 << 16
            new.writestr(info, old.read(name), compress_type=zipfile.ZIP_STORED)
    data = normalized.getvalue()
    # Independently reopen the authored source and pin the structural profile.
    reopened = Presentation(BytesIO(data))
    assert len(reopened.slides) == 2
    assert (reopened.slide_width, reopened.slide_height) == (Pt(720), Pt(405))
    assert [len(s.shapes) for s in reopened.slides] == [4, 3]
    assert reopened.slides[0].shapes[1].shape_type == MSO_SHAPE_TYPE.PICTURE
    assert reopened.slides[1].shapes[1].shape_type == MSO_SHAPE_TYPE.PICTURE
    assert reopened.slides[0].shapes[3].text == "North layer"
    assert reopened.slides[1].shapes[2].text == "South layer"
    assert reopened.slides[0].shapes[0].rotation == (15 if kind == "rotated" else 0)
    assert reopened.slides[0].shapes[3].text_frame.paragraphs[0].runs[0].font.name == ("Courier New" if kind == "font" else "Arial")
    return data


def write_fixtures(out):
    out.mkdir(parents=True, exist_ok=True)
    records = {}
    for kind in ("supported", "rotated", "font"):
        data = fixture(kind)
        assert data == fixture(kind), "fixture generation is not deterministic"
        (out / (kind + ".pptx")).write_bytes(data)
        records[kind] = {"sha256": hashlib.sha256(data).hexdigest(), "bytes": len(data)}
    print(json.dumps(records, sort_keys=True))


if __name__ == "__main__":
    if len(sys.argv) != 2:
        raise SystemExit("usage: fixtures.py <synthetic-output-directory>")
    write_fixtures(Path(sys.argv[1]))
