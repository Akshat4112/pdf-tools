# PT-QA-002 — Browser, accessibility, performance and device verification

Status: **Automated compatibility in progress; manual support sign-off pending.** This is a release gate, not a claim that every browser or device has already been tested.

## Evidence and boundaries

- `app/e2e/compatibility.spec.ts` tests keyboard shortcut/focus, language switching, functional merge-download/readback/reset, 50 MiB size rejection, and isolation between two tabs on synthetic documents.
- The automated two-tab cancellation probe pauses the real PDF worker in one tab with 300 synthetic pages, cancels that job, verifies an independent two-page download in the other tab, and retries the first tab with full page-count and boundary readback. This is a page-budget regression, not 50 MiB or low-memory device sign-off.
- `app/playwright.compat.config.ts` runs the same test against installed Chromium, Firefox, and WebKit on Linux, plus Pixel 7 (Chromium) and iPhone 13 (WebKit) *emulation*. These emulations use desktop-class browser binaries, not Android Chrome or iOS Safari.
- `.github/workflows/compatibility.yml` runs on exact PR/push commits. It must be green *alongside*, not instead of, the existing full R1 Chromium matrix and the independent-output QA suite.
- Existing R1 checks cover 14 shipped tools, processing cancellation, failure recovery, quotas, responsive 320/390/768/1440 layouts, contrast, reduced motion, local data/network/storage audit, keyboard, and synthetic downloads. Cite the exact commit/run before declaring support.
- CSS `zoom: 2` in the automated test is a 200% layout probe, **not a replacement** for using the browser's 200% zoom control.
- No user PDFs, sensitive sample files, screenshots of document content, traces, test downloads, or raw document data are uploaded by this compatibility workflow.

## Browser/device support evidence matrix

| Target | Automated evidence | Manual evidence | Release claim |
| --- | --- | --- | --- |
| Chromium on Linux (desktop) | Full R1 suite + compatibility smoke | Keyboard/zoom/real-device still required | Not yet signed off |
| Firefox on Linux (desktop) | PT-QA-002 compatibility smoke | Manual Firefox/zoom/AT pending | Not yet signed off |
| WebKit on Linux (desktop) | PT-QA-002 compatibility smoke | **macOS Safari** pending | Cannot call this Safari tested |
| Android-style viewport/touch | Pixel 7 emulation smoke | **Physical Android + Chrome** pending | Not Android certified |
| iPhone-style viewport/touch | iPhone 13 WebKit emulation smoke | **Physical iPhone + Safari** pending | Not iOS certified |
| Edge on Windows | Chromium similarities only | **Windows Edge** pending | Not Edge tested |
| High-resolution/large PDFs | Existing synthetic 30/60-page corpus and declared 50 MiB/300-page limits | Memory/timeout on lower-RAM devices pending | No universal no-crash claim |

## Required human checklist before Done / PT-REL-001

Record dated browser/OS/device version, display and DPR, language, tested URL and commit, result, observable memory/CPU limits, and reproducible issue IDs. Use synthetic PDFs only; never attach personal documents to public issues.

1. Real Chrome and Edge on current Windows, Firefox on Windows or Linux, Safari on macOS, Safari on iPhone, and Chrome on physical Android. Explicitly mark **not tested** where devices are unavailable.
2. Keyboard-only flow: focus order, menu, tool cards, file picker, reorder arrows, page range, preview, cancel, result download and reset. Verify meaningful live statuses with NVDA/VoiceOver where available.
3. 200% browser zoom, 320 CSS px, landscape device rotation, visible focus, minimum 44 px targets, dark/light mode, reduced motion, touch scrolling and no horizontal clipping.
4. Synthetic representative PDF and image workflows: valid output readback, incorrect/encrypted/over-limit inputs, cancellation during a long job, restart/retry, two-tab isolation, no upload/network anomalies.
5. Exercise worst published quotas (50 MiB per file and 300 pages where supported) **without promising support for every file structure**; capture responsiveness, failures, memory pressure and recovery. Publish conservative, measured browser support and limitations.
6. Compare any failures with `docs/testing/PT-QA-001-independent-output-matrix.md` and the privacy audit. No claim of automatic secure memory erasure. Record known limitations and fixes before promoting task to Done.


### Focused native desktop pass: populated Images to PDF (EN and DE)

