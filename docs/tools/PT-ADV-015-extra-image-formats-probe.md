# PT-ADV-015: additional image inputs (historical isolated prototype)

This records the isolated qualification before proposed workspace integration. See the [separate static WebP workspace candidate](PT-ADV-015-static-webp-workspace.md) for the narrow opt-in proposal; the ordinary JPG/PNG picker and broader-format deferrals remain unchanged.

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

## Bounded static WebP candidate (separate local check)

The candidate checks source bytes before native decoding and is not imported
by the live app. Its conservative **qualification limits**, not advertised
product limits, are 12 WebPs, 8 MiB each, 16 MiB encoded total, 4,096 pixels on
either side, 4 million pixels per image, 8 million pixels in total, and 36 MiB
total normalized PNGs. File sizes are checked before reading, RIFF length,
chunk sizes, padding, frame count and dimensions before decoding, and decoded
dimensions before giving the canvas pixels. Only a small static VP8/VP8L
profile is admitted. Animation, ICC/EXIF/XMP, unknown chunks and ambiguous
containers are refused; convert to a static PNG before retrying. This is not a
full entropy-stream validator, and it does not promise source-byte preservation.
Normalization is sequential, preserves alpha in the PNG, and closes the bitmap
and clears each canvas. Native bitmap/PNG work already underway cannot be
forced to stop; on cancellation its result is discarded and subsequent images
are not decoded. No partial batch is returned.

The opt-in test injects the unshipped candidate module into a local build and
hands its PNGs to the existing public Images-to-PDF workflow. It tests lossless
and lossy WebP with opaque and transparent pixels, checks animation and EXIF
refusal before decode, interrupts a pending decode, and checks for unexpected
requests. The actual downloaded PDFs are read independently. The local browser
matrix is not physical-device acceptance, a support advertisement, or a route
change. Before any release, complete #185, verify native Safari/Android and
memory behavior with representative images, decide EXIF/ICC and mixed-batch
policy, scope the picker/locale and product copy, and test the actual integrated
picker and reset/cancellation. BMP, GIF, TIFF and HEIC remain separate.

```sh
python3 scripts/check-static-webp-candidate.py generate /tmp/webp-input
export PDF_TOOLS_WEBP_CANDIDATE_DIR=/tmp/webp-input
(cd app && npm run build && npx playwright install chromium firefox webkit && \
  npx playwright test -c playwright.webp-candidate.config.ts --output /tmp/webp-output)
python3 scripts/check-static-webp-candidate.py verify /tmp/webp-output
```

The opt-in suite also hands off one test-only mixed sequence: an unchanged JPEG,
a static WebP normalized to PNG, then an unchanged PNG. It verifies source order
and preserves the ordinary inputs byte-for-byte before using the existing
Images-to-PDF workflow. A late animated WebP causes the mixed preparation to
refuse the whole batch before any WebP native decode; the ordinary picker is not
changed. The valid retry downloads a three-page PDF, checked independently for
three distinct page sizes, the image order, pixel colors and the WebP alpha
background. This is not a public mixed-input admission policy, a native device
pass, or a change to the Formats or Limits claims.

### Refresh qualification

The opt-in test server now follows the actual build's configured base path;
dedicated-domain and original GitHub Pages builds remain isolated from the
public route registry. The local test route permits only the explicitly
injected module, selected workspace, and packaged asset files. The stricter
VP8 header guard rejects non-displayed frames and zero/oversized first
partitions; inconsistent Blob lengths, malformed chunk lengths and read
failures are refused without native decode. Synthetic encoder tests check
combined PNG byte ceilings, cancellation after encoding, bitmap disposal and
canvas reset. The browser test additionally confirms that malformed data
never reaches native decoding and a direct WebP input remains refused by the
public picker. No qualification cap has been widened.

BMP/GIF/TIFF are not admitted by this candidate; BMP needs its own validated
layout parser and budgets, GIF needs an independent bounded frame policy,
and TIFF needs a validated multipage decoder/selection UI. HEIC is untested
and separately gated. No support announcements or runtime picker changes.
