# R2 release gate refresh — 2026-12-28

Status: deployed supported subset, **not final R2 acceptance**. Read-only review of the public artifact and exact GitHub checks; no deploy, rollback, private data, native device testing or new interactive output tests in this audit. #185 remains open; #187 owns the output/warnings work.

## Current live artifact

At this review the dedicated domain `https://mypdfplace.de/release-canary.json` identified `83628e308f60316338d44ab9a5e3bfe232feded6`; receipt SHA-256 `3dc060dcc6df043109b7ad4a796ae46ff17f1a623de387e613050a493da4327f`. Two independent read-only retrieval batches returned this same receipt digest. The following exact 14 responses matched the indexed hashes (13 HTML documents plus sitemap; ordinary public GETs with identity encoding).

| Path | SHA-256 |
| --- | --- |
| edit-pdf/ | 09c4060ad01b4ec59dc4f2e7280c9775f2b8392828db64ffb401b686d6faf680 |
| fill-forms/ | d8db8de5438e9d99d1e873ba7b36fe80b20a66a3fa1e8a8ee67d1ebb5e55f99e |
| sign-pdf/ | 4f8335d5418c15d29f0895e7805844914b8fed63ebf024e99349018d41d38dc1 |
| crop/ | a80097a9e17d0c9789598e313fdf4821b02cbcce19738ec3337f4430b0bf3d03 |
| doc-info/ | f76169b2879d5fc3bc7c96983c845e56c49a6e0f60b887f2448bd73e557ca00a |
| reader/ | 4beb838f21221dc27f71d6209277315d9c01c75474a7837edd78ed4c6a3ee1b8 |
| help/ | fe4e9712265f7948943420cfc7aa5824704bb2d55a00884110b778dcdae36ec4 |
| limitations/ | 2c13db5b2b0605a98a55042f69bfc035f7b4a1e73305dbbf40d5f76ba50eafdf |
| privacy/ | f4999e545bc446f6c3c0a4cea9cfd4bcab9b6d27d3f129f38ce7e603ea72fb32 |
| resize-pages/ | b26510cfb6f0e443a797f2810a85700be55603a9a28e550da6fea8af715fb18c |
| watermark/ | bbe13f11a9d12ae9d33aa5355bf6dcb2169b3fa9ac8d3b4a6641696167f82311 |
| print-layout/ | 741dae9d7f3cbd498657567f7eda83f3f6997eb9160effe8a58df7f8125a05b4 |
| extract-images/ | 4a6cf0745b8b2dbeca81a7c761f0b9791b5d5638663428e5637d1ccc9729fb1a |
| sitemap.xml | 3fa77e5ca4b6ebfb44caa2c663b7b8059dcfecadff27ec536c5486b20d6477d8 |

The receipt has no German or Spanish editor route, no OCR, redaction, certificate-signing, Office-conversion or encryption management route. Absence from the receipt is not a new HTTP 404 check. The initial mistaken `limits/` path returned 404; the published path is `limitations/`. Earlier #185 comments record separate unsupported-route 404 samples on older artifacts.

Exact [Pages deployment 51869526213](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213) succeeded, including [deployed privacy smoke job 160365017722](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213/job/160365017722) (26 lifecycle checks, 1 localized PDF-to-JPG check) and [production canary job 160365017729](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213/job/160365017729) (1 exact-artifact scenario). The canary's six actual-output routes are English/German merge, split and PDF-to-JPG, **not** R2 editor/form/sign. The dedicated-domain build job also passed 28 route/output/privacy scenarios and 66 language-parity cases. These are different scopes. [Exact compatibility run 51869526150](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526150) passed 62 general compatibility cases and 36 focused R2 output cases (Firefox/WebKit, crop, resize, image watermark, split page graph). The corresponding config does not match editor, forms, signing, metadata or Reader navigation specs.

## Help / limits compared to scoped output evidence

Reviewed the deployed SHA's `app/src/lib/toolContent.ts`, `publicInfo.ts`, route registry and exact test configurations, not an interactive manual help walkthrough on the new artifact. Historical independent results below are documented in the [#185](https://github.com/Akshat4112/pdf-tools/issues/185) and [#187](https://github.com/Akshat4112/pdf-tools/issues/187) issue comments. Do not silently promote historical artifact evidence to current end-to-end pass.