1. Record OS, browser and screen-reader versions; record deployment commit from the [release receipt](https://akshat4112.github.io/pdf-tools/release-canary.json).
2. In Safari + VoiceOver or Edge/Firefox + NVDA, set **browser page zoom to 200%**, not OS magnification or CSS zoom. Check [English](https://akshat4112.github.io/pdf-tools/images-to-pdf/) and [German](https://akshat4112.github.io/pdf-tools/de/images-to-pdf/) with the public [landscape](https://akshat4112.github.io/pdf-tools/examples/landscape.png) and [portrait](https://akshat4112.github.io/pdf-tools/examples/portrait.png) PNGs. No personal files.
3. With the keyboard, choose both images, reorder once, then restore landscape first. Blank the margin field and record whether the localized error is spoken without moving focus; restore 0 and confirm Create becomes available. Select Original size, 96 DPI, Fit.
4. Activate Create by keyboard. Record whether the result heading is announced and focus is visible. Tab to Download; confirm it is not clipped or covered. Save and reopen the output: two pages, 480 × 300 then 300 × 480 points, with all four colored corners retained. Activate Start over; verify keyboard navigation returns to the picker area.
5. Separately test reflow with a **measured 320 CSS-pixel viewport**, not as a substitute for 200% browser zoom. Check horizontal clipping in selection, error, and result states. Record each row separately as pass, fail or not run; neither one representative workflow nor a browser accessibility tree is native screen-reader sign-off.

On the December 9 Pages deployment (`936b0ed6`), Chrome on Linux at default zoom verified keyboard reorder and recovery, localized alert semantics, result focus, visible next-Tab Download and return to the picker area in both languages. Poppler independently read the actual downloaded PDFs and confirmed both expected page sizes. No native screen reader, physical device, or browser zoom result is claimed by this check.

Run locally after building:

```sh
cd app
npm ci
npm run build
npx playwright install --with-deps chromium firefox webkit
npx playwright test --config playwright.compat.config.ts --max-failures=1
```

**Gate:** green cross-browser CI and linked exact-head R1 checks, then real-device/browser/assistive-tech matrix and written support policy. Keep PT-QA-002 in Review until both automated and manual evidence exist. PT-REL-001 and PT-TRUST-002 remain dependent.


## 2026-12-28 — Dedicated-domain exact-release readback (R1 stabilization)

The deployed [release receipt](https://mypdfplace.de/release-canary.json) reported `83628e308f60316338d44ab9a5e3bfe232feded6` after the supplemental browser checks. The main head at check start and exact hosted push/deploy runs match this commit. A subsequent direct public HTTP probe independently checked raw HTML SHA-256 for eight routes (home, Merge, Reader, Help, Privacy, Limitations, Trust and the Combine guide) against the release receipt: 8/8 matched, sitemap SHA-256 matched, and receipt bytes were identical before/after that HTTP probe. This anchors the targeted sources to the release, but is not a full new 50-route crawl or proof of browser-cache bytes. This is bounded evidence, not a declaration of full browser support.

| Target | Exact evidence now available | Remaining acceptance |
| --- | --- | --- |
| Chromium Linux desktop | [Compatibility](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526150) green; [checks](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156) desktop suite 436 pass, 10 skip; fresh signed-out cloud Chrome production Merge/Reader workflow below | Browser-native 200% zoom, complete keyboard traversal/AT, physical-device memory limits |
| Firefox Linux | Same compatibility run; 62 pass / 3 skip of 65 across five configured profiles | Native desktop manual Firefox, zoom and AT |
| Linux WebKit | Same compatibility and R2 output run (36 pass); prior artifact replay | Native macOS Safari still not established by this evidence |
| Pixel 7 Chromium emulation | Same compatibility run; R1 mobile suite 437 pass, 9 skip | Physical Android Chrome file picker/download/reopen, device memory/touch |
| iPhone 13 Linux WebKit emulation | Same compatibility run | Native iOS Safari/iPhone Files app and memory/touch |
| Windows Edge | No direct evidence in this supplemental check | Actual Edge on Windows + NVDA and browser zoom |
| Quotas/cancellation/multi-tab | Historical scoped synthetic two-tab, cancellation and limit checks; hosted compatibility/recovery gates green | Low-memory native hardware and worst-case quota structures remain unknown; no universal no-crash claim |

Additional exact-head evidence: dedicated-domain build/browser smoke (28 and 66 passing checks), two-reader fixture corpus job, and [Pages deploy](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213) green. Its deployed privacy job reported 26 tests plus a 1-test supplement passing; exact production canary verified 50 route documents and six downloaded workflows. These counts describe the existing hosted runs, not newly executed suites.

### Supplemental live Merge/Reader check

- Fresh signed-out cloud Chrome browser at `https://mypdfplace.de/`; actual desktop viewport 1363 × 936 CSS px and DPR 1 measured on Trust. Used only the site's public [synthetic PDF cover and appendix](https://mypdfplace.de/guides/combine-pdfs-in-order/). Both downloaded successfully and were then selected locally in Merge (browser-managed temporary filenames have no extension; no real records).
- Activated focused Merge with Enter; focus moved to Processing and then Done/Results. Natural Tab reached the enabled Download control; Enter produced an actual completed download, 1,759 bytes. Opened Privacy by keyboard; Back restored the empty Merge workspace (no file selected; Merge disabled). Reopened the exact downloaded file in Reader and navigated by keyboard. Page count 3, visible text labels `SYNTHETIC_COVER`, `SYNTHETIC_APPENDIX_1`, `SYNTHETIC_APPENDIX_2` in order. Final Next disabled; following Tab reached Zoom in order.
- Independently reopened the downloaded bytes with Poppler: 3 pages, first page 480 × 640 pt, PDF 1.7, exact text labels above on pages 1–3. SHA-256 `982678f8490091622219fa8c46b91d5ce8cddda633bb89946ab00be4b203664b`. This hash identifies this one synthetic export, not a deterministic-output guarantee. Do not retain or attach the sample/download itself.
- Trust desktop page had one H1, one main landmark, document scroll width 1348 CSS px against viewport 1363, canonical `https://mypdfplace.de/trust/`. Enter activated the skip link and moved focus to main. Native browser zoom could not be established: the keyboard zoom shortcut did not alter measured viewport or DPR. No 200% claim, native screen-reader speech, physical mobile/hardware or fresh complete network/storage audit.

PT-QA-002 remains open for all previously listed native-device/AT/zoom and worst-case responsiveness gates. The live single representative workflow does not supersede the automated matrix or independent-output suite.
