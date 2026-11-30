"""Run with python -m unittest discover -s scripts -p test_measure_office_layout.py."""
import unittest
from measure_office_layout import measure, measure_chart_bars


class LayoutTest(unittest.TestCase):
    def test_normalized_bounds_and_overflow(self):
        result = measure('<html xmlns="http://www.w3.org/1999/xhtml"><body><doc>'
                         '<page width="100" height="200">'
                         '<word xMin="10" yMin="20" xMax="50" yMax="40">Probe</word>'
                         '<word xMin="90" yMin="20" xMax="110" yMax="40">Overflow</word>'
                         '</page></doc></body></html>')
        page = result["pages"][0]
        self.assertEqual(result["page_count"], 1)
        self.assertEqual(page["word_count"], 2)
        self.assertEqual(page["outside_page_words"], 1)
        self.assertEqual(page["words"][0]["bounds_normalized"], [0.1, 0.1, 0.5, 0.2])

    def test_empty_document(self):
        with self.assertRaises(ValueError):
            measure("<html/>")

    def test_invalid_dimensions(self):
        with self.assertRaises(ValueError):
            measure('<html><page width="0" height="200"/></html>')

    def test_inverted_bounds(self):
        with self.assertRaises(ValueError):
            measure('<html><page width="100" height="200">'
                    '<word xMin="20" yMin="10" xMax="10" yMax="20">Bad</word>'
                    '</page></html>')


class ChartTest(unittest.TestCase):
    COLOR = (224, 96, 32)
    VALUES = (2, 5, 8)

    def measure(self, heights, baselines=(90, 90, 90), widths=(10, 10, 10)):
        pixels = bytearray(b"\xff" * 100 * 100 * 3)
        for x, height, bottom, width in zip((15, 45, 75), heights, baselines, widths):
            for y in range(bottom - height, bottom):
                start = (100 * y + x) * 3
                pixels[start:start + width * 3] = bytes(self.COLOR) * width
        return measure_chart_bars(b"P6\n100 100\n255\n" + pixels, self.COLOR, self.VALUES)

    def test_three_colored_bars_match_one_series(self):
        result = self.measure((16, 40, 64))
        self.assertTrue(all(result["checks"].values()))
        self.assertEqual(result["height_ratios"], [0.25, 0.625, 1.0])

    def test_absent_bar_fails(self):
        self.assertFalse(self.measure((16, 0, 64))["checks"]["expected_bar_count"])

    def test_misscaled_bars_fail(self):
        self.assertFalse(self.measure((64, 40, 16))["checks"]["heights_follow_values"])

    def test_misaligned_or_inconsistently_wide_bar_fails(self):
        self.assertFalse(self.measure((16, 40, 64), (85, 90, 90))["checks"]["common_baseline"])
        self.assertFalse(self.measure((16, 40, 64), widths=(5, 10, 10))["checks"]["comparable_bar_widths"])

    def test_truncated_raster_fails(self):
        with self.assertRaises(ValueError):
            measure_chart_bars(b"P6\n100 100\n255\n", self.COLOR, self.VALUES)


if __name__ == "__main__":
    unittest.main()
