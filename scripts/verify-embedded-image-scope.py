"""Independently verify synthetic PDFs/ZIPs saved by embeddedImageScope.spec.ts.

Run from repository root after Playwright; requires PyMuPDF and Pillow.
No network, no third-party input documents. This is not the app decoder.
"""
import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZipFile

import fitz
from PIL import Image

RGB = bytes([244, 4, 33, 5, 230, 41, 12, 52, 251, 243, 206, 11])
GRAY = bytes([0, 47, 143, 251])
ALPHA = bytes([0, 85, 170, 255])
CMYK = bytes([0, 255, 255, 0, 255, 0, 255, 0, 255, 255, 0, 0, 0, 0, 0, 127])


def verify_pdf(path, jpeg=None):
    with fitz.open(path) as doc:
        assert len(doc) == 2, path
        objects = {}
        for page in doc:
            for xref, mask, width, height, bpc, space, _, _, codec, *_ in page.get_images(full=True):
                prior = objects.setdefault(xref, (mask, width, height, bpc, space, codec))
                assert prior == (mask, width, height, bpc, space, codec), path
        assert len(objects) == (6 if jpeg is not None else 4), path
        assert len({im[0] for im in doc[0].get_images()} & {im[0] for im in doc[1].get_images()}) == (2 if jpeg is not None else 1), path
        found = []
        for xref, (mask, width, height, bpc, space, codec) in objects.items():
            assert bpc == 8
            if codec == "DCTDecode":
                assert jpeg is not None and doc.xref_stream_raw(xref) == jpeg, path
                found.append("jpeg")
                continue
            assert codec == "FlateDecode" and (width, height) == (2, 2), path
            if mask:
                assert space == "DeviceRGB"
                assert doc.xref_stream(xref) == RGB and doc.xref_stream(mask) == ALPHA
                assert fitz.Pixmap(doc, mask).samples == ALPHA
                found.append("masked")
            elif space == "DeviceCMYK":
                assert doc.xref_stream(xref) == CMYK
                found.append("cmyk")
            else:
                mode, expected = {"DeviceRGB": ("RGB", RGB), "DeviceGray": ("L", GRAY)}[space]
                assert doc.xref_stream(xref) == expected
                samples = fitz.Pixmap(doc, xref).samples
                assert samples == expected
                buf = BytesIO()
                Image.frombytes(mode, (width, height), samples).save(buf, format="PNG")
                buf.seek(0)
                with Image.open(buf) as image:
                    assert (image.mode, image.size, image.tobytes()) == (mode, (2, 2), expected)
                found.append(mode)
        assert sorted(found) == sorted(["RGB", "L", "masked", "cmyk"] + (["jpeg"] * 2 if jpeg is not None else []))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser_output", type=Path)
    args = parser.parse_args()
    jpeg = Path("app/e2e/images-engine/corners.jpg").read_bytes()
    plain = sorted(args.browser_output.rglob("non-jpeg.pdf"))
    mixed = sorted(args.browser_output.rglob("mixed.pdf"))
    assert plain and len(plain) == len(mixed), "Missing paired Playwright artifacts"
    for path in plain:
        verify_pdf(path)
    for path in mixed:
        verify_pdf(path, jpeg)
        with ZipFile(path.with_name("scope-original-images.zip")) as archive:
            assert archive.namelist() == ["scope-005.jpg", "scope-006.jpg"]
            assert archive.testzip() is None
            assert all(archive.read(entry) == jpeg for entry in archive.namelist())
    print(f"Verified {len(plain) + len(mixed)} synthetic PDFs and {len(mixed)} ZIPs.")


if __name__ == "__main__":
    main()
