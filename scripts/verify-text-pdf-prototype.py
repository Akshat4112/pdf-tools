"""Independently verify the opt-in synthetic TXT-to-PDF outputs using PyMuPDF."""
import argparse
from pathlib import Path

import fitz
from PIL import Image, ImageChops


def check(path, dimensions):
    with fitz.open(path) as doc:
        assert len(doc) >= 3, path
        full_text = []
        saw_font = False
        for page in doc:
            assert abs(page.rect.width - dimensions[0]) < 0.02
            assert abs(page.rect.height - dimensions[1]) < 0.02
            for font in page.get_fonts(full=True):
                _, _, _, data = doc.extract_font(font[0])
                saw_font = saw_font or bool(data)
            full_text.extend(page.get_text().splitlines())
            pix = page.get_pixmap(colorspace=fitz.csGRAY)
            img = Image.frombytes("L", (pix.width, pix.height), pix.samples)
            ink = ImageChops.invert(img).getbbox()
            assert ink and ink[0] >= 40 and ink[1] >= 40, (path, page.number, ink)
            assert ink[2] <= pix.width - 40 and ink[3] <= pix.height - 40, (path, page.number, ink)
        assert saw_font, f"Expected an embedded font: {path}"
        assert full_text[:2] == ["Résumé – Gespräch", "Office café € — Grüße"], full_text[:2]
        assert full_text.count("Résumé – Gespräch") == 1
        rows = [line for line in full_text if line.startswith("Row ")]
        assert rows == [
            f"Row {i:03d}: The quick brown fox. Café fixture." for i in range(1, 97)
        ]
        long_text = "".join(full_text[2:full_text.index(rows[0])])
        assert long_text == "ABCDEFGH12345678" * 64, path
        print(f"{path.name}: {len(doc)} pages, embedded font, text and raster bounds verified.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("output_directory", type=Path)
    args = parser.parse_args()
    check(args.output_directory / "a4.pdf", (595.28, 841.89))
    check(args.output_directory / "letter.pdf", (612, 792))