| Route / flow | Supported help scope and warning | Independent output evidence; remaining gate |
| --- | --- | --- |
| Edit PDF | New text, image and marks on an eligible unsigned static copy, no replacing/removing existing text; default flattened visible marks. Global Limitations separately explains native rectangle/ellipse mode, not mixed marks or editing existing annotations. | Historical Dec 10 Chromium desktop/mobile-emulated exact artifact review and Dec 14 Linux WebKit desktop/iPhone emulation actual downloads (qpdf/PyMuPDF); source text and new line retained. Re-run latest named editor cases including scoped native annotation mode and verify actual download on native devices. |
| Fill PDF Forms | Supported existing fields and explicit supported appearance flattening, 20 marked-page limit; unsupported annotations, XFA/scripts/locked/signed refused. Flatten is not a write lock. | Historical exact artifact interactive and flattening checks; Dec 14 qpdf/MuPDF editable value retained. New #548 expanded independent author/fill roundtrip in draft, not deployed or #185 signoff. Keep latest all appearances, same-name save and refusal/assistive gates open. |
| Sign PDF visually | Static unsigned copy with drawn/typed/uploaded mark; not identity verification or certificate signing; refuses detected indicators. | Historical exact artifact 12 downloads include visible nonblank marks, geometry and original text retained. Current full visual signing, review/download, cancel and source-state lifecycle are separate from canary; no certificate claim. |
| Crop | Visible edge change, not redaction; hidden data may survive. | Current exact 36-case matrix includes rotated/offset geometry, actual reopened bytes and warning; historical test recovered field outside crop. Native Safari/Android output remains separate. |
| Document information | Standard Info fields, optional document-level whole-packet XMP removal; hidden, page metadata and attachments can remain; no full sanitization or authenticity validation. | Historical Dec 10 named independent readback; latest dedicated metadata and new optional inspect-panel coverage must be recorded before sign-off. No blanket sanitization. |
| Reader navigation | Scoped local bookmarks / links, unsupported destinations not rewritten; no external link visits to prove stored targets. | Historical Dec 10 named independent reader checks; current exact dedicated navigation tests and native accessibility/keyboard remain open. |
| Resize pages | Keep-size vs fit, margin/blank insertion, refuse unsafe interactive page resizing; tagged and detected signed inputs unsupported. | Current exact matrix includes fit, margins, blank position and refusal; historical Dec 14 untouched form retained and re-edited independently. Native physical-device gate remains. |
| Image watermark | Covering content is not redaction, selected-page stamp and explicit review. | Current exact 36-case matrix verifies actual PNG/JPEG outputs and warning; Linux WebKit preview color/text intermittence remains unresolved (see [R2 browser output matrix](../testing/PT-QA-003-r2-browser-outputs.md)). No visual-pass extrapolation from independently valid downloads. |
| Print layout / extract images | Narrow static imposition and original unmasked supported JPEG extraction; unsupported structures/metadata and hidden content limitations. | Route receipt verified only by this audit. Existing feature-specific tests are not a new actual-download result for these routes. Retain feature-specific acceptance separately. |

No inconsistency justifies broadening the shipped behavior: default flattened editing differs from the specifically scoped native-shape mode, flatten is not signing, and metadata removal is not sanitization. The three historical core route help/guide tests passed, but this audit checks latest actual HTML identity and source wording only; rerun the direct-load help links, latest output suite and local-data lifecycle against the new integrated candidate before release.

## Remaining sign-off

- [ ] #187 current exact evidence for each editor/form/sign/navigation/metadata/output warning and refusal, actual downloads with independent readback; distinguish download-click Blob observation from a physical browser save.
- [ ] Keep historical Linux WebKit intermittent preview/download failures visible; a later green run is not proof of cause removal.
- [ ] Physical macOS/Safari, iOS Safari and Android devices, supported keyboard/tab/assistive behavior; record device, version, tested source and output receipt, not emulation.
- [ ] Verify all exact integrated candidate checks, then newly deployed artifact and public help/limitations/privacy route links if and only if authorized to release. Candidate PRs are not live changes.
- [ ] Read-only rollback preflight must recheck actual prior successful deploy, artifact retention and viability before an authorized rollback; no rollback executed here.

This documentation does not introduce route changes or close #185/#187.
