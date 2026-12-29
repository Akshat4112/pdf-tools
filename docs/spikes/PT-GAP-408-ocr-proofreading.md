# PT-GAP-408 — Local OCR token proofreading and region review feasibility

**Research only.** Existing OCR remains unshipped. PT-SP-005 proved an isolated synthetic text layer and separate OCR work covers baseline recognition/source and output verification. This focused prototype is not a browser workspace, not a document upload, not a full OCR engine and not an implementation of arbitrary region recognition, OCR redaction or searchable-PDF publication. Keep #408 open until the baseline OCR is qualified and a real local workspace/export is independently accepted.

## Scope and evidence

- `spike/pt-adv-002/ocr-proofread.mjs`: freezes exact caller-supplied source-byte and OCR-run SHA-256, ordered page/line/word tokens, raster dimensions, source boxes and selected review regions. Stable token IDs are based on page/line/word order. Maximum two selected pages, 1.25 MP per page, 4096 words/page, 32 regions, 128 UTF-16 units/token. No inferred text, corrections, reflow, automatic confidence threshold or unreviewed output assurance.
- A review region is a rectangle in the exact OCR raster's upper-left pixel coordinate system. It selects only complete word boxes; partial overlaps, empty or overlapping selections, out-of-bounds/ambiguous targets fail. It does not crop, rerun OCR, remove visual content or make an area confidential. The plan binds exact region, OCR order and geometry to a digest. Actual source/OCR-run digest verification remains the caller's duty; a digest alone is not proof of correct OCR.
- Each selected token requires an explicit `keep` or `replace` decision with exact original text. The caller must explicitly confirm the exact frozen plan/source/run. Replacement is one nonempty NFC token with no whitespace/control characters. Inserts, deletes, word split/merge, arbitrary layout changes, multi-token replacement, script actions and inferred ordering are excluded. Word geometry stays exact, corrected token confidence becomes unknown; unchanged selected and unselected words remain unchanged. Scores are not probabilities. All unreviewed tokens remain in the output (clearly counted), never implicitly certified.
- Export returns a new local TXT Blob through the existing text export packager, corrected token records and a receipt with selected/changed/unreviewed counts plus corrected-page and receipt digests. TXT is a disclosed **reconstruction** from ordered tokens (spaces between words, newlines between lines, page labels for multipage); it is not raw OCR text or preserved typography. Corrected geometry is retained for a future verified layer writer; the helper does not write a PDF or send anything over a network.
- `spike/pt-sp-005/ocr-proofread-layer.test.mjs` uses only an invented raster source with visible “INVOICE 125” and deliberately simulated misrecognition “INVO1CE”. It provides one explicit correction, retains the second unreviewed token, and verifies the TXT output. A separate bounded test writer uses the existing raster-word matrix, embedded font coverage and invisible rendering mode. Independent Poppler extraction returns the corrected “INVOICE 125”, both word positions are within 3 pt of the frozen boxes, and the before/after raster digest is identical. Original source bytes remain unchanged; text layer is tested only on this deliberately upright synthetic fixture. It does **not** show actual OCR recognition accuracy or an arbitrary PDF output is safe.

## Reproduce

From the repository root:

```sh
node --test spike/pt-adv-002/ocr-proofread.test.mjs
cd spike/pt-sp-005
npm ci --ignore-scripts
cd ../..
node --test spike/pt-sp-005/ocr-proofread-layer.test.mjs
```

The second test needs the existing pinned Node spike dependencies and Poppler tools (`pdftotext`, `pdftoppm`); the first uses only built-in Node and the local TXT packager. Actual local run on Node 24.24.0, installed Poppler 25.03.0 text / 26.05.0 raster: 6/6 tests passed (5 pure review checks plus 1 independent layer fixture). The generated PDFs live in a temporary directory removed after testing; no actual document is supplied, stored in the repository or published.

## Integration gates

The next local-only OCR workspace may carry the opaque receipt with exact source and OCR-run digests. Independently validate the underlying OCR source and coordinate mapping before applying a correction; reject stale input. Require all output tokens explicitly reviewed before presenting a fully reviewed state; if there are unreviewed tokens, display that count and never present the result as complete factual recognition. A production writer must independently verify glyph coverage, transforms for rotation/crop/scales, preserve source pixels and non-reviewed text, compare actual corrected extraction and word geometry on every supported page, fail closed on mixed existing text, invalid structures, unsupported glyphs/regions and cancellation. No real search-layer download, viewer Find, selection/copy, mobile/native, multilingual accuracy or accessibility claim before those gates. No prototype route, browser worker, model download, or release claim is introduced.
