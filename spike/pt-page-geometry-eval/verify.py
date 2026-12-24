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



def verify_orientation_suggestions(directory):
    # The independent expected label table is not read by the suggestion engine.
    expected = {
        'metadata': ([0, 90, 180, 270], [0, 270, 180, 90]),
        'content': ([0, 0, 0, 90], [90, 180, 270, 0]),
    }
    truth = ['Daily garden notes', 'Water the small plants', 'Bring the blue basket']
    decisions = json.loads((directory / 'orientation-supported.json').read_text())
    support, already_upright, corrected_nonzero = 0, 0, 0
    for name, (source_rotations, deltas) in expected.items():
        assert decisions[name] == [{'delta':d, 'reason':'supported-text-baselines', 'substantialLines':3} for d in deltas]
        with fitz.open(directory / f'orientation-{name}-source.pdf') as source, fitz.open(directory / f'orientation-{name}-upright.pdf') as upright, fitz.open(directory / f'orientation-{name}-corrected.pdf') as corrected:
            assert len(source) == len(upright) == len(corrected) == 4
            assert [page.rotation for page in source] == source_rotations
            assert [page.rotation for page in corrected] == [(r+d)%360 for r,d in zip(source_rotations,deltas)]
            for i, (src, ref, out) in enumerate(zip(source,upright,corrected)):
                assert ref.rotation == 0 and src.rect == ref.rect == out.rect == fitz.Rect(0,0,180,180)
                assert src.get_text().splitlines() == ref.get_text().splitlines() == out.get_text().splitlines() == truth
                assert not src.get_images(full=True) and not ref.get_images(full=True) and not out.get_images(full=True)
                assert src.read_contents() == out.read_contents(), 'Review correction altered page instructions'
                baseline, actual = render(ref), render(out)
                difference(baseline,actual,exact=True)
                source_difference = ImageChops.difference(render(src),baseline).getbbox()
                if deltas[i] == 0:
                    assert source_difference is None
                    already_upright += 1
                else:
                    assert source_difference is not None, 'Expected visibly rotated source'
                    corrected_nonzero += 1
                support += 1
    control_reasons = {
        'controls': ['image-bearing','image-bearing','no-text','unsupported-text','conflicting-text','unsupported-text','low-signal','image-bearing'],
        'extra-controls': ['unsupported-text','unsupported-text'],
    }
    abstentions, raster_only, raster_and_text, declared_invisible = 0, 0, 0, 0
    for name, reasons in control_reasons.items():
        decision = json.loads((directory / f'orientation-{name}.json').read_text())
        assert decision == [{'delta':None,'reason':reason,'substantialLines':0} for reason in reasons]
        with fitz.open(directory / f'orientation-{name}-source.pdf') as source, fitz.open(directory / f'orientation-{name}-corrected.pdf') as unchanged:
            assert len(source) == len(unchanged) == len(reasons)
            if name == 'controls': assert [p.rotation for p in source] == [90,270,90,0,0,0,180,0]
            for i, (src,out) in enumerate(zip(source,unchanged)):
                assert src.rotation == out.rotation and src.rect == out.rect
                assert src.get_text() == out.get_text() and src.read_contents() == out.read_contents()
                image = render(src)
                difference(image,render(out),exact=True)
                if name == 'controls' and i in (0,1):
                    assert len(src.get_images(full=True)) == len(out.get_images(full=True)) == 1 and not src.get_text().strip()
                    assert image.getextrema() != ((255,255),(255,255),(255,255))
                    raster_only += 1
                if name == 'controls' and i == 7:
                    assert len(src.get_images(full=True)) == len(out.get_images(full=True)) == 1 and src.get_text().strip()
                    raster_and_text += 1
                if name == 'controls' and i == 2:
                    assert not src.get_text().strip() and not src.get_images(full=True) and image.getextrema() == ((255,255),(255,255),(255,255))
                if name == 'extra-controls' and i == 1:
                    assert src.get_text().strip() and b'3 Tr' in src.read_contents() and image.getextrema() == ((255,255),(255,255),(255,255))
                    declared_invisible += 1
                abstentions += 1
    return {'supported_synthetic_pages':support,'already_upright_noop':already_upright,'nonzero_reviewed_corrections':corrected_nonzero,'exact_corrected_reference_renders':support,'exact_unchanged_control_renders':abstentions,'image_only_abstentions':raster_only,'image_and_text_abstentions':raster_and_text,'explicit_invisible_text_abstentions':declared_invisible,'metadata_deltas':expected['metadata'][1],'content_deltas':expected['content'][1],'no_ocr_or_general_accuracy_claim':True}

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
    result['supported_text_direction'] = verify_orientation_suggestions(directory)
    return result


if __name__ == '__main__':
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('receipts', type=Path)
    print(json.dumps(verify(parser.parse_args().receipts), indent=2))
