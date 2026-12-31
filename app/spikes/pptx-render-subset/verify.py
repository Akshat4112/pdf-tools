"""Independent actual PDF readback and synthetic Impress comparison."""
from __future__ import annotations
import hashlib
import json
import os
from pathlib import Path
import shutil
import subprocess
import sys
import tempfile

import pymupdf

EXPECTED_HASH = "dc4221c4a15c09b84109cbbe5c61a227d631c6e5a13a52c4e0395f6ac623de1e"
TEXT = {1: "North layer", 2: "South layer"}
SAMPLES = {
    1: [
        (80, 90, [30, 90, 160]),       # blue rectangle
        (115, 120, [240, 190, 30]),   # embedded picture, yellow half
        (175, 120, [20, 190, 210]),   # embedded picture, cyan half
        (190, 160, [200, 40, 50]),    # red foreground overlays picture
        (310, 90, [255, 255, 255]),   # blank background
    ],
    2: [
        (60, 110, [30, 140, 80]),
        (260, 125, [240, 190, 30]),
        (350, 125, [20, 190, 210]),
        (400, 90, [255, 255, 255]),
    ],
}


def read_pdf(path, selected, browser):
    subprocess.run(["qpdf", "--check", str(path)], check=True, capture_output=True, timeout=30)
    records = []
    with pymupdf.open(path) as doc:
        assert not doc.is_repaired
        assert len(doc) == len(selected)
        for page, source_slide in zip(doc, selected):
            assert abs(page.rect.width - 720) < .1 and abs(page.rect.height - 405) < .1
            words = page.get_text("words")
            assert " ".join(w[4] for w in words) == TEXT[source_slide], (source_slide, words)
            assert all(31 <= w[0] < w[2] <= 673 and 19 <= w[1] < w[3] <= 66 for w in words)
            assert not page.get_links()
            assert not list(page.annots() or [])
            pix = page.get_pixmap(colorspace=pymupdf.csRGB, alpha=False, clip=pymupdf.Rect(0, 0, 720, 405))
            measured = []
            for x, y, expected in SAMPLES[source_slide]:
                actual = pix.pixel(x, y)
                assert all(abs(v-e) <= 12 for v,e in zip(actual, expected)), (path, source_slide, x, y, actual, expected)
                measured.append({"x": x, "y": y, "rgb": list(actual)})
            fonts = [entry[3] for entry in page.get_fonts()]
            if browser:
                assert "Helvetica" in fonts
                assert len(page.get_images(full=True)) == 1
                assert len(page.get_drawings()) >= (3 if source_slide == 1 else 2)
            records.append({
                "slide": source_slide, "size_pt": [page.rect.width, page.rect.height],
                "word_boxes": [[w[4], *w[:4]] for w in words], "fonts": fonts,
                "sample_pixels": measured, "raster_size": [pix.width, pix.height],
                "_pixels": pix.samples,
            })
    return records


def compare(reference, observed):
    measurements = []
    for expected, actual in zip(reference, observed):
        assert expected["slide"] == actual["slide"]
        assert [x[0] for x in expected["word_boxes"]] == [x[0] for x in actual["word_boxes"]]
        delta = max(abs(a-b) for e,o in zip(expected["word_boxes"], actual["word_boxes"]) for a,b in zip(e[1:],o[1:]))
        mean = None
        if expected["raster_size"] == actual["raster_size"]:
            mean = sum(abs(a-b) for a,b in zip(expected["_pixels"], actual["_pixels"])) / len(expected["_pixels"])
        measurements.append({"slide": actual["slide"], "max_word_edge_displacement_pt": round(delta, 3),
                             "mean_rgb_delta_0_to_255": None if mean is None else round(mean, 3)})
    return measurements


def public(records):
    return [{k:v for k,v in row.items() if k != "_pixels"} for row in records]


def evaluate(out):
    source = out / "supported.pptx"
    assert hashlib.sha256(source.read_bytes()).hexdigest() == EXPECTED_HASH
    browser_report = json.loads((out / "browser-report.json").read_text())
    observed = {}
    for filename, selected in (("all.pdf", [1,2]), ("selected.pdf", [2]), ("reversed.pdf", [2,1])):
        p = out / filename
        digest = hashlib.sha256(p.read_bytes()).hexdigest()
        assert next(x["sha256"] for x in browser_report["downloads"] if x["filename"] == filename) == digest
        observed[filename] = read_pdf(p, selected, True)
    renderer = shutil.which("libreoffice") or shutil.which("soffice")
    assert renderer, "independent LibreOffice Impress required"
    with tempfile.TemporaryDirectory(prefix="pptx-local-compare-") as directory:
        tmp = Path(directory)
        subprocess.run([renderer, "-env:UserInstallation=" + (tmp / "profile").as_uri(),
                        "--headless", "--convert-to", "pdf", "--outdir", str(tmp), str(source.resolve())],
                       check=True, capture_output=True, timeout=60, env={**os.environ, "XDG_CACHE_HOME":str(tmp / "cache")})
        reference = read_pdf(tmp / "supported.pdf", [1,2], False)
    return {
        "reference_renderer": subprocess.check_output([renderer, "--version"], text=True).strip(),
        "reference": public(reference), "browser": {k:public(v) for k,v in observed.items()},
        "measurements_not_fidelity_thresholds": compare(reference, observed["all.pdf"]),
    }


if __name__ == "__main__":
    print(json.dumps(evaluate(Path(sys.argv[1])), indent=2))
