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

## Open localized workflow checks

The direct German Images-to-PDF workflow still produces English fallback for a deliberately truncated PNG (the image/orientation damage message) and for a blank margin field. Fix and test these states, along with quota behavior, under PT-IMP-001 once its release dependency clears. They are **not** accepted by an English allowlist or represented as German translations by this gate. A valid margin can still recover to an enabled German create action.

Broader bilingual review, native 200% zoom, audible screen reader behavior, physical devices, and German routes outside the existing nine pairs are not signed off by these simulated browser checks.
