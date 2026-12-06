# Spanish pilot acceptance (PT-LOC-002)

This bounded pilot covers the Spanish catalog and three published workspaces: **Unir PDF**, **Dividir PDF**, and **Convertir imágenes a PDF**. English and German remain available. No other tools are presented as translated; the Spanish catalog links to the larger English catalog, and the navigation labels English-only destinations. There is no language persistence, automatic locale redirect, change to file quotas or additional data collection.

## Technical release gates

- The four approved Spanish paths have physical Spanish HTML pages with useful no-JavaScript instructions, self-canonicals, exact reciprocal English, German, Spanish and English-default links and sitemap inclusion. Other routes still follow their prior English/German publication scope.
- Spanish and German interface dictionaries load only for the corresponding locale. English startup does not fetch either. Loading the selected dictionary before the first localized render or committing a language switch prevents an English flash. An unsuccessful direct import presents a localized recovery message and a deliberate English link. An unsuccessful in-app selection keeps the existing language and workspace.
- Automated checks use synthetic inputs and verify localized controls, representative malformed inputs, selected page ordering, intact filenames, correction and retained selections, PDF/ZIP reopening and reset. The existing bilingual suites and startup budgets remain in force. Browser emulation is not physical-device, screen reader or native-share evidence.

## Measurement after indexing

No analytics or submission are added by the pilot. With authorized access, inspect the four URLs in Google Search Console after deployment and record which are indexed with the intended self-canonicals. Start a 28-day observation after indexing; record clicks and impressions separately for each pilot URL, and use the findings and localized recovery/support feedback before deciding whether to expand beyond those paths. No ranking or launch date is promised.
