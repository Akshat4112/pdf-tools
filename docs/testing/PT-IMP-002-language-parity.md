# Published EN/DE workflow acceptance (PT-IMP-002)

This is the bounded check for the nine pairs already listed in the [language indexing contract](../seo/PT-SEO-010-language-indexing-contract.md), not a route expansion, a translation-completeness certification, or a request to change Search Console. The same published pairs are tested under the legacy `/pdf-tools/` build and dedicated-domain `/` build; this is not a request to change hosting.

## Automated checks

Run against generated Pages output:

```sh
cd app
npm run build
npx playwright test languageParity.spec.ts
PDF_TOOLS_CUSTOM_DOMAIN=1 npm run build
PDF_TOOLS_CUSTOM_DOMAIN=1 npx playwright test languageParity.spec.ts
```

For independent synthetic PDF/ZIP reopen, use the CI reader pin PyMuPDF 1.28.0 in an isolated Python environment on `PATH`. The legacy R1 regression suite already includes this spec; the candidate adds it to the dedicated-domain job explicitly. The same exact expected language links are scoped to the compiled site base, not an arbitrary regular expression or relaxed route check.

- **No JavaScript:** The catalog and eight tools all have standalone English and German copies (18 responses). The gate checks a readable heading and German catalog links or explicit tool instructions in the correct language. The existing `germanCatalog.spec.ts` checks the reciprocal canonical/alternate links, sitemap scope, and physical build files.
- **Workspace smoke:** On each locale of all eight tools, the configured button starts disabled. A malformed synthetic file receives localized shared file-picker feedback and produces no output. Clearing it and proceeding with a valid synthetic fixture yields a localized result/download action. The checks reopen the downloaded PDF or ZIP, test counts and known order where applicable, and assert that starting over clears the input and results. Delete requires explicit confirmation. No personal files are used.
- **Previews and progress:** The image-layout preview region has named English and German controls. JPG progress receives a deterministic synthetic pause so the test checks a 25% status in German, switches to the English pair without restarting, then switches back, cancels and verifies focus restoration, retained source/range, and no result. This checks live DOM semantics, not audible screen-reader behavior.

| Tool pair | Representative output checked |
| --- | --- |
| Merge | Two distinct synthetic PDFs combined in input order |
| Split | Three ZIP members, one original page in each, in order |
| Rotate | Only the intended page rotated 90 degrees |
| Delete pages | Explicit confirmation; original pages 1 and 3 remain in order |
| Extract pages | Result order matches the entered selection, 3 then 1 |
| Organize | Result order matches the adjusted layout, 1, 3, 2 |
| Images to PDF | One PNG creates one PDF page; preview, download and reset exposed |
| PDF to JPG | CRC-valid ZIP with two JPGs from selected pages 3 and 1, in order |

Tool-specific German suites provide additional cancellation, recovery, navigation, no-egress and output checks. This focused gate does not replace them or claim coverage of every transient or tool-specific state.

## Verified scope and remaining manual checks

[PT-IMP-001](https://github.com/Akshat4112/pdf-tools/issues/163) localized the truncated-PNG and blank-margin messages in the published German Images-to-PDF workspace in [PR #324](https://github.com/Akshat4112/pdf-tools/pull/324). The focused German tests now assert those messages, invalid input and pixel limits with unchanged English feedback. They verify that correcting the margin retains the selected file and that export recovery retains the input and settings and produces a PDF that can be reopened.

On December 6, 2026, the [Pages canary](https://github.com/Akshat4112/pdf-tools/actions/runs/47689982521/job/146211156301) verified all 37 indexed pages and reopened six synthetic download workflows on commit `f26f3b9d046a6a4830847ebb517f3a4684ca354e`. A separate production readback verified that all 18 paired HTML responses matched that artifact and had reciprocal alternates and self-canonicals. Both focused PT-IMP-001 cases also passed on the live page. The matching local production build passed 44 checks across the parity and German Images-to-PDF suites in desktop Chromium and Pixel 7 emulation.

These automated checks cover the nine published pairs and do not sign off a broader German rollout or every possible workflow state. Physical device and native share checks, native 200% zoom, and audible screen-reader behavior remain separate manual evidence; an emulated browser is not a physical device.


## Current published-pair regression scope (December 24)

The merged [#504 gate](https://github.com/Akshat4112/pdf-tools/pull/504), with [exact-head hosted checks](https://github.com/Akshat4112/pdf-tools/actions/runs/51558969028), expanded the tested snapshots to initial, invalid input, configured preview, verified results and reset for each of the eight DE tools, the actual DE catalog and every no-JavaScript DE page. Its exact-key check compares rendered text and author-supplied accessible labels, titles, placeholders and alt text against the known English dictionary keys in its audited DOM scope (hidden and `aria-hidden` subtrees excluded). It has a synthetic negative control; it is **not** a general English detector, arbitrary user-content translator, computed accessible-name audit, or guarantee every previously unknown string is localized. Existing narrowly accepted explicit English alternatives (`lang="en"`, English / English version) and technical/brand strings (`Open Source`, `Open source`, US paper size `Letter`) remain permitted; user-provided filenames, document text and the expressly disclosed fixed English generated TOC title `Contents` are not UI fallback claims.

The additional gate exercises all seven ordinary writer workflows with a real held local PDF.js worker, exact localized processing heading/detail/progress semantics, cancellation with no partial result, retained source/settings (including Delete re-confirmation), successful download and reset; Merge and Split recovered downloads are independently reopened with PyMuPDF and ZIP validation. The JPG conversion separately checks a real pending bitmap and German 25% progress, in-flight switch to English and back, cancellation, retained configuration and reset with fallback snapshots. The positive German text-rule ZIP and byte-identical rename, blank-page removal and the separate contents/bookmarks mode check localized review, result/download and clear states; the new contents test checks invalid destination recovery, explicit fixed output-language disclosure, saved-page preview and actual independent navigation/text readback. Dedicated tool suites retain additional range errors, maximum-size and bookmark split, guided fallback, refusal and other submode coverage; this is scoped regression coverage, not exhaustive state enumeration.

The new local exact-source candidate is based on `0de323535c0a3a7bec4755075fbe8e326120f75e`. Both locked local production builds passed their 50-route locale verification; dedicated-domain verification reported zero errors. The test-config typecheck passed and all 66 parity cases passed on each base (132 total), using supplemental Chromium 158.0.8127.0 desktop and Pixel 7 emulation and independent local PyMuPDF 1.26.6 (CI uses pinned 1.28.0). No new privacy audit, runtime or translation changes are introduced. Exact hosted success and a matching deployment remain required before release sign-off. #160 is the **automated nine-pair workflow gate**; #158 broader publication/indexing decisions, #150 physical browsers and native accessibility, and #151 responsive/accessibility review remain separate. Do not equate any Chromium emulation with native Safari, Android, screen-reader or physical-device proof.
