# PT-OPS-003 — Advanced-release dependency and capacity review

This policy records the reference measurements for [#206](https://github.com/Akshat4112/pdf-tools/issues/206) and makes future static footprint and PDF.js distribution checks repeatable. It does **not** release an advanced tool or raise a document quota. The [R3 release gate #204](https://github.com/Akshat4112/pdf-tools/issues/204), its QA dependency #203, and physical-device acceptance remain separate.

## 2026-12-23 reference: current main

Commit `cb98380360c39820d626d203d6d38ee0586b8116`, lockfile SHA-256 `7ad2b1c5e96306ec7e7eaf180272158038cf19058c33582ff703f473efcfc6cb`. This is a rebuild of reviewed source with the locked installed versions, not a byte claim about a new deployment.

### Engine maintenance, license, and advisory review

The exact runtime pins and SPDX declarations are taken from the lockfile. Latest published versions and registry modification dates were queried separately on December 23 with `npm view <package> version time.modified repository.url license --json`; all seven runtime packages and Vite returned the same **declared** license as their respective pin. The modification date is registry metadata, not necessarily a release date or evidence of source-code maintenance.

| Package | Locked version | Registry latest | Declared license | Decision / next qualification |
| --- | ---: | ---: | --- | --- |
| [pdfjs-dist](https://www.npmjs.com/package/pdfjs-dist) | 6.4.299 | 6.5.438 | Apache-2.0 | Separate upgrade review: compare worker, CMaps, fonts, WASM and ICC copies; render/readback on all browsers and physical Safari. |
| [pdf-lib](https://www.npmjs.com/package/pdf-lib) | 1.17.1 | 1.17.1 | MIT | Dormant published pin, still used under the ADR's tested-corpus condition; reassess maintained alternatives if a defect cannot be fixed. |
| [@pdf-lib/fontkit](https://www.npmjs.com/package/@pdf-lib/fontkit) | 1.1.1 | 1.1.1 | MIT | Dormant published pin; keep use restricted to the bundled trusted font and exercise overlay glyph/output checks. |
| [@zip.js/zip.js](https://www.npmjs.com/package/@zip.js/zip.js) | 2.23.0 | 2.28.1 | BSD-3-Clause | New releases; qualify separately with archive readback, file count/byte quotas, repeated downloads and cancellation. |
| [fflate](https://www.npmjs.com/package/fflate) | 0.8.3 | 0.8.4 | MIT | Qualify separately, especially bounded decompression and best-effort compression readback. |
| [react](https://www.npmjs.com/package/react) / [react-dom](https://www.npmjs.com/package/react-dom) | 19.2.8 | 19.3.1 | MIT | Upgrade together only after browser and startup regression review. |
| [vite](https://www.npmjs.com/package/vite) (build only) | 8.3.7 | 8.4.5 | MIT | Keep full-graph audit, review separately and rebuild both target bases. |

No new dependency is introduced. Latest does not mean safe or compatible. Follow [PT-PD-006](../architecture/PT-PD-006-dependency-decisions.md) for engine selection and [PT-SEC-003](../security/PT-SEC-003-supply-chain.md) for provenance, permissions, SPDX exceptions and notices. No license approval expands here. A lockfile inventory and copied notice check are technical evidence, not a comprehensive third-party license or source audit.

- The December 23 full and production-only local npm audit queries (`npm 11.21.3`, JSON, exact lock) each reported zero known advisories. On the exact main head, [hosted checks, app job](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263547/job/158948667882) separately passed both audits and the integrity/license self-test (125 locked packages). Re-run at release time; vulnerability databases change.
- Current public tools use the existing PDF.js/pdf-lib/zip.js/fflate stack. OCR, encryption and redaction prototypes do not authorize a shipped engine or route. An advanced dependency needs its own qualification including its binary/model assets, new license obligations, size and local-data behavior.
- Both fresh clean builds included the generated license inventory and 14 other notice/license files. The new report checks exact membership/bytes of the four PDF.js support directories, legacy worker, full worker license, installed/locked PDF.js version and public license pointer. It records SHA-256 of detected notice files. Review full bundled notices independently when changing a dependency; it is not legal coverage of every imported module.

### Asset footprint and transfer budget

Local builds with Node 24.24.0 and npm 11.21.3, `npm run build` and `PDF_TOOLS_CUSTOM_DOMAIN=1 npm run build`. The table contains raw file bytes and a simulated independent gzip of each file, **not** browser transfer bytes or a compressed ZIP artifact. The complete distribution includes the Vite manifest but precedes generation of the release receipt. Both builds had 50 HTML routes and nine German routes.

| Asset | Legacy project base, raw / simulated gzip bytes | Dedicated domain, raw / simulated gzip bytes |
| --- | ---: | ---: |
| Entire dist | 9,475,533 / 4,162,299 (460 files) | 9,445,658 / 4,161,364 (461 files) |
| Initial static JS (seven files, no lazy import) | 257,401 / 81,218 | 257,187 / 81,117 |
| Initial static CSS | 44,864 / 9,205 | 44,864 / 9,205 |
| PDF.js CMaps | 1,167,747 / 982,956 (169 files) | same |
| PDF.js standard fonts + notice files | 798,046 / 548,958 (16 files) | same |
| PDF.js WASM + notice files | 1,543,489 / 550,491 (13 files) | same |
| PDF.js ICC + notice | 15,017 / 10,426 (2 files) | same |
| Legacy PDF.js worker | 1,321,307 / 393,030 | same |
| Complete worker license | 10,174 / 3,540 | same |

The PDF.js groups match the 2026-12-14 [asset inventory comment](https://github.com/Akshat4112/pdf-tools/issues/206#issuecomment-7714582417) in raw bytes; gzip results vary with implementation/settings. The current [startup gate](../../scripts/compare_startup.mjs) sets raw/gzip ceilings of JS 283,048/88,000 bytes and CSS 45,000/10,000 bytes. Both static closures fit these ceilings, but raw CSS has just **136 bytes** of headroom. Do not silently relax the gate for new UI or engines. Keep costly assets behind the relevant tool/action boundary. Controlled startup timing and browser request assertions still require the existing performance workflow, not this report.

The [December 10 transfer sample](https://github.com/Akshat4112/pdf-tools/issues/206#issuecomment-7597986549) measured loopback gzip responses from synthetic files; preserve that distinct historical baseline (empty Catalog 95,101 B; Reader first action 605,451 B forced cold; Compress image-only first action 1,292,642 B forced cold, 899,612 B cacheable). These numbers are not current production transfer or actual mobile radio data. Re-measure cold and cacheable first use for any new engine on the exact candidate. Calculate a monthly traffic model using expected cache misses and transferred bytes per action, not the whole dist per visit. There is no verified monthly traffic or bandwidth measurement here.

[Current GitHub Pages limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) checked December 23: published site maximum 1 GB, monthly bandwidth soft limit 100 GB, a ten-minute deployment timeout. The soft hourly build limit excludes custom Actions builds. The static footprint is below 1% of the site-size limit, but bandwidth must be monitored and budgeted independently. Do not add analytics, document telemetry, external caches or a paid/cloud processing mode to obtain those measurements. The dedicated-domain build has a separate origin from the portfolio; both deploy targets still require verification.

### Browser capacity contract

Use the narrowest applicable source limit and check public help/limitations and any localized workflow copy for parity. Limits are supported input/work bounds, not a guarantee of success on any device.

| Workflow | Current source bounds |
| --- | --- |
| Common PDF workflows | 50 MiB per input and 300 PDF pages; output and aggregate limits can be stricter. `app/src/registry.ts` |
| Images to PDF | 300 images, 50 MiB aggregate input, 16M pixels/image and 25.6M total pixels. `app/src/engines/imageMetadata.ts` |
| PDF to JPG/PNG | 8,192 px per side, 16M pixels/image and 50 MiB encoded-output total. `app/src/tools/pdfImagePlan.ts` |
| Compression (Preserve / image-only) | 50 MiB input, 300 / 60 pages; raster path 8,192 px per side, 16M pixels/page, 100M total pixels and 50 MiB encoded images before PDF packaging. `app/src/tools/compressFlow.ts` |
| Compare PDFs | 25 MiB, 40 pages per input, preview edge up to 1,200 px. `app/src/tools/compareFlow.ts` |
| Embedded JPEG extraction | 300 pages, 300 unique objects, 64M decoded pixels across checks, 25 MiB JPEG output, 26 MiB ZIP. `app/src/engines/embeddedJpeg.ts` |
| AcroForm flatten verification | At most 20 visually checked marked pages, verifier cap 1M pixels. `app/src/engines/flattenAcroForm.ts` |
| Render/job internals | 96/150/200 DPI, initial held-bitmap model and 30 s default soft job timeout; cooperative cancellation suppresses stale results but is not a browser memory guarantee. See `registry.ts`, `jobs/orchestrator.ts`, `engines/pdfjs.ts`. |

Thumbnail backing is bounded by the current grouped/viewport implementation, not a claim that the old 60-thumbnail registry constant implements an LRU. The exact [main CI run](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263547/job/158948667882) logged 8 mounted controls, 6 peak active canvases and 2,332,800 estimated RGBA bytes for the 300-page synthetic case, in Chromium desktop and emulated mobile. [PT-IMP-006](../testing/PT-IMP-006-thumbnail-bounds.md) describes the methodology and limitations. Actual memory includes allocations beyond the estimated canvas backing.

## Repeat before each advanced release

1. Record the base commit and candidate head, lock digest, installed/published engine versions, upstream release/security notes and license review. Re-run both npm audits; no blanket exemptions. If an upgrade is needed, qualify one narrow change in its own PR.
2. Build both deploy targets after the supply-chain gate. Run the new static capacity/notice report in CI and compare initial/static and lazy inventory deltas to the approved reference; the existing startup comparator remains the authoritative byte and timing gate. Larger binaries/models must be inventoried and lazy; verify notices and permissions. Do not widen a hard budget just to ship.
3. Re-run the complete synthetic corpus with both independent readers, app/lint/typechecks, browser output/regression/compatibility, privacy and production canary on the exact release candidate. Asset and package inventory tests cannot substitute for them.
4. Record cold and cacheable transfer per workflow, load-to-ready, cancellation/retry/reset, and output reopen on representative physical Android and iPhone Safari (OS/browser, device class, candidate SHA, synthetic fixture, test time, result). Test allowed-size and refused over-limit files, substantial page counts, a representative scan and repeated operations. Observe whether the OS/browser kills or slows the page; record measurement method and limitations. Do not present an emulated run or heap counter as native peak-memory evidence. Tighten/keep limits rather than silently accepting destructive outputs or crashes. Keep all synthetic downloads local; no new user-file telemetry.
5. For each new capability, record approved scope and failure/refusal behavior, limits, independent validation, and support copy. Keep unsupported features hidden until #203/#204, native acceptance, dependency policy and exact production canary have passed. If an engine or device cannot be qualified, document why and leave that capability gated. Recheck the live artifact's receipt and actual asset/notice URLs; record cache behavior and rollback SHA.

### Commands and evidence

```sh
cd app
npm ci
node ../scripts/check_supply_chain.mjs --self-test --write-notices
npm audit --audit-level=high
npm audit --omit=dev --audit-level=high
node --test ../scripts/test_report_release_capacity.mjs
npm run build
node ../scripts/report_release_capacity.mjs dist /tmp/capacity-legacy.json
PDF_TOOLS_CUSTOM_DOMAIN=1 npm run build
node ../scripts/report_release_capacity.mjs dist /tmp/capacity-domain.json
PDF_TOOLS_CUSTOM_DOMAIN=1 node ../scripts/verify-custom-domain.mjs dist
# Also run the existing workflows for startup, browser outputs, compatibility, corpus and production.
```

The report logs static JSON only, never opens a document or launches a browser. It fails on missing/extra/tampered PDF.js assets, wrong installed version, missing license pointer or a broken static manifest. Its five isolated tests cover the deduplicated static closure, correctly segregated lazy assets, copy/notice failures and escaping paths. The two existing build jobs run the report without overriding prior gates; generated reports stay outside the package.

Reference checks at `cb983803`:
- Local 554/554 unit tests (74 files), license gate, both builds, exact custom-domain verifier and privacy source guard passed. Local Node report tests pass; no native browser run locally.
- [Hosted app/custom-domain/corpus checks](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263547) passed: 667 browser regressions, 28 image-engine checks, 16 input fixtures verified by PyMuPDF and qpdf (including both readers rejecting the two bad fixtures), and fixture structural reproducibility. Local two-reader rerun was unavailable (qpdf binary absent); the hosted exact-head evidence remains the corpus authority.
- [Hosted compatibility](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263613) and [Pages release](https://github.com/Akshat4112/pdf-tools/actions/runs/51438263555) passed. This is not the next advanced candidate nor native R3 sign-off.

**Remaining #206 acceptance:** evidence above is for current main, and the static/notice check is reusable. The actual R3 release decision (#203/#204), refreshed release-specific review, first-use physical-device resource measurements and native acceptance remain open. No new release, quota increase or issue closure follows from the reference audit alone.
