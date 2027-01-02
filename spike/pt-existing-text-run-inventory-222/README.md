# Synthetic existing-text run discovery and replacement (#222)

This is a complementary **offline research-only** experiment to [the fixed authored text removal and re-insertion proof](../pt-sp-004/independent-existing-text-gate.md). The latter already verifies real text removal and a deceptive overlay negative, but only accepts exact fixture bytes and a fixed baseline. This probe uses the locally installed pypdf content operator parser and writer to detect and modify one supported existing `Tj` operand (not a cover or overlay). No dependency or production engine is approved by this experiment. It does not duplicate #395 PDF overlay or #412 image/vector editing.

The invented, intentionally narrow profile is a two-page flat PDF with integer 200 × 160 page bounds, no rotation, one unfiltered stream per page with no sharing, one direct resource dictionary with a standard Helvetica Type1 font without extra keys/custom encoding, three ASCII digits at a time, supported upright text operators, and one unfiltered 2 × 2 RGB image. A conservative envelope refuses nearby/overlapping and out-of-bounds objects. Its parser bounds file size, content size, operator and run counts. It excludes custom fonts, scripts, text positioning arrays, complex glyphs, transforms, font reconstruction and line reflow; the underlying general parser is not thereby safe for arbitrary untrusted PDFs.

The `extract` inventory discovers text operands, font resource and size, baseline and operation index binding to exact source SHA-256, page and stream xrefs. `replace` accepts only an unchanged source-bound selection and a different three-digit token. Helvetica digits have the same advance within this admitted font profile. It rewrites that existing operand in a fresh PDF; the source remains unchanged. This is not a user-facing selection or preview UI.

## Reproduce

From this directory with already installed Python 3.12, pypdf 6.21.4, PyMuPDF 1.26.6 and Pillow 13.0.0:

```sh
python probe.py > /tmp/pt-existing-text-run-inventory-222.json
diff -u report.json /tmp/pt-existing-text-run-inventory-222.json
```

Four synthetic positive cases include changed font resource name, re-ordered/repositioned text run with different size, and duplicated old token where the unselected occurrence must remain. Independently using PyMuPDF (not the mutator), the decoded candidate content equals the separately authored reference operator tokens, only one selected operand differs, old operand count decreases by one, and unaffected page/content and image stream bytes remain exact. Text origin/font/size/bbox and unrelated text geometry, page raster equality to reference, confined changed pixels, original image location and unaffected-page pixels agree. A visually pixel-identical white cover and text overlay retains old text in extraction and is refused. Fourteen separate refusal cases include stale selection, unsupported font/glyph, reflow, transforms, shared content and extra operators.

The receipt is an actual repeatable local observation, not a proof of removal from all arbitrary hidden data or redaction. Source/outputs are authored in memory and no PDF binary or real document is committed.

## Remaining gate

Keep #222 open. Production still requires the maintained browser engine and licensing approval under PT-SP-004/PT-REL-004, actual supported font/encoding and general-source review, safe admission/selection/cancellation, representative authorized corpus, user review and browser/native/AT/privacy checks. No change to product runtime, routes, shared registry, dependency lock, release or deployment. Local PyMuPDF is used only as research verification, not a new browser dependency.
