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


## 2026-12-28 refresh: current main, no release authorization

Exact reviewed main `83628e308f60316338d44ab9a5e3bfe232feded6`; app lockfile
blob `7fa81d4e58deedea4f2c5266a42fb14c09c562a1`, same as Dec 23 reference.
The lock contains 125 non-root package entries (including optional platform
packages, not all browser-delivered). All seven runtime dependencies remain
exactly pinned. This is read-only review of the exact source, upstream metadata
and already completed hosted measurements, not a local rebuild/deploy. The
previous disposable local environment is unavailable; no fresh local npm
audit, device run, or package installation occurred.

### Priority defensive dependency decision

A new review of [GHSA-x98h-6g6q-7pp7 / CVE-2026-142183](https://github.com/advisories/GHSA-x98h-6g6q-7pp7)
identified a high-severity availability advisory affecting fflate through
0.8.3. Upstream [release 0.8.4](https://github.com/101arrowz/fflate/releases/tag/v0.8.4)
and [maintainer issue #320](https://github.com/101arrowz/fflate/issues/320)
document the fix. On Dec 28 the public advisory is still unreviewed without
a mapped npm package or structured affected/fixed ranges; its description and
upstream fix are relevant independent of scanner results. The exact Dec 26
hosted full/production npm audits returned zero findings; this is not evidence
that the advisory is inapplicable. No proof-of-concept, malicious archive,
exploit reproduction or exposure test was run.

Current direct pins at 0.8.3 occur in `app/package.json` and
`app/package-lock.json` plus `spike/pt-sp-001/package.json` /
`package-lock.json` (lock blob `2b37fd3ba5e6719db2785b6503fefc178faa420e`)
and `spike/pt-sp-002/package.json` / `package-lock.json` (lock blob
`d3d7dcacbd22b28c04abbb1626bd201110b17fcc`). The other three spike lockfiles
were inspected and do not contain this package. The browser compression
adapter `app/src/engines/pdfCompression.ts` uses current fflate zlib methods;
a targeted source search found the affected archive-reading API in test and
isolated Office research modules, not a mounted public archive importer.
That limited search does not establish absence from every bundle or prove
site exploitability. Keep ZIP/Office input probes gated; do not broaden them.

**Recommend a prompt, isolated defensive 0.8.4 qualification PR**, not a
bulk update. Exact [official npm metadata](https://registry.npmjs.org/fflate/0.8.4)
read on Dec 28 identifies MIT, upstream `101arrowz/fflate`, unpacked 836,063
bytes and integrity
`sha512-31zLjOeUJqsPvFbeH42HtJbWsD1yuoqmx8qkBr34rC7FbWbN8R8wdFydoXLcT2zM+LjOdXZxUQ6e7lcub5vuoQ==`.
No provenance attestation field was returned; verify registry integrity,
available signature and source/release/notice correspondence before staging.
Update and qualify the affected three direct manifests/locks without floating
ranges or unrelated lock changes. Run existing benign synthetic compression
two-mode and ZIP readback tests, JPEG/PNG/output regressions, Office isolated
fixtures (not arbitrary archive inputs), full unit/independent corpus and
browser compatibility and startup/asset/notice gates. Re-run both npm audits
and compare external advisories independently; no exemptions or assertive
security-clearance label on a scanner result alone. Require exact review/CI
before release, no automatic merge or deploy. Retain all current caps and
refusals. This document makes no dependency changes.

### Maintenance and declared license snapshot (official registry)

On Dec 28 checked public npm metadata directly (metadata only, no tarball or
package installation), and upstream tagged release pages. Registry metadata
is not a legal review or independent verification of a package's contents.

| Package | Current exact pin | Registry latest | Declared license (pin / latest) | Decision |
| --- | --- | --- | --- | --- |
| [pdfjs-dist](https://registry.npmjs.org/pdfjs-dist/latest) | 6.4.299 | 6.5.438 | Apache-2.0 / same | [Release](https://github.com/mozilla/pdf.js/releases/tag/v6.5.438) remains separate candidate; compare legacy worker and all support assets, browser corpus and native readback. |
| [pdf-lib](https://registry.npmjs.org/pdf-lib/latest) | 1.17.1 | 1.17.1 | MIT / same | Dormant pin; preserve ADR conditional status; maintained [@cantoo/pdf-lib](https://registry.npmjs.org/@cantoo%2fpdf-lib/latest) 2.11.1 MIT is alternative only if qualified. |
| [@pdf-lib/fontkit](https://registry.npmjs.org/@pdf-lib%2ffontkit/latest) | 1.1.1 | 1.1.1 | MIT / same | Dormant, trusted bundled-font subset only; retain existing local notice and reconfirm complete bundled attribution before any changed distribution. |
| [@zip.js/zip.js](https://registry.npmjs.org/@zip.js/zip.js/latest) | 2.23.0 | 2.31.0 | BSD-3-Clause / same | [Dec 28 release](https://github.com/gildas-lormeau/zip.js/releases/tag/v2.31.0) independently confirms active maintenance and filename/reader fixes. Separate upgrade; review bounded archive policies, ZIP readback and repeat downloads. |
| [fflate](https://registry.npmjs.org/fflate/latest) | 0.8.3 | 0.8.4 | MIT / same | Priority defensive qualification above; do not infer safety for arbitrary archives or decompression. |
| [react](https://registry.npmjs.org/react/latest) / [react-dom](https://registry.npmjs.org/react-dom/latest) | 19.2.8 | 19.3.1 | MIT / same | Upgrade together only after browser and startup review; [upstream release](https://github.com/react/react/releases/tag/v19.3.1). |
| [vite](https://registry.npmjs.org/vite/latest) (build only) | 8.3.7 | 8.4.6 | MIT / same | [Upstream release](https://github.com/vitejs/vite/releases/tag/v8.4.6); separate build-tool review and both bases rebuilt. |

Also observed PDF.js optional `@napi-rs/canvas` 1.0.10 locked vs 1.2.1
published, MIT; `pako` 1.0.11 locked vs 3.0.3 published, MIT AND Zlib.
Neither should be changed independently of the corresponding parent dependency,
API and notice review. These are lock-graph facts, not claims that native
platform binaries ship in the browser. The current fontkit notice file
`app/public/licenses/fontkit.txt` declares MIT; upstream [notice clarification
request](https://github.com/Hopding/pdf-lib/issues/1793) is not a proven license
violation. Keep the existing attribution and obtain independent notice
qualification before expanding the dependency or licensed font scope.

The specific older Mozilla advisories reviewed,
[GHSA-hq66-cqwq-w95j](https://github.com/mozilla/pdf.js/security/advisories/GHSA-hq66-cqwq-w95j)
(patched 6.2.108) and [GHSA-wgrm-67xf-hhpq](https://github.com/advisories/GHSA-wgrm-67xf-hhpq)
(patched 4.2.67), precede the current 6.4.299 pin; no new applicability claim.
Retain existing PDF safety policy, local asset isolation and independent
security review, do not treat version comparisons as a complete assessment.
No other advisory absence is asserted.

Advanced candidates remain unapproved. Current official registry declarations:
[Tesseract.js 7.0.0 Apache-2.0](https://registry.npmjs.org/tesseract.js/latest);
[MuPDF.js 1.28.6 AGPL-3.0-or-later](https://registry.npmjs.org/mupdf/latest);
[qpdf-wasm 0.1.0 Apache-2.0](https://registry.npmjs.org/qpdf-wasm/latest).
OCR model/asset rights, worker size and retention behavior separately gated;
MuPDF copyleft/commercial choice remains unapproved; qpdf-wasm still requires
maintained dependency, independent encryption/rewrites and browser capacity
qualification. No install or owner/legal decision was made. Office candidates
remain direction-specific local research only. New tests/prototype PRs are not
a shipped engine or a reason to supersede the R3 matrix.

### Exact hosted evidence (Dec 26, not a fresh native run)

All three exact-main push workflows completed successfully:
[checks 51869526156](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156),
[compatibility 51869526150](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526150),
[Pages 51869526213](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213).
App preflight [job 160363140054](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156/job/160363140054)
logged 816/816 unit tests in 108 files, 30 image-engine browser cases,
license/integrity and both audits (zero reported), static capacity and privacy
gate. Dedicated domain [job 160363139716](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156/job/160363139716)
logged 28+66 browser cases and static capacity; desktop/mobile emulated R1
436 and 437 passed; two-reader corpus [job 160363140220](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156/job/160363140220)
passed validation, independent output validator and corpus reproducibility.
Compatibility scoped smoke 62 and R2 output 36 passed; Pages actual canary and
deployed privacy smoke passed. These are exact baseline receipts, not proof
that new R3 candidates passed, or absence of known advisories.

Observed static report counters from the above legacy and dedicated-domain
jobs (raw bytes / per-file simulated gzip; not actual network or memory):

| Group | Legacy | Dedicated domain |
| --- | ---: | ---: |
| Entire dist | 10,342,612 / 4,494,719 (499 files) | 10,311,670 / 4,493,611 (500 files) |
| Initial static JS (9 files) | 265,382 / 85,069 | 265,144 / 84,907 |
| Initial CSS | 44,864 / 9,205 | same |
| PDF.js CMaps (169 files) | 1,167,747 / 982,956 | same |
| Standard fonts (16 files) | 798,046 / 548,958 | same |
| WASM (13 files) | 1,543,489 / 550,491 | same |
| ICC (2 files) | 15,017 / 10,426 | same |
| Legacy PDF.js worker | 1,321,307 / 393,030 | same |
| Full worker license | 10,174 / 3,540 | same |

Both jobs reported exact installed PDF.js 6.4.299 asset copies verified.
The initial raw/gzip JS headroom under the existing 283,048 / 88,000 limits is
17,666 / 2,931 bytes (legacy), 17,904 / 3,093 (domain). Raw CSS remains only
136 bytes spare. Do not relax limits. Whole dist is not per-visit transfer;
retain the historical first-use loopback baseline and measure actual physical
Android/iPhone cold/warm first-use, memory/OS failure, cancel/reset/retry and
independent output reopen before R3. No new live site probe was done here.
The prior domain receipt/canary audit is independent. No analytics, production
upload, cache policy or telemetry added. The existing public limits/table
above and eight [R3 feature gates](../release/PT-REL-004-r3-acceptance-matrix.md)
remain unchanged: the narrow compression and JPEG extraction slices are not
full R3 acceptance, and gated OCR, encrypted-file tools, redaction, camera,
extra formats and offline remain hidden. #203/#204 and #206 remain open
pending defensive dependency qualification, release-specific exact head
evidence and physical/native acceptance.

## 2026-12-29 dependency maintenance follow-through

The December 28 assessment above is historical. [PR #590](https://github.com/Akshat4112/pdf-tools/pull/590) qualifies and upgrades the three existing direct package/lock locations to fflate 0.8.4 with the upstream declared MIT license; no new dependencies or product routes were introduced. The exact candidate `2a3c83dd6cfca59d75eed6493f4dae133a4f7407` passed 29/29 hosted PR workflows; its tested tree `077a1c483e3aef5e3a98878da86c0a4557d00a0b` matches merge commit `2212747f8b8b3d108fa38e41300e974f1e9f2cb7`. The candidate PR separately records 816/816 local app tests, supply-chain and capacity qualification, benign generated archive readback and nine legacy-browser tests. Review that precise evidence and the upstream remediation provenance in the merged PR; historical 0.8.3 rows above do not describe the new main lock. No advisory exploit reproduction was performed. Post-merge deployment is a distinct check; do not infer it from the PR or merge tree. Native capacity/device acceptance and unapproved advanced engines remain open, and #206/#204 are not closed by this historical record.

Subsequent exact candidate #591 `2ec029863198186ecc88a38bbe5c1d823db55b92` failed the same locked Linux WebKit crop Download-visibility assertion ([run 52499910212](https://github.com/Akshat4112/pdf-tools/actions/runs/52499910212)). It remains **unmerged/held**. Stacked draft [#592](https://github.com/Akshat4112/pdf-tools/pull/592) `3d07da8a55c66b886f75d3e309cd70d0f3b5ceee` is diagnostic-only, with unchanged quick-path output assertions and an additional settled-preview control; hosted result pending at review. No fix is claimed. Keep native sign-off and feature release separate.

Exact #590 merge deployment [Pages run 52499749576](https://github.com/Akshat4112/pdf-tools/actions/runs/52499749576) succeeded, including [artifact-matching production canary](https://github.com/Akshat4112/pdf-tools/actions/runs/52499749576/job/162421438091) (50 route documents and six actual synthetic downloaded workflows) and deployed privacy smoke. Independent HTTPS receipt readback returned merge SHA `2212747f8b8b3d108fa38e41300e974f1e9f2cb7`, 50 pages. Exact push compatibility succeeded; general checks still in progress at review. Do not equate this currently deployed maintenance fix with native/device approval.

## 2027-01-02 exact-main static and package review (not a release)

Reviewed `9abd3f03393a15213236495854e7a239563bcc7b`; the unchanged app lock SHA-256 is `b1d03e79dd91482d25b6e682a7002242e3888b19bf9aa0d21c21747bd56493d7`. Both legacy and custom-domain source builds used the already installed exact-lock dependencies. No new package, dependency/lock, runtime, route, deployment, quota or browser-gate change is proposed. The capacity report now checks the installed version **and declared license of every direct runtime manifest** against the lock and the exact matching direct runtime row in the generated distribution inventory. It separates lock flags (`dev`/`optional`) and lists optional non-dev records, while classifying executable-looking asset filenames outside the byte-verified PDF.js WASM directory for explicit review. These are bookkeeping checks, not an installed transitive dependency census, binary-signature scan, license-text/legal conclusion or bundler reachability proof. Unclassified entries are reported, not automatically approved. Seven isolated tests (previous five plus direct manifest/notice drift and additional executable inventory) pass.

### Package and advisory refresh

The package inventory has 125 non-root records: 12 non-dev non-optional, 12 optional non-dev, 44 dev non-optional, 57 optional dev. The 12 optional non-dev entries are the PDF.js Node canvas package and 11 platform-specific variants (MIT), not evidence that these native binaries are shipped. All seven direct versions/licenses agree with installed package manifests and the generated notice inventory. The lock integrity/SPDX self-test passed. Both full and production-only `npm audit --package-lock-only --json` (npm 11.21.3, same lock) returned successfully with zero reported findings. This is a point-in-time database result, not a complete security audit or exemption. The [fflate advisory](https://github.com/advisories/GHSA-x98h-6g6q-7pp7) still lacks structured mapped ranges; the [maintainer 0.8.4 release](https://github.com/101arrowz/fflate/releases/tag/v0.8.4) and #590's tested remediation remain the relevant evidence. All three direct manifest/lock locations now resolve 0.8.4. The [Mozilla PDF.js advisory](https://github.com/mozilla/pdf.js/security/advisories/GHSA-hq66-cqwq-w95j) still names 6.2.108 as a patched version; the current lock is later. Reassess known advisories independently of npm before R3; no full advisory absence or exploit test is asserted.

Public npm registry `latest` metadata was queried directly (metadata only, not package tarballs) on January 2. Versions and declared licenses below are observations, not upgrade recommendations or proof of license compliance:

| Package | Current exact pin | Registry latest | Declared license (pin and latest) |
| --- | ---: | ---: | --- |
| [PDF.js](https://registry.npmjs.org/pdfjs-dist/latest) | 6.4.299 | 6.5.438 | Apache-2.0 |
| [pdf-lib](https://registry.npmjs.org/pdf-lib/latest) | 1.17.1 | 1.17.1 | MIT |
| [fontkit](https://registry.npmjs.org/@pdf-lib%2ffontkit/latest) | 1.1.1 | 1.1.1 | MIT |
| [ZIP.js](https://registry.npmjs.org/@zip.js%2fzip.js/latest) | 2.23.0 | 2.41.0 | BSD-3-Clause |
| [fflate](https://registry.npmjs.org/fflate/latest) | 0.8.4 | 0.8.4 | MIT |
| [React](https://registry.npmjs.org/react/latest) / [React DOM](https://registry.npmjs.org/react-dom/latest) | 19.2.8 | 19.3.1 | MIT |
| [Vite](https://registry.npmjs.org/vite/latest) (dev/build) | 8.3.7 | 8.4.6 | MIT |
| [Node canvas](https://registry.npmjs.org/@napi-rs%2fcanvas/latest) (optional) | 1.0.10 | 1.2.1 | MIT |
| [pako](https://registry.npmjs.org/pako/latest) (transitive) | 1.0.11 | 3.0.3 | MIT AND Zlib |

Do not advance ZIP.js, PDF.js or React independently of their scoped archive/worker/paired-rendering qualification. No available newer pdf-lib or fontkit publication was observed; their trusted-font and tested-corpus restrictions remain. New OCR/redaction/password/Office engines remain individually unapproved; this report cannot qualify their models, WASM, transitive notices or runtime behavior.

### Exact static footprint receipts

Both source builds (`npm run build`, including application TypeScript and locale-index verification) and the custom-domain check passed. Revised static report returns:

| Metric | Legacy raw / simulated gzip bytes | Domain raw / simulated gzip bytes |
| --- | ---: | ---: |
| Whole distribution | 10,343,271 / 4,494,695 (499 files) | 10,312,329 / 4,493,551 (500 files) |
| Initial JS closure | 265,307 / 85,011 | 265,069 / 84,857 |
| Initial CSS closure | 44,864 / 9,205 | 44,864 / 9,205 |
| PDF.js legacy worker | 1,321,307 / 393,030 | same |
| PDF.js support CMaps / standard fonts (raw) | 1,167,747 / 798,046 | same |
| PDF.js support WASM group (raw) | 1,543,489 | same |
| ICC group (raw) | 15,017 | same |

Existing hard startup byte ceilings have raw/gzip JS headroom 17,741 / 2,989 (legacy), 17,979 / 3,143 (domain) and raw/gzip CSS headroom 136 / 795 on both. These static numbers are not a measured browser/startup timing pass. The report verified exact PDF.js copied assets and 15 notice-like entries in each dist. Four executable-looking assets (`jbig2.wasm`, `openjpeg.wasm`, `qcms_bg.wasm`, `quickjs-eval.wasm`) are all in the byte-verified PDF.js support directory; zero unclassified executable-looking filenames were found. No claim follows that every executable byte is recognized or loaded eagerly.

The [GitHub Pages usage limits](https://docs.github.com/en/pages/getting-started-with-github-pages/github-pages-limits) still specify site size up to 1 GB, a soft 100 GB/month transfer limit and ten-minute deployment timeout. Current whole-dist footprint is roughly 1% of the site-size limit, **not** per-visit bytes or a monthly-traffic measurement. Usage terms also restrict commercial hosting and sensitive transactions; this local-processing scope does not authorize transmitting user passwords, other sensitive data or adding a commercial backend. Recheck actual authorized hosting suitability separately if the business model changes. Preserve existing limits, no third-party analytics/cache, and measure real cold/warm action transfer, memory/loss of process, cancel/reset/retry, over-limit refusals, independent downloaded-output readback and native iPhone/Android acceptance at exact R3 candidate. Current source-build static inventory does not establish deployed artifact bytes or measured physical capacity. #206, #203/#204 remain open.
