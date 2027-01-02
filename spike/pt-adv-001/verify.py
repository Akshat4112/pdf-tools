"""Independent Pillow readback of fixed generated RGBA/PGM fixtures only."""
import json
import sys
from pathlib import Path

from PIL import Image, __version__


def main():
    if len(sys.argv) != 2:
        raise SystemExit("Internal fixed-fixture directory required")
    root = Path(sys.argv[1])
    width, height = 11, 8
    raw = bytes(
        channel
        for y in range(height)
        for x in range(width)
        for channel in (
            (0, 0, 0, 255)
            if 2 <= x < 6 and 1 <= y < 4
            else (80 + 11 * x, 90 + 9 * y, 170 - 3 * x, ((x + y) % 3) * 100)
        )
    )
    if (root / "source.rgba").read_bytes() != raw:
        raise AssertionError("Synthetic input identity differs")
    source = Image.frombytes("RGBA", (width, height), raw)
    white = Image.new("RGBA", source.size, (255, 255, 255, 255))
    reference = Image.alpha_composite(white, source).convert("L")
    bounds = reference.point(lambda pixel: 255 if pixel < 32 else 0).getbbox()
    if bounds != (2, 1, 6, 4):
        raise AssertionError("Independent source rectangle differs")
    rows = json.loads((root / "positions.json").read_text())
    if [row["rotation"] for row in rows] != [0, 90, 180, 270]:
        raise AssertionError("Unexpected fixture coverage")
    transpose = {
        0: None,
        90: Image.Transpose.ROTATE_270,
        180: Image.Transpose.ROTATE_180,
        270: Image.Transpose.ROTATE_90,
    }
    max_delta = 0
    compared_pixels = 0
    for row in rows:
        mode = transpose[row["rotation"]]
        expected = reference if mode is None else reference.transpose(mode)
        with Image.open(root / f"{row['rotation']}.pgm") as actual:
            actual.load()
            if actual.format != "PPM" or actual.mode != "L" or actual.size != expected.size:
                raise AssertionError("Wrong decoded image geometry/type")
            if tuple((row["width"], row["height"])) != expected.size:
                raise AssertionError("Reported image dimensions differ")
            # PIL's conversion uses independently implemented fixed-point luma;
            # a single intensity unit is the predeclared rounding tolerance.
            delta = max(abs(a - b) for a, b in zip(actual.tobytes(), expected.tobytes()))
            if delta > 1:
                raise AssertionError("Independent grayscale/rotation readback differs")
            max_delta = max(max_delta, delta)
            compared_pixels += actual.width * actual.height
            actual_box = actual.point(lambda pixel: 255 if pixel < 32 else 0).getbbox()
            expected_box = expected.point(lambda pixel: 255 if pixel < 32 else 0).getbbox()
            if actual_box != expected_box or tuple(row["box"]) != expected_box:
                raise AssertionError("Transformed box differs")
            if tuple(row["original"]) != bounds:
                raise AssertionError("Inverse mapped box differs from independent source")
    print(json.dumps({"fixedFixtures": len(rows), "comparedPixels": compared_pixels,
                      "maxIntensityDelta": max_delta, "independentBoxesMatched": len(rows),
                      "reader": f"Pillow {__version__}"}))


if __name__ == "__main__":
    main()
