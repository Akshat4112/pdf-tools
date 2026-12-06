# Published EN/DE workflow acceptance (PT-IMP-002)

This is the bounded check for the nine pairs already listed in the [language indexing contract](../seo/PT-SEO-010-language-indexing-contract.md), not a route expansion, a translation-completeness certification, or a request to change Search Console. The direct host stays under `/pdf-tools/`.

## Automated checks

Run against generated Pages output:

```sh
cd app
npm run build
npx playwright test languageParity.spec.ts
```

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
