"""Generate small local-only WebP admission cases or inspect actual candidate PDFs."""
import argparse
from pathlib import Path
from PIL import Image, ImageDraw

RGB = [(240, 16, 32), (20, 200, 40), (25, 50, 230), (240, 220, 30)]


def generate(folder):
    folder.mkdir(parents=True, exist_ok=True)
    opaque = Image.new("RGB", (64, 48))
    alpha = Image.new("RGBA", (64, 48))
    for image in [opaque, alpha]:
        d = ImageDraw.Draw(image)
        colors = RGB if image.mode == "RGB" else [(*RGB[0], 255), (*RGB[1], 255), (0, 0, 255, 128), (12, 72, 43, 0)]
        for i, color in enumerate(colors):
            x, y = 32 * (i % 2), 24 * (i // 2)
            d.rectangle((x, y, x + 31, y + 23), fill=color)
    opaque.save(folder / "opaque.webp", lossless=True, exact=True)
    opaque.save(folder / "lossy.webp", quality=96, method=6)
    alpha.save(folder / "alpha.webp", lossless=True, exact=True)
    alpha.save(folder / "lossy-alpha.webp", quality=96, method=6)
    alt = Image.new("RGB", (64, 48), "white")
    opaque.save(folder / "animated.webp", save_all=True, append_images=[alt], duration=150, loop=0)
    exif = Image.Exif()
    exif[274] = 6
    opaque.save(folder / "oriented.webp", lossless=True, exif=exif)
    for name in ["lossy.webp", "lossy-alpha.webp"]:
        with Image.open(folder / name) as im:
            print(name, im.mode, im.size)


def verify(folder):
    import pymupdf

    files = sorted(folder.rglob("static-webp-candidate.pdf"))
    assert files, "No browser downloads found"
    for path in files:
        with pymupdf.open(path) as doc:
            assert len(doc) == 4, path
            for index, page in enumerate(doc):
                assert tuple(page.rect) == (0, 0, 48, 36), (path, index, page.rect)
                rgba = page.get_pixmap(matrix=pymupdf.Matrix(4 / 3, 4 / 3), alpha=False)
                assert (rgba.width, rgba.height) == (64, 48)
                expected = RGB if index in (0, 2) else [*RGB[:2], (127, 127, 255), (255, 255, 255)]
                for i, color in enumerate(expected):
                    xy = (16 + 32 * (i % 2), 12 + 24 * (i // 2))
                    actual = rgba.pixel(*xy)
                    # Chroma quantization in the lossy fixtures may vary slightly by engine.
                    tolerance = 16 if index >= 2 else 1
                    assert max(abs(a - b) for a, b in zip(actual, color, strict=True)) <= tolerance, (
                        path, index, xy, actual, color
                    )
    print(f"Verified {len(files)} download(s): four pages, sizes, order and rendered colors/alpha.")


if __name__ == "__main__":
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("mode", choices=("generate", "verify"))
    parser.add_argument("folder", type=Path)
    args = parser.parse_args()
    (generate if args.mode == "generate" else verify)(args.folder)
