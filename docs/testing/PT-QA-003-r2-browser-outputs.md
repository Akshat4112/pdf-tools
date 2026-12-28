# R2 output matrix: Crop, Resize and Image Watermark

This is a scoped regression matrix for [#187](https://github.com/Akshat4112/pdf-tools/issues/187).
The regular compatibility smoke does not exercise these three output paths.
The matrix reuses the synthetic fixtures and the local built Pages artifact.
Use Firefox and WebKit as automated engine evidence, not as physical-device,
native Safari, assistive-technology, or full R2 release evidence.

## Reproduce

On a supported Linux host with Python available, install Playwright's browser
dependencies and run from the repository root:

```sh
python3 -m pip install pymupdf==1.28.0
cd app
npm ci
npx playwright install --with-deps firefox webkit
npm run build
npx playwright test --config playwright.r2-outputs.config.ts
```

The config runs 11 cases per engine. Successful binary cases use the actual
Download action, then reopen the saved PDF in PyMuPDF. No uploaded fixtures,
traces, or screenshots are needed. The image watermark audit continues to
check local-only network and storage behavior; it excludes only the exact
browser-originated WebKit advisory for an allowlisted local app entrypoint.

| Workflow | Message or guard | Independent output check |
| --- | --- | --- |
| Crop selected pages | “Cropping is not redaction”; invalid margin and page-range errors disable the action. | Rotated/offset view matches the source pixels inside the new crop, and the untouched page matches. Restoring the original crop reveals the synthetic marker. |
| Crop unsupported input | Signature indicator or over 300 pages. | No Download action. The over-limit sample also has no PDF preview. |
| Resize, margins or blank page | Keep-size mode explains when the page cannot fit and does not offer a download. | Fit mode scales as previewed; margins preserve scale and do not reveal hidden edges; the blank page has the requested position and size. |
| Resize unsupported input | Annotated-page resize or signature indicator. | No Download action for the refused operation. |
| Image Watermark | An image covers content but does not redact it; the stamp applies only to selected pages. | Real PNG stamp download preserves geometry and original text, leaves the unselected page unchanged, and verifies placement, opacity and the transparent strip. The EXIF JPEG case verifies the downloaded bytes in both engines and the rendered preview in Firefox. |
| Image Watermark unsupported input | Digital signature indicator. | No Download action. |

## Open WebKit image-preview colors

On a local build of `936b0ed`, headless Linux WebKit 26.0 sometimes reported
the image preview ready while the canvas sample remained white. For the EXIF
JPEG, screenshots and canvas readback both showed the blank preview in two
of three attempts. A later PNG case also missed the expected opacity stripe.
The independent reader found correctly rendered image pixels in the files
downloaded on the tested paths, including the three JPEG screenshot attempts.
The normal matrix still requires readiness, download integrity and the PNG
privacy/reset checks in WebKit. It does not claim a visual pass for these
two unresolved cells, or run native Safari or physical-device checks.

To repeat the visual assertions without changing the app:

```sh
# From app/, after building and installing the prerequisites above.
PDF_TOOLS_WEBKIT_IMAGE_STAMP_PREVIEW_PROBE=1 npx playwright test \
  --config playwright.r2-outputs.config.ts --project=webkit-desktop-compat \
  imageStamp.spec.ts --grep 'same local verified copy|EXIF orientation' --repeat-each=3
```

Record what the canvas visibly showed and what the independent download reader
showed separately. An intermittent passing run does not close the gap.

A separate local lifecycle probe sampled before page cleanup, immediately after
cleanup, after document destruction, and on the next animation frame. Linux
WebKit omitted the PNG stamp colors in one of five runs even though source
text was still present and a canvas draw of a nonempty ImageBitmap had been
recorded. It also omitted source text on the unstamped control in four of
five runs. The sampled pixels were already missing before cleanup; the four
sampling stages agreed. Firefox's samples were present in all five runs per
fixture. The independent downloads passed. This does not isolate a cause and
does not reproduce native Safari. The opt-in check includes the unstamped
text control. A later uninstrumented rerun passed, so it remains opt-in for
Linux WebKit. When native Safari is available, check selected and unselected
pages in the same session and reopen the saved PDF in a separate reader.

Signature fixtures contain structural indicators, not verified cryptographic
signatures. The matrix does not cover all editor, form, annotation, font or
signature combinations; it is not the final #187 sign-off.

## Current-main reconciliation candidate (December 28)

The older drafts #416 (readback-only form verifier), #449 (image-watermark
preview), and #463 (page-number/text-watermark preview) were checked against
main `83628e308f60316338d44ab9a5e3bfe232feded6`. Their refreshed branch heads
are each 213 commits behind that main and their narrow patches are **not**
already present. Reapply just the reviewed changes together on this base;
no old branch contents are substituted for current files. Compression #450
is independent.

The readback hint is restricted to the dedicated flatten verifier and the
explicit image/text overlay preview callers. The exact pixel verification,
geometry, refusal, cancellation, and cleanup paths remain unchanged.
The overlay test independently reopens the browser-downloaded PDF with
the same readback context, uses the text stream reader without an iterator,
and continues to compare the preview's exact pixels. A separate opt-in
PyMuPDF 1.28.0 check reads the actual numbered/German-watermarked downloads
and compares geometry, extracted text and unchanged-page pixels with the
synthetic source. Loopback-only test requests additionally reject
other ports, query strings, non-GET requests and request bodies.

The candidate enables the existing Linux WebKit image-preview pixel checks
in the normal compatibility workflow and adds a focused
`playwright.r2-review.config.ts` matrix. Its 15 cases (five in each of
Chromium, Firefox and Linux WebKit) cover edited/flattened forms, unsupported
mixed-input refusal, existing markup/field preservation, rotated page
numbers and German text-watermark output. Inputs remain generated synthetic
fixtures and outputs stay in the test runner; no document artifacts are
uploaded. The independent-reader check requires the existing pinned Python
environment and is enabled in the compatibility workflow. Existing R1
browser-only overlay assertions run unchanged outside that environment.

Local E2E typecheck, production build with 50-page locale gate and eight
focused flattening units passed. A first build ran out of shared environment
memory and was rerun successfully under bounded heap. The local browser
run could not start: the system Chromium launcher lacks its native executable
and the pinned Playwright browser download was denied by the environment
(HTTP 403). No browser performance or output success is claimed for this
candidate before exact hosted evidence. Historical draft results remain
historical. Native Safari/iOS, physical Android, broad R2 acceptance and
production deployment are still open. Keep all older drafts open until
the combined current-main candidate and native acceptance have been
reviewed; there is no automatic closure or merge.
