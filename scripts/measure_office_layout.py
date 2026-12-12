#!/usr/bin/env python3
"""Measure text placement and a synthetic column series in Office-rendered PDFs using Poppler.

This is a geometry probe, not a visual fidelity or browser conversion claim.
Run on synthetic benchmark outputs only.
"""
import argparse
import json
import math
import subprocess
from pathlib import Path
from xml.etree import ElementTree as ET


def measure(xml):
    root = ET.fromstring(xml)
    pages = []
    for page in root.findall(".//{*}page"):
        width, height = (float(page.attrib[k]) for k in ("width", "height"))
        if not all(math.isfinite(v) and v > 0 for v in (width, height)):
            raise ValueError("Invalid page dimensions")
        words = []
        outside = 0
        for word in page.findall(".//{*}word"):
            x0, y0, x1, y1 = (float(word.attrib[k]) for k in ("xMin", "yMin", "xMax", "yMax"))
            if not all(math.isfinite(v) for v in (x0, y0, x1, y1)) or x1 < x0 or y1 < y0:
                raise ValueError("Invalid word bounds")
            outside += int(x0 < -0.5 or y0 < -0.5 or x1 > width + 0.5 or y1 > height + 0.5)
            words.append({"text": word.text or "", "bounds_normalized": [
                round(x0 / width, 6), round(y0 / height, 6),
                round(x1 / width, 6), round(y1 / height, 6)]})
        pages.append({"width_pt": width, "height_pt": height,
                      "word_count": len(words), "outside_page_words": outside, "words": words})
    if not pages:
        raise ValueError("No pages in Poppler output")
    return {"page_count": len(pages), "pages": pages,
            "limitation": "Text geometry only; no reference-render comparison or visual fidelity verdict."}



def inspect_writer_columns(geometry: dict) -> dict:
    """Check page placement for the synthetic O-02 words, not general DOCX fidelity."""
    names = ("TableAlpha", "TableBeta", "ColumnLeft", "ColumnRight")
    pages = geometry["pages"]
    checks = {
        "one_portrait_page": len(pages) == 1 and pages[0]["height_pt"] > pages[0]["width_pt"],
        "words_within_page": bool(pages) and all(page["outside_page_words"] == 0 for page in pages),
        "each_marker_once": False,
        "table_cells_side_by_side": False,
        "columns_separate": False,
    }
    groups = {name: [word["bounds_normalized"] for page in pages for word in page["words"]
                     if word["text"] == name] for name in names}
    checks["each_marker_once"] = all(len(bounds) == 1 for bounds in groups.values())
    if not (checks["one_portrait_page"] and checks["each_marker_once"]):
        return {"checks": checks, "markers_normalized": groups}

    # The fixture has one table in the left column, with cell starts 100 pt
    # apart; the explicit column break puts ColumnRight about 252 pt farther
    # right on a 612 pt page. Use coarse bounds, not a font/kerning guarantee.
    alpha, beta, left, right = (groups[name][0] for name in names)
    checks["table_cells_side_by_side"] = alpha[2] < beta[0] and abs(alpha[1] - beta[1]) <= 0.02
    checks["columns_separate"] = (
        left[0] < 0.45 and right[0] > 0.47 and right[0] - left[0] >= 0.25
        # Writer can start both marker paragraphs on the same row. The
        # 2 pt allowance avoids making font rounding a column-layout failure.
        and left[2] < right[0] and (right[1] - left[1]) * pages[0]["height_pt"] <= 2
    )
    return {"checks": checks, "markers_normalized": groups}


def measure_chart_bars(ppm: bytes, color: tuple[int, int, int], values: tuple[int, ...]) -> dict:
    """Measure one known solid-fill column series from Poppler's binary PPM."""
    if not values or any(value <= 0 for value in values):
        raise ValueError("Expected positive synthetic column values")
    magic, size, maximum, pixels = ppm.split(b"\n", 3)
    width, height = (int(n) for n in size.split())
    if magic != b"P6" or maximum != b"255" or not (1 <= width <= 1100 and 1 <= height <= 1100):
        raise ValueError("Expected a bounded 8-bit RGB Poppler raster")
    if len(pixels) != width * height * 3:
        raise ValueError("Poppler raster payload does not match dimensions")

    tops, bottoms, counts = [height] * width, [-1] * width, [0] * width
    red, green, blue = color
    for y in range(height):
        row_start = y * width * 3
        for x in range(width):
            pos = row_start + x * 3
            if (abs(pixels[pos] - red) <= 18 and abs(pixels[pos + 1] - green) <= 18
                    and abs(pixels[pos + 2] - blue) <= 18):
                tops[x] = min(tops[x], y)
                bottoms[x] = y
                counts[x] += 1

    bars = []
    x = 0
    while x < width:
        start = x
        while x < width and counts[x] >= 8:
            x += 1
        if x - start >= 5:
            top = min(tops[start:x])
            bottom = max(bottoms[start:x]) + 1
            bars.append({"bounds_px": [start, top, x, bottom], "height_px": bottom - top, "width_px": x - start})
        elif x == start:
            x += 1

    heights = [bar["height_px"] for bar in bars]
    widths = [bar["width_px"] for bar in bars]
    baselines = [bar["bounds_px"][3] for bar in bars]
    expected_count = len(bars) == len(values)
    maximum_height = max(heights, default=1)
    ratios = [round(h / maximum_height, 4) for h in heights]
    return {
        "raster_width": width, "raster_height": height, "bars": bars, "height_ratios": ratios,
        "checks": {
            "expected_bar_count": expected_count,
            "common_baseline": expected_count and max(baselines) - min(baselines) <= 3,
            "comparable_bar_widths": expected_count and max(widths) - min(widths) <= max(3, max(widths) * 0.15),
            "heights_follow_values": expected_count and all(
                abs(actual / maximum_height - value / max(values)) <= 0.08
                for actual, value in zip(heights, values)
            ),
        },
    }


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("pdf", type=Path)
    args = parser.parse_args()
    result = subprocess.run(["pdftotext", "-bbox", str(args.pdf.resolve()), "-"],
                            check=True, capture_output=True, timeout=60)
    print(json.dumps(measure(result.stdout), ensure_ascii=False, indent=2))


if __name__ == "__main__":
    main()
