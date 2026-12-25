"""Independently verify synthetic PDFs/ZIPs saved by embeddedImageScope.spec.ts.

Run from repository root after Playwright; requires PyMuPDF and Pillow.
No network, no third-party input documents. This is not the app decoder.
"""
import argparse
from io import BytesIO
from pathlib import Path
from zipfile import ZIP_STORED, ZipFile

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



def verify_archive(path, names, expected, jpeg):
    with ZipFile(path) as archive:
        assert archive.namelist() == names, path
        assert archive.testzip() is None, path
        assert all(entry.compress_type == ZIP_STORED for entry in archive.infolist()), path
        for name, kind in zip(names, expected):
            data = archive.read(name)
            if kind == "JPEG":
                assert data == jpeg, path
                continue
            mode, samples = ("RGB", RGB) if kind == "RGB" else ("L", GRAY)
            with Image.open(BytesIO(data)) as image:
                image.verify()  # PNG structure/CRC
            with Image.open(BytesIO(data)) as image:
                assert image.format == "PNG" and image.mode == mode and image.size == (2, 2), path
                assert image.tobytes() == samples, path


def verify_prototype_pdf(path, jpeg, *, browser):
    """The alpha/CMYK refusal fixtures contain genuine source image objects."""
    with fitz.open(path) as doc:
        assert len(doc) == (2 if browser else 1), path
        objects = {}
        for page in doc:
            for xref, mask, width, height, bpc, space, _, _, codec, *_ in page.get_images(full=True):
                info = (mask, width, height, bpc, space, codec)
                assert objects.setdefault(xref, info) == info, path
        assert len(objects) == (6 if browser else 4), path
        if browser:
            assert len({im[0] for im in doc[0].get_images()} & {im[0] for im in doc[1].get_images()}) == 2, path
        found = []
        for xref, (mask, width, height, bpc, space, codec) in objects.items():
            assert bpc == 8
            if codec == "DCTDecode":
                assert doc.xref_stream_raw(xref) == jpeg, path
                found.append("JPEG")
                continue
            assert codec == "FlateDecode" and (width, height) == (2, 2), path
            if mask:
                assert space == "DeviceRGB" and doc.xref_stream(xref) == RGB, path
                assert doc.xref_stream(mask) == ALPHA and fitz.Pixmap(doc, mask).samples == ALPHA, path
                found.append("masked")
            elif space == "DeviceCMYK":
                assert doc.xref_stream(xref) == CMYK, path
                found.append("cmyk")
            else:
                mode, expected = {"DeviceRGB": ("RGB", RGB), "DeviceGray": ("L", GRAY)}[space]
                assert doc.xref_stream(xref) == expected and fitz.Pixmap(doc, xref).samples == expected, path
                found.append(mode)
        wanted = ["JPEG", "RGB", "masked", "cmyk"] + (["RGB", "L"] if browser else [])
        assert sorted(found) == sorted(wanted), path


def verify_prototype_browser(directory, jpeg):
    sources = sorted(directory.rglob("combined-browser-source.pdf"))
    assert sources, "Missing mixed prototype browser receipts"
    for path in sources:
        verify_prototype_pdf(path, jpeg, browser=True)
        verify_archive(path.with_name("combined-browser-images.zip"),
                       ["Mixed_fixture-003.png", "Mixed_fixture-004.jpg", "Mixed_fixture-005.png", "Mixed_fixture-006.png"],
                       ["RGB", "JPEG", "L", "RGB"], jpeg)
    print(f"Verified {len(sources)} prototype browser PDFs and ZIPs (real alpha/CMYK refusal, exact JPEG and PNG samples).")


def verify_unit_receipts(directory, jpeg):
    for filename, mode, samples in [("DeviceRGB.png", "RGB", RGB), ("DeviceGray.png", "L", GRAY)]:
        with Image.open(directory / filename) as image:
            assert image.mode == mode and image.size == (2, 2) and image.tobytes() == samples
    verify_archive(directory / "combined-images.zip",
                   ["Mixed_samples-001.png", "Mixed_samples-002.jpg", "Mixed_samples-004.png", "Mixed_samples-005.png"],
                   ["RGB", "JPEG", "L", "RGB"], jpeg)
    verify_prototype_pdf(directory / "alpha-refusal-source.pdf", jpeg, browser=False)
    verify_archive(directory / "alpha-refusal-images.zip",
                   ["Alpha_refusal-003.png", "Alpha_refusal-004.jpg"], ["RGB", "JPEG"], jpeg)
    print("Verified unit PNG samples, mixed ZIP CRCs and exact bytes, and alpha/CMYK refusal fixture.")


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("browser_output", type=Path, nargs="?")
    parser.add_argument("--actual-mixed-only", type=Path)
    parser.add_argument("--prototype-browser-output", type=Path)
    parser.add_argument("--unit-receipts", type=Path)
    args = parser.parse_args()
    jpeg = (Path(__file__).resolve().parents[1] / "app/e2e/images-engine/corners.jpg").read_bytes()
    if args.actual_mixed_only:
        directory = args.actual_mixed_only
        verify_pdf(directory / "actual-mixed-source.pdf", jpeg)
        names = ["scope-001.png", "scope-002.png", "scope-005.jpg", "scope-006.jpg"]
        archive = directory / "scope-embedded-images.zip"
        verify_archive(archive, names, ["RGB", "L", "JPEG", "JPEG"], jpeg)
        with ZipFile(archive) as saved:
            assert all(saved.read(name) == (directory / name).read_bytes() for name in names)
        print("Verified actual mixed workspace ZIP and all individual downloads.")
        return
    if not args.browser_output:
        parser.error("browser_output required unless --actual-mixed-only")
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
    if args.prototype_browser_output:
        verify_prototype_browser(args.prototype_browser_output, jpeg)
    if args.unit_receipts:
        verify_unit_receipts(args.unit_receipts, jpeg)


if __name__ == "__main__":
    main()
