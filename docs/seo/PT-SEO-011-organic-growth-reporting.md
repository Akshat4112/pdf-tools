# PT-SEO-011 — Organic growth reporting and improvement loop

Status (2026-12-28): **updated reporting definition; no verified Search Console account data.** This is a private reporting method and empty template, not an analytics installation, posting campaign, SEO outcome claim or ranking promise.

## Property boundary, migration and measurement

The primary reporting cohort is the new canonical apex URL-prefix `https://mypdfplace.de/` and sitemap `https://mypdfplace.de/sitemap.xml`. Owner may separately elect the broader DNS-verified Domain property `mypdfplace.de`; if both exist, report the URL-prefix cohort consistently and do not add overlapping property totals. Keep the former `https://akshat4112.github.io/pdf-tools/` prefix for **separate historical observations if verified**. Do not use or alter the portfolio's entire GitHub Pages origin property, combine historic/new counts as a continuous comparable trend, or assume the old path can use Google's [domain-level Change of Address tool](https://support.google.com/webmasters/answer/9370220). See [Google property scope](https://support.google.com/webmasters/answer/34592) and [the domain migration plan](../operations/custom-domain-migration.md). GitHub Pages ownership and Google Search Console ownership are distinct.

Only Google Search Console aggregated reports after owner verification under [#153](https://github.com/Akshat4112/pdf-tools/issues/153). No on-site analytics, tag manager, file names, PDF/text/processing settings, session recordings, per-visitor behavior or document upload. Search Console counts search-result behavior, not site visits, local conversions or users. Store only access-restricted summary reports; do not commit raw exports or potentially sensitive query strings. Public GitHub issues can carry a public URL, reproducible technical symptom and approved aggregate observations with query themes redacted.

## Technical baseline versus search baseline

Dated **technical evidence**: GitHub Pages run [51869526213](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213), source commit `83628e308f60316338d44ab9a5e3bfe232feded6`, deployed 2026-12-26 00:21 UTC at the apex. [Exact-build canary](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213/job/160365017729) and [deployed privacy smoke](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213/job/160365017722) passed. The 2026-12-28 credential-free bare-domain [readback](2026-12-28-domain-readback.json) independently verifies the current release receipt, sitemap, public robots layout and per-route observations. The live readiness cohort is not Google-indexed-page inventory, traffic or actual ranking. See [production verification](../release/PT-BQA-002-production-verification.md) for separate remaining gates.

| Metric / evidence | 2026-12-28 actual state | How to replace the state |
| --- | --- | --- |
| Eligible published canonical artifacts | **50** (exact deployed receipt); 37 English, 9 German, 4 Spanish pages; **23** implemented English tools, not 50 tools | Exact deployed receipt + sitemap/build checks. Freeze denominator again before each review. |
| Search Console ownership, apex property | **NOT ACCESSED / unverified** | Owner readback exact property scope and state |
| Sitemap submitted/processed in Search Console | **NOT ACCESSED / unverified** | Exact Sitemaps report URL, status, date, reported discovered count |
| Indexed eligible pages / Google-selected canonical | **NOT ACCESSED** | Pages/indexing report + prioritized URL Inspection; never use XML availability or declared canonical alone |
| Web-search impressions, clicks, CTR, average position, last 28 finalized days | **NOT ACCESSED**; no counts, no computed rates | Performance chart with exact property/period/filters; page/query dimensions separately |
| Reporting owner and day-zero date | **Pending owner assignment and verified baseline** | Record responsible reviewer and first actual observation date; calendar cadence starts then |

No-data states are not zero traffic. Use explicit state labels:

- **NOT ACCESSED:** no account view, unverified property, missing access or unavailable report. Leave numeric cells blank.
- **NO DATA / INCOMPLETE:** verified property returned no report rows or dates are partial/not finalized. Record the visible state, extract time and filters, not a fabricated zero.
- **OBSERVED:** numeric values explicitly shown by the selected report, including actual reported 0. If impressions = 0, CTR is N/A; if comparison base = 0, report absolute change and N/A percentage.
- **INSUFFICIENT / SUPPRESSED:** small, truncated or anonymized query groups and incomplete comparison coverage. Do not extrapolate or fill hidden rows.

## Comparable metrics and acquisition checklist

1. Owner opens the verified apex property and records exact scope (prefer URL-prefix for this series), Sitemaps status and time; do not create or change account/DNS properties in this reporting process. The [Search Console setup and indexing readback runbook](PT-SEO-008-search-console.md) defines the canonical apex property and separates public readiness checks from owner-account verification. Its historical legacy receipt is not evidence of apex ownership, sitemap processing, Google indexing or Google-selected canonical. [#153](https://github.com/Akshat4112/pdf-tools/issues/153) tracks setup.
2. Freeze deployed commit, date, sitemap and eligible canonicals. Inspect priority paths: home, merge, split, images-to-pdf, pdf-to-jpg, pdf-to-text, compress, edit-pdf, guides, /de/merge/, /es/split/. Record indexed vs live-test status separately, last crawl and Google-selected canonical where available. Do not submit a request to index from this reporting definition.
3. In Performance report select **Web**, all countries/devices and a 28-day complete finalized period; record report date range/time zone as displayed and extraction UTC timestamp. Save property chart's total impressions/clicks/CTR/position. Compare equal-length previous finalized periods with the same filters and dimensions. Country/device and EN/DE/ES path cohorts are secondary; keep each separate. Never merge historical prefix totals into the current apex baseline.
4. Calculate CTR = 100 × clicks / impressions using the same scope and aggregation. Calculate absolute count changes; % change only when the prior count is positive and periods comparable. Never average CTR across rows without impression weights. Average position is Google's impression-weighted search-result placement metric, not a universal rank or a simple average of query rows. Retain the report's own aggregate metrics.
5. [Google Performance overview](https://support.google.com/webmasters/answer/7576553), [metric definitions](https://support.google.com/webmasters/answer/7042828), [grouping limitations](https://support.google.com/webmasters/answer/17011259) and [comparison/filtering rules](https://support.google.com/webmasters/answer/17011165): query anonymization, truncation, canonical attribution and grouped computation mean page/query exports do not necessarily add up to property chart totals. Record omissions; do not reconstruct suppressed data.

## 30 / 60 / 90-day review cadence

**Day 0 = date the owner first obtains an actual verified baseline** (even if it explicitly reports no finalized data; record that state and recheck when data is available). Not 2026-12-23 deployment, not a calendar date assumed by this document. The owner chooses and records dates T0+30/60/90, using matched finalized 28-day reporting windows where possible. If a window is incomplete, defer trend claims without changing the historical dates.

| Review | Goal (process, not guaranteed ranking) | Evidence and prioritization |
| --- | --- | --- |
| Day 30 | Account scope/sitemap and priority URL readback; review all 11 sampled paths if access is available | Compare declared/Google canonical, sitemap processing, direct root and old equivalent redirects, identify unexpected noindex/404 or canonical mismatch; fix publicly reproducible discoverability issues first. |
| Day 60 | Identify a small number of useful content improvements only from two comparable finalized periods | Review click/impression/CTR deltas, affected pages and redacted intent themes. Compare same locale/device or segment explicitly; defer low-volume signals. |
| Day 90 | Evaluate actual shipped fixes and remaining barriers | Review three snapshots, public change log, stable period/filters, indexed eligible URLs and page-level trends. Keep useful changes, revisit failed hypotheses, prioritize based on evidence. Do not claim causation, guaranteed rank or traffic. |

## Private per-review template (unfilled)

Copy into an owner-controlled restricted report. Do not populate this public document with raw account data.

| Field | Entry |
| --- | --- |
| Review ID / responsible owner / date / T0 and due dates | Pending |
| Apex property type + exact scope / observed account state | NOT ACCESSED |
| Extraction UTC timestamp / report date range and displayed time zone / finality | Pending |
| Deploy SHA, sitemap and eligible page count (EN/DE/ES; separate old property) | Pending |
| Search type, dimensions, country/device/locale/page filters | Web; otherwise pending |
| Priority URL Inspection, indexed status, Google-selected canonical vs declared, live-test result | NOT ACCESSED |
| Finalized period A / B (matching lengths and filters) | Pending |
| A / B impressions / clicks / CTR / average position | NOT ACCESSED |
| Absolute changes / % changes where valid / comparability or data quality caveats | N/A |
| Top page changes / redacted query themes / evidence state | Pending |
| Changes shipped since prior check (PR, date, public URL; known migration event) | Pending |
| One to three testable hypotheses, priority, owner, issue link and next verification date | Pending |

### Candidate hypotheses, not observed findings

| Trigger once actual evidence exists | Testable action | Verify/stop |
| --- | --- | --- |
| Eligible priority URL missing or Google canonical points at old/incorrect target | Recheck direct HTTP/root CSS, old deep redirects, sitemap, canonical and robots; fix only reproducible mismatch | Repeat URL Inspection after deployment and separately record new index status (not guaranteed). |
| Page has at least 100 impressions in each comparable period, materially lower CTR than its own baseline at similar position/device/country mix | Review intent and current visible title/description/content; make one accurate snippet/guide improvement | Compare following equal finalized windows, counts and mix. 100 is a proposed triage floor, not statistical significance or guaranteed uplift. |
| Search themes indicate repeated confusion, e.g. merge order, image-to-PDF sizing or local processing/hosting distinction | Improve practical guide or in-tool explanation using synthetic examples; link from relevant page | Reopen output with fixture and check readability, no privacy claim change; later evaluate page themes and clicks. |
| Query theme requests unavailable feature like OCR, Word conversion or true redaction | Clarify limitations and affected guidance; consider issue only if actual need and acceptance evidence | Do not advertise draft or unsupported tools. No invented demand/conversion estimates. |
| Locale-specific route receives mismatched query/theme or indexing exclusions | Verify correct canonical/hreflang and genuine translated content; investigate locale QA before publishing new pages | Exact locale tests and later property cohort review; don't infer ranking from translations alone. |

Minimum issue content: public URL + dated evidence state, reproducible symptom, hypothesis, proposed constrained change, acceptance/verification check and assigned owner; keep raw/search terms or private documents out of public issues. If evidence is insufficient, explicitly defer.

## Completion gates

Owner assigns reporting responsibility and approves cadence, verifies the exact apex property and obtains real baseline states. Reporting definition can be accepted independently, but **do not close #157 merely because a template or Pages proof exists** unless the tracker is explicitly changed to template-only scope. No Search Console account action or on-site instrumentation was performed.
