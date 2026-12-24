"""Independent readback for fixed synthetic PT-399 receipts; no document discovery."""
import argparse
import json
from pathlib import Path
import fitz
from PIL import Image, ImageChops, ImageStat


def render(page):
    p = page.get_pixmap(matrix=fitz.Matrix(2, 2), alpha=False)
    return Image.frombytes('RGB', (p.width, p.height), p.samples)


def difference(expected, actual, *, exact):
    assert expected.size == actual.size
    delta = ImageChops.difference(expected, actual)
    mean = max(ImageStat.Stat(delta).mean)
    if exact:
        assert delta.getbbox() is None
    else:
        # Mirrored glyph antialiasing can round differently. Asymmetric, large
        # corner marker interiors and exact text checks separately constrain it.
        assert mean < 0.1, mean
    return round(mean, 6)


def labels(page, index):
    assert page.get_text().split() == ([] if index == 4 else ['PAGE', str(index + 1), 'TOP', 'LEFT', str(index + 1)])
    assert not page.get_images(full=True), 'Unexpected raster image instead of vector/text content'


def verify(directory):
    result = {}
    with fitz.open(directory / 'source.pdf') as source:
        assert len(source) == 5
        assert [p.rotation for p in source] == [0, 90, 180, 270, 90]
        renders = [render(p) for p in source]
        for i, p in enumerate(source):
            labels(p, i)
        with fitz.open(directory / 'corrected.pdf') as corrected:
            assert len(corrected) == 5
            assert [p.rotation for p in corrected] == [0, 0, 0, 0, 90]
            for i, p in enumerate(corrected):
                labels(p, i)
                original = source[i]
                rotation = original.rotation
                if i < 4:
                    original.set_rotation(0)
                difference(render(original), render(p), exact=True)
                original.set_rotation(rotation)
            result['orientation_exact_pages'] = len(corrected)
        corners = [(20,20),(-20,20),(20,-20),(-20,-20)]
        samples = 0
        for name, flip in [('mirror-x', Image.Transpose.FLIP_LEFT_RIGHT), ('mirror-y', Image.Transpose.FLIP_TOP_BOTTOM)]:
            means = []
            with fitz.open(directory / f'{name}.pdf') as mirrored, fitz.open(directory / f'{name}-restored.pdf') as restored:
                assert len(mirrored) == len(restored) == 5
                for i, (page, roundtrip) in enumerate(zip(mirrored, restored)):
                    labels(page, i); labels(roundtrip, i)
                    assert page.rotation == roundtrip.rotation == 0
                    expected = renders[i].transpose(flip)
                    actual = render(page)
                    means.append(difference(expected, actual, exact=False))
                    # Full-page visual comparison is supplemented by exact
                    # interior marker samples; a blank has no marker evidence.
                    if i < 4:
                        for x, y in corners:
                            xy = (x if x > 0 else expected.width+x, y if y > 0 else expected.height+y)
                            assert expected.getpixel(xy) == actual.getpixel(xy)
                            assert expected.getpixel(xy) != (255,255,255)
                            samples += 1
                    means.append(difference(renders[i], render(roundtrip), exact=False))
            result[name] = {'flipped_pages': 5, 'restored_pages': 5, 'max_mean_absolute_channel_delta': max(means)}
        result['exact_corner_samples'] = samples
        with fitz.open(directory / 'stitch.pdf') as stitched:
            assert len(stitched) == 1 and stitched[0].rotation == 0
            assert (stitched[0].rect.width, stitched[0].rect.height) == (144, 552)
            assert stitched[0].get_text().split() == [word for p in source for word in p.get_text().split()]
            assert not stitched[0].get_images(full=True)
            combined = render(stitched[0])
            y = 0
            for image in renders:
                difference(image, combined.crop((0,y,image.width,y+image.height)), exact=True)
                if image.width < combined.width:
                    assert combined.crop((image.width,y,combined.width,y+image.height)).getextrema() == ((255,255),(255,255),(255,255))
                y += image.height
            assert y == combined.height
            result['stitch'] = {'size_points':[144,552], 'exact_source_regions':5, 'text_order_preserved':True, 'raster_images':0}
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('receipts', type=Path)
    print(json.dumps(verify(parser.parse_args().receipts), indent=2))
