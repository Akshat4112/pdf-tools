"""Independent PyMuPDF raster / extraction checks for synthetic CSV-to-PDF outputs."""
import argparse
import re
from pathlib import Path

import fitz
from PIL import Image, ImageChops


def verify(path, orientation):
    width, height = (595.28, 841.89) if orientation == "portrait" else (841.89, 595.28)
    with fitz.open(path) as doc:
        assert len(doc) > 2 and not doc.is_repaired
        assert doc.xref_get_key(doc.pdf_catalog(), "OpenAction")[0] == "null"
        assert doc.embfile_count() == 0
        all_lines = []
        long_on = 0
        for page in doc:
            assert abs(page.rect.width - width) < 0.02 and abs(page.rect.height - height) < 0.02
            assert not page.get_links() and not list(page.widgets() or ())
            assert any(doc.extract_font(font[0])[3] for font in page.get_fonts(full=True))
            spans = [s for block in page.get_text("dict")["blocks"] if "lines" in block
                     for line in block["lines"] for s in line["spans"]]
            words = [span["text"].strip() for span in spans]
            assert words[:3] == ["Label", "Notes", "Value"], (path, page.number, words[:3])
            edges = [s["bbox"][0] for s in spans[:3]] + [width - 36]
            assert edges == sorted(set(edges))
            for span in spans:
                x0, y0, x1, y1 = span["bbox"]
                col = max(i for i, edge in enumerate(edges[:-1]) if edge <= x0 + 0.02)
                assert x1 <= edges[col + 1] + 0.02 and y0 >= 35 and y1 <= height - 33, (path, page.number, span["bbox"])
            if any(re.fullmatch("W+", line) for line in words):
                long_on += 1
            all_lines.extend(words)
            pix = page.get_pixmap(colorspace=fitz.csGRAY)
            img = Image.frombytes("L", (pix.width, pix.height), pix.samples)
            ink = ImageChops.invert(img).getbbox()
            assert ink and min(ink[:2]) >= 34 and ink[2] <= pix.width - 34 and ink[3] <= pix.height - 34
        for cell in ("=SUM(1,2)", "-40", "@SUM(7)", "first line", "second line", "999"):
            assert all_lines.count(cell) == 1, (path, cell)
        assert all_lines.count("Café fixture") == 76
        assert [x for x in all_lines if x.startswith("Row ")] == [f"Row {i:03d}" for i in range(1, 77)]
        assert "".join(w for w in all_lines if re.fullmatch("W+", w)) == "W" * 3000
        assert long_on > 1, path
        print(f"{orientation}: {len(doc)} pages, header on each, literal formula text, full long cell and raster bounds verified.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    for orientation in ("portrait", "landscape"):
        verify(args.output_directory / f"{orientation}.pdf", orientation)
