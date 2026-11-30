# PT-SP-005: Synthetic searchable OCR text-layer feasibility

**Decision:** the PDF.js → Tesseract.js → invisible PDF text pipeline is feasible on this deliberately small, upright English/German corpus. Keep OCR and searchable PDF unavailable in the public application. This is an isolated Node/WASM probe, not browser implementation or feature acceptance.

## Reproduce

Requires Node 24, npm and Poppler's `pdftotext` and `pdftoppm`. The Git checkout must include the existing Latin subset overlay font. From the repository root:

```sh
cd spike/pt-sp-005
npm ci --ignore-scripts
node --check probe.mjs
npm run probe
```

The committed lockfile pins the isolated probe's engines and model packages. Package installation is the only intended download step. The probe uses bundled English and German `best_int` trained data, `cacheMethod: "none"` and the installed WASM core. It does not accept external input. It generates the fixtures itself, writes only synthetic files and the measured JSON report under the ignored `out/` directory, and exits unsuccessfully if any assertion fails. Delete `out/` to remove the results.

## Scope and results

| Check | Evidence from one Linux run (Node 24.22.3, Poppler 25.03.0) |
|---|---|
| PDF raster to image OCR | Two image-only fixture PDFs total, two pages per language; input PDF.js text was empty. Each 500 × 340 pt page rendered at 2× to 1,000 × 680 pixels before OCR. |
| Accuracy and Unicode | All 257 NFC-normalized fixture characters matched OCR (0 edits; whitespace collapsed). PDF.js and independent Poppler read back all synthetic text, including ä, ö, ü and ß. |
| Appearance | Before/after PNG digests matched for each page with PDF.js; independent Poppler PPM digests matched as well. No raster replacement was needed. |
| Text alignment | Compare each Poppler-read word to the OCR box in PDF coordinates, matching horizontal edges and vertical center. Worst difference was 1.960 pt; the probe fails above 3 pt. |
| Resource bounds and measurement | Two pages per input, one 1.25 MP canvas maximum (5,000,000 RGBA bytes; actual 2,720,000 per page), one worker at a time. Canvases are shrunk after use; workers terminate in a finally block. Node process peak RSS including worker threads was 272,168 KiB (266 MiB), 161,736 KiB above the pre-OCR high-water mark; Poppler subprocesses are not included. Measured 2.2 s English and 1.6 s German for two pages each in this run, including verification. This is not a browser limit or memory guarantee. |

The writer transforms OCR's upper-left raster coordinates into PDF's lower-left points. Each word is encoded with the repository's embedded Unicode font and fitted horizontally to its box; PDF text rendering mode 3 keeps it invisible. Programmatic text retrieval and word-box readback show that the generated pages are searchable as text; they do **not** verify viewer UI Find, click/drag selection, copied text or assistive-technology behavior.

## Follow-up gates for any release

Before shipping, validate a self-hosted browser worker/model/font bundle (including supply-chain and asset-size review), real browser Find/selection/copy, mobile memory, cancellation and lifecycle behavior, mixed and degraded scans, reading order, rotation/crop transforms, and coexistence with pre-existing text. This proof covers synthetic upright pages with the same box, clean lines and characters in the font subset. It makes no quality claim for other layouts, languages or scans and changes no runtime dependency or public routes.
