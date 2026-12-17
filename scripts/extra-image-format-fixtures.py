"""Generate known-valid synthetic prototype fixtures, or independently read its outputs."""
import argparse
import struct
from pathlib import Path

from PIL import Image, ImageDraw

RGB = [(240, 16, 32), (20, 200, 40), (25, 50, 230), (240, 220, 30)]


def quadrants(width, height, alpha=False):
    image = Image.new("RGBA" if alpha else "RGB", (width, height))
    draw = ImageDraw.Draw(image)
    for i, color in enumerate(RGB):
        x, y = (i % 2) * (width // 2), (i // 2) * (height // 2)
        draw.rectangle((x, y, x + width // 2 - 1, y + height // 2 - 1),
                       ((0, 0, 255, 128) if i == 2 else (*color, 0 if i == 3 else 255)) if alpha else color)
    return image


def bmp_blank(path, width, height):
    # Valid 24-bit BI_RGB with all-black pixels and standard 4-byte row padding.
    # No oversized image is handed to the browser or a raster decoder.
    stride = ((width * 3 + 3) // 4) * 4
    size = stride * height
    with path.open("wb") as file:
        file.write(struct.pack("<2sIHHIIiiHH6I", b"BM", 54 + size, 0, 0, 54, 40,
                               width, height, 1, 24, 0, size, 0, 0, 0, 0))
        file.truncate(54 + size)


def generate(root):
    root.mkdir(parents=True, exist_ok=True)
    rgba = quadrants(64, 48, True)
    rgba.save(root / "static.webp", lossless=True, exact=True)
    quadrants(1536, 1024, True).save(root / "medium.webp", lossless=True, exact=True)
    rgb = quadrants(64, 48)
    rgb.save(root / "static.bmp")
    quadrants(960, 640).save(root / "medium.bmp")
    bmp_blank(root / "over-pixels.bmp", 4100, 4000)
    bmp_blank(root / "over-bytes.bmp", 4300, 4200)
    rgb.save(root / "static.gif")
    alternate = Image.new("RGB", (64, 48), (22, 111, 58))
    rgb.save(root / "animated.gif", save_all=True, append_images=[alternate], duration=150, loop=0)
    rgb.save(root / "single.tiff")
    rgb.save(root / "multipage.tiff", save_all=True, append_images=[alternate])
    for name in ("static.gif", "animated.gif", "single.tiff", "multipage.tiff", "static.webp"):
        with Image.open(root / name) as image:
            multiple = name.startswith(("animated", "multipage"))
            assert image.n_frames == (2 if multiple else 1)
            if multiple:
                assert image.convert("RGB").getpixel((16, 12)) == RGB[0]
                image.seek(1)
                assert image.convert("RGB").getpixel((16, 12)) == (22, 111, 58)
    with Image.open(root / "static.webp") as image:
        assert image.getpixel((48, 36))[-1] == 0


def verify(root):
    import fitz

    pdfs = sorted(root.rglob("prototype.pdf"))
    assert pdfs, "No prototype outputs found"
    for path in pdfs:
        with fitz.open(path) as pdf:
            assert len(pdf) == 3
            for index, page in enumerate(pdf):
                # Render (not just inspect the embedded resource) to establish
                # what is actually visible, including the white alpha backdrop.
                pix = page.get_pixmap(matrix=fitz.Matrix(4 / 3, 4 / 3))
                assert (pix.width, pix.height) == (64, 48)
                expected = RGB[:2] + [(127, 127, 255), (255, 255, 255)] if index == 0 else RGB
                for i, color in enumerate(expected):
                    xy = (16 + 32 * (i % 2), 12 + 24 * (i // 2))
                    actual = pix.pixel(*xy)
                    tolerance = 1 if index == 0 and i == 2 else 0
                    assert max(abs(a - b) for a, b in zip(actual, color, strict=True)) <= tolerance, (
                        path, index, xy, actual, color
                    )
    print(f"Verified {len(pdfs)} PDFs: page order, geometry, sample colors, and alpha backdrop.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("generate", "verify"))
    parser.add_argument("directory", type=Path)
    args = parser.parse_args()
    (generate if args.mode == "generate" else verify)(args.directory)
