"""Run with python -m unittest discover -s scripts -p test_measure_office_layout.py."""
import unittest
from measure_office_layout import inspect_writer_columns, measure, measure_chart_bars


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



class WriterColumnsTest(unittest.TestCase):
    def measure(self, *, right_x=315, right_y=72, beta_y=72, duplicate=False):
        words = [
            ("TableAlpha", 73, 72), ("TableBeta", 173, beta_y),
            ("ColumnLeft", 72, 105), ("ColumnRight", right_x, right_y),
        ]
        if duplicate:
            words.append(("ColumnLeft", 90, 130))
        xml = '<html><page width="612" height="792">' + "".join(
            f'<word xMin="{x}" yMin="{y}" xMax="{x + 50}" yMax="{y + 10}">{name}</word>'
            for name, x, y in words
        ) + '</page></html>'
        return inspect_writer_columns(measure(xml))["checks"]

    def test_explicit_column_break_and_table_cells(self):
        self.assertTrue(all(self.measure().values()))

    def test_side_by_side_markers_at_the_same_height_pass(self):
        # LibreOffice 26.2.7.3 placed the two markers on the same row.
        self.assertTrue(all(self.measure(right_x=324, right_y=105).values()))
        self.assertTrue(self.measure(right_x=324, right_y=106)["columns_separate"])
        self.assertFalse(self.measure(right_x=324, right_y=110)["columns_separate"])

    def test_flattened_column_and_stacked_cells_fail(self):
        self.assertFalse(self.measure(right_x=72)["columns_separate"])
        self.assertFalse(self.measure(right_y=130)["columns_separate"])
        self.assertFalse(self.measure(beta_y=112)["table_cells_side_by_side"])

    def test_repeated_or_clipped_markers_fail(self):
        self.assertFalse(self.measure(duplicate=True)["each_marker_once"])
        self.assertFalse(self.measure(right_x=580)["words_within_page"])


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
