# Spanish pilot acceptance (PT-LOC-002)

This bounded pilot covers the Spanish catalog and three published workspaces: **Unir PDF**, **Dividir PDF**, and **Convertir imágenes a PDF**. English and German remain available. No other tools are presented as translated; the Spanish catalog links to the larger English catalog, and the navigation labels English-only destinations. There is no language persistence, automatic locale redirect, change to file quotas or additional data collection.

## Technical release gates

- The four approved Spanish paths have physical Spanish HTML pages with useful no-JavaScript instructions, self-canonicals, exact reciprocal English, German, Spanish and English-default links and sitemap inclusion. Other routes still follow their prior English/German publication scope.
- Spanish and German interface dictionaries load only for the corresponding locale. English startup does not fetch either. Loading the selected dictionary before the first localized render or committing a language switch prevents an English flash. An unsuccessful direct import presents a localized recovery message and a deliberate English link. An unsuccessful in-app selection keeps the existing language and workspace.
- Automated checks use synthetic inputs and verify localized controls, representative malformed inputs, selected page ordering, intact filenames, correction and retained selections, PDF/ZIP reopening and reset. The existing bilingual suites and startup budgets remain in force. Browser emulation is not physical-device, screen reader or native-share evidence.

## Measurement after indexing

No analytics or submission are added by the pilot. With authorized access, inspect the four URLs in Google Search Console after deployment and record which are indexed with the intended self-canonicals. Start a 28-day observation after indexing; record clicks and impressions separately for each pilot URL, and use the findings and localized recovery/support feedback before deciding whether to expand beyond those paths. No ranking or launch date is promised.

## Dedicated-domain readback (2026-12-28; historical evidence)

The published scope remains exactly four Spanish routes: [catalog](https://mypdfplace.de/es/), [merge](https://mypdfplace.de/es/merge/), [split](https://mypdfplace.de/es/split/), [images to PDF](https://mypdfplace.de/es/images-to-pdf/). The [explicit route gate](https://github.com/Akshat4112/pdf-tools/blob/83628e308f60316338d44ab9a5e3bfe232feded6/app/src/lib/localizedRoutes.ts) at the December 26 deployed commit `83628e308f60316338d44ab9a5e3bfe232feded6` contains those four Spanish keys and no French locale. [Pages run 51869526213](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213) and exact-build canary passed. The [R1 direct public evidence PR #551](https://github.com/Akshat4112/pdf-tools/pull/551) independently matched the 50 sitemap artifacts from that deployment, including all four Spanish pages.

A separate public readback on Dec 28 inspected all twelve EN/DE/ES sibling routes at the bare apex. Every response matched its exact release-receipt SHA-256, declared the correct root language and self-canonical, and emitted the same four reciprocal alternates (en/de/es/x-default) for each equivalence group. All four Spanish static no-JS headings matched the authored Spanish titles; the receipt lists exactly four Spanish entries and no French entries. This establishes static publication, not Google indexing.

The existing `spanishPilot.spec.ts` had four hard-coded legacy `/pdf-tools/` path expectations. They now use the same `SITE_BASE` as production so the synthetic suite can test the actual dedicated-domain build, without changing production locale behavior. In the December 28 source-build checks for PR #555, dedicated-domain production build, locale-index verifier (50 pages, 9 German, no errors), E2E typecheck and all 20 Spanish-pilot regression tests passed (10 desktop Chromium, 10 mobile viewport Chromium, PyMuPDF 1.26.6 independent readbacks). The two changed legacy-path cases also passed on both desktop and mobile viewport Chromium (4/4) after rebuilding the legacy target. Actual local synthetic checks include merge order, range-split ZIP, image-to-PDF dimensions, reordered scan pairing, recovery, limits, reset and static keyboard navigation. Historical deployed Dec 8 synthetic outputs are separately recorded in [issue #148](https://github.com/Akshat4112/pdf-tools/issues/148) and [Pages workflow 48064915498](https://github.com/Akshat4112/pdf-tools/actions/runs/48064915498). Those historical local source tests are not a fresh hosted Spanish download or physical-device claim; reproduce against the refreshed candidate before treating them as current.

### 28-day pilot review — not started

| Public route | Google URL Inspection and canonical | Indexed observation start | 28 finalized days clicks / impressions |
| --- | --- | --- | --- |
| /es/ | NOT ACCESSED | Pending | NOT ACCESSED |
| /es/merge/ | NOT ACCESSED | Pending | NOT ACCESSED |
| /es/split/ | NOT ACCESSED | Pending | NOT ACCESSED |
| /es/images-to-pdf/ | NOT ACCESSED | Pending | NOT ACCESSED |

Use the verified exact apex Search Console property, Web search reports with a consistent 28-finalized-day interval and per-page filters; record time range/filter and property scope. Establish indexing and the intended Google-selected canonical first. Leave fields blank if unavailable, never turn no-access/no-data into zero. Apply [the existing privacy-safe organic reporting process](../seo/PT-SEO-011-organic-growth-reporting.md); no raw queries, filenames or file contents in Git. Neither account ownership, sitemap submission, URL Inspection nor numeric acquisition evidence has been obtained. No expansion or automatic French rollout (#168) is authorized. Keep #148 open until the measured pilot review and owner decision.
