"""Independent PDF/ZIP/JPEG inspections of local synthetic production output."""
import io
import sys
import zipfile
from pathlib import Path

import pymupdf


def markers(pdf_bytes):
    with pymupdf.open(stream=pdf_bytes, filetype="pdf") as document:
        if document.is_repaired or document.is_encrypted:
            raise ValueError("Malformed or encrypted canary PDF")
        return [page.get_text().strip() for page in document]


def verify(kind, downloaded, individual=None):
    if kind == "merge":
        assert markers(downloaded) == ["PT-CANARY-ALPHA", "PT-CANARY-BETA"]
        return
    with zipfile.ZipFile(io.BytesIO(downloaded)) as archive:
        assert archive.testzip() is None, "ZIP CRC mismatch"
        if kind == "split":
            names = ["synthetic-canary-1.pdf", "synthetic-canary-2.pdf"]
            assert archive.namelist() == names
            assert [markers(archive.read(name)) for name in names] == [
                ["PT-CANARY-PAGE-3"], ["PT-CANARY-PAGE-1", "PT-CANARY-PAGE-2"],
            ]
        elif kind == "raster":
            names = ["synthetic-canary-page-3.jpg", "synthetic-canary-page-1.jpg"]
            assert archive.namelist() == names
            assert archive.read(names[0]) == individual, "Standalone output differs from ZIP member"
            for name, dimensions, expected_color in zip(names, [(144, 48), (96, 48)], [(0, 0, 255), (255, 0, 0)]):
                member = archive.read(name)
                assert member.startswith(b"\xff\xd8") and member.endswith(b"\xff\xd9")
                # Independent raw-image dimensions, not PDF.js UI-reported values.
                actual = pymupdf.Pixmap(member)
                assert (actual.width, actual.height) == dimensions
                assert actual.n == 3, "Expected RGB JPEG"
                pixel = actual.pixel(actual.width * 3 // 4, actual.height * 3 // 4)
                assert max(abs(value - target) for value, target in zip(pixel, expected_color)) <= 12
        else:
            raise ValueError("Unknown canary output type")


if __name__ == "__main__":
    if not __debug__:
        raise RuntimeError("Canary asserts must not be disabled")
    if len(sys.argv) not in (3, 4):
        raise SystemExit("usage: verify-canary-download.py KIND DOWNLOAD [STANDALONE]")
    verify(sys.argv[1], Path(sys.argv[2]).read_bytes(), Path(sys.argv[3]).read_bytes() if len(sys.argv) == 4 else None)
