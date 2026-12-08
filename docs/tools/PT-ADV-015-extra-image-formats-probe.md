# PT-ADV-015: additional image inputs (local prototype only)

This is test code, not an available feature. The app still accepts JPG and PNG
for Images to PDF. The opt-in Chromium probe normalizes known synthetic inputs
to PNG outside the app, then separately submits those PNGs to the existing tool.
No route, upload policy, dependency, or public support copy changes.

| Format | Evidence | Candidate policy (not enabled) |
| --- | --- | --- |
| Static lossless WebP | Asymmetric opaque, half-alpha and fully transparent samples survive browser normalization. The exported PDF composites against the tool's white page, verified independently. | Best first candidate. Require a bounded static-WebP header parser that rejects animation and limits dimensions and chunk sizes before browser decode. Test lossy/ICC/EXIF behavior, real browsers/devices and cancellation before widening support. Do not promise source-byte preservation. |
| BMP | Positive-height, padded, uncompressed 24-bit BI_RGB fixtures decode to the expected RGB pixels. A header-and-file-size check rejected valid synthetic examples exceeding decoded-pixel and/or encoded byte limits without sending either to a decoder. | If demand warrants, limit the initial slice to this simple layout. Check integer dimensions, declared size, pixel offset, aligned row stride and caps before decode, with overall image/pixel and working-memory budgets. Other BMP layouts remain unsupported. |
| GIF | Chromium reports one frame for the static fixture. A two-frame color-changing fixture triggers an explicit refusal. | Consider static only if a validated frame count is available before export with strict bounds. Refuse uncertain counts and animation; tell the user to export a still frame to PNG. Do not flatten the first animation frame silently. |
| TIFF | Independent fixture inspection confirmed a single-page file and a two-page file with distinct pixels. The prototype explicitly refuses both before browser decode. | Keep TIFF out until there is an approved bounded decoder and explicit page selection or all-page handling, with page order, alpha, orientation and total-pixel checks. Never silently pick page one. |

BMP guard checks use the app's existing 50 MiB total input and 16 million
per-image decoded-pixel limits, not new release defaults. The synthetic
4,100 × 4,000 BMP (49,200,054 bytes) isolates the pixel limit; a 4,300 × 4,200 BMP
(54,180,054 bytes) exceeds both. A decode on a fixed-size synthetic fixture is
not evidence that arbitrary untrusted inputs are bounded. Production WebP and
GIF would also require before-decode admission checks, aggregate ceilings and
a way to stop or discard slow decoder work. HEIC was not tested.

## Reproduce locally

Pillow is used only to generate fixtures; PyMuPDF independently renders the
resulting downloaded PDF. Neither is an application dependency. Generated
inputs, timing JSON and downloads are local and should not be committed.

```sh
python scripts/extra-image-format-fixtures.py generate probe-input
export PDF_TOOLS_FORMAT_PROBE_DIR="$PWD/probe-input"
(cd app && npm run build && npx playwright test e2e/extraImageFormatProbe.spec.ts --output ../probe-output)
python scripts/extra-image-format-fixtures.py verify probe-output
```

Timings are five browser decodes per fixture on Chromium in a single local
computer, including a mobile-emulated profile. They exclude input transfer and
are not end-to-end timings, phone benchmarks or memory guarantees. Record
performance per engine and device before setting production limits.

One local observation: the 1,536 × 1,024 block-color WebP encoded to 226
bytes (highly compressible synthetic input); median decode was 16.9 ms / 3.0
ms for desktop and mobile-emulated profiles. The 960 × 640 24-bit BMP was
1,843,254 bytes; medians were 8.4 ms / 11.4 ms. Do not compare these profiles
as separate hardware or extrapolate these figures to uploads of photos.
