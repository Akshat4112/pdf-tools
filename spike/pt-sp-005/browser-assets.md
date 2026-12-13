# PT-ADV-001: browser OCR asset and preprocessing probe

This is a loopback-only experiment, not a feature. It has no upload or document
selector, and nothing in the public app imports it. It renders two synthetic
one-line images in memory; no PDF handling or searchable layer is tested here.

From the repository root, with Node 24 and a Playwright Chromium installed:

```sh
npm ci --prefix app --ignore-scripts --no-audit
npm ci --prefix spike/pt-sp-005 --ignore-scripts --no-audit
cd spike/pt-sp-005
node browser-assets.mjs
```

Set `PDF_TOOLS_CHROMIUM_PATH` to use a local Chromium executable instead of
the default Playwright browser. For the optional WebKit matrix, install the
matching Playwright WebKit build and run
`PDF_TOOLS_OCR_BROWSER=webkit node browser-assets.mjs` from the same directory.
It uses desktop and iPhone-emulated viewports on Playwright WebKit; it does not
test installed Safari or a physical iPhone. The default remains Chromium.
The probe reuses both existing lockfiles.
Dependency installation is separate from the probe. At runtime the test host
serves exact package files on a random loopback port under `/pdf-tools/ocr-proof/`.
The browser aborts unexpected requests; the server only accepts known GETs.
No third-party model fallback is expected or accepted. Each fresh context must
load nothing before the explicit test starts, load no models with the
controller alone, and fetch just its selected language pack when OCR runs.
The test checks that no IndexedDB database or Cache Storage cache remains.

The probe draws a synthetic line sideways and corrects the *known* 90° turn
before converting to grayscale. It admits a maximum of 1,600 pixels per side
and 1.25 million pixels before canvas allocation; the actual fixture uses
220,000 pixels. Three invalid-bound cases are rejected. The four Linux
Chromium cases (desktop and Pixel 7 emulation, English and German separately)
and the four optional WebKit cases must return the exact one-line text,
including umlauts and ß.

Example Chromium 158 first-run response body totals on loopback:
7,032,908 bytes English or 5,413,137 bytes German. The shared controller,
worker and selected core wrapper total 4,080,035 bytes; the compressed model
files account for the difference. These are served file sizes, not CDN
transfer measurements or a browser memory limit. Actual core selection may
differ by browser and architecture. The four Linux WebKit 26.0 cases selected
the SIMD core wrapper rather than the relaxed-SIMD wrapper used by Chromium;
the observed totals were 7,026,613 bytes English and 5,406,842 bytes German.

Do not infer automatic orientation detection, deskew, support for mixed
languages or low-quality scans, redistribution approval, native-device
performance, cancellation, or production readiness. Preserve the existing
R2 release dependency for any public integration.
