# PT-SEO-010 — Crawlable English/German URLs: implementation contract

Status: **bounded German rollout and four-page Spanish pilot are live on the dedicated domain; full translation, indexing and final release acceptance are not complete.** The published German catalog and eight tool pages have direct-load routes. PT-UX-005 supplies UI copy and accessible controls, but a language toggle alone is not an indexable German language variant. Emit German metadata and sitemap entries only for the explicit, reviewed route set below.

The current canonical base is `https://mypdfplace.de/`; the former `/pdf-tools/` deployment prefix is historical and migration redirects are checked separately. For the live four-page Spanish pilot, current evidence and the unresolved 28-day Search Console gate, see [PT-LOC-002](../testing/PT-LOC-002-spanish-pilot.md). No French rollout is approved.

## Published German route set

| English URL suffix | German URL suffix |
| --- | --- |
| `/` | `/de/` |
| `/merge/` | `/de/merge/` |
| `/split/` | `/de/split/` |
| `/rotate/` | `/de/rotate/` |
| `/delete-pages/` | `/de/delete-pages/` |
| `/extract-pages/` | `/de/extract-pages/` |
| `/organize/` | `/de/organize/` |
| `/images-to-pdf/` | `/de/images-to-pdf/` |
| `/pdf-to-jpg/` | `/de/pdf-to-jpg/` |

Suffixes above are relative to the active build base (dedicated-domain `/`; legacy `/pdf-tools/`). Standalone PDF-to-PNG, Reader, page numbers, watermark, text export, Document Info, and public help/trust/policy pages retain their English canonical URLs. Switching the German JPG workspace to PNG changes the export format, not the approved route set. A German catalog card may describe an English tool in German, but must label its destination English.

The eight tool-specific German browser suites cover direct/no-JS content and representative conversion or editing outputs, alongside the catalog test. This is not a claim that every error/progress state is translated, that all pages have been manually reviewed, or that physical devices or assistive technology have passed. The German Images-to-PDF margin, quota, invalid-image and retry feedback has focused regression coverage from [PR #324](https://github.com/Akshat4112/pdf-tools/pull/324). Broader real-device and accessibility acceptance remains separate. German JSON-LD is not implied by reciprocal language links.

## Existing acceptance details: Merge PDF

- The Merge pair has independent self-canonicals and reciprocal English/German/default alternatives. German metadata and no-JS guidance describe the same processing limits as the interactive workspace. German JSON-LD is deliberately omitted until translated schema is authored.
- Changing language within Merge updates the URL and interface without remounting the workspace. Selected files, order, active work and verified results stay in memory; filenames are rendered unchanged. Back/forward navigation between the pair follows the URL language.
- German navigation points to the approved German routes above. Other resources explicitly identify their English destination; untranslated policy content is not republished under a German URL.
- German guidance covers input/output formats, 50 MiB input and 300-page limits, order, a synthetic example, signature/form caveats, original/download preservation and reset boundaries. It does not claim OCR, redaction or secure operating-system memory erasure.
- Release review must verify direct/no-JS HTML, locale/metadata parity, one heading, desktop/mobile synthetic merge/download/reset, order/count, failure/cancellation recovery, preserved language-switch state, zero document-data requests/storage, and startup budgets. Code review and emulation do not replace native-device, legal or owner-account acceptance.

## Existing acceptance details: Split PDF

- Split has its own German direct-load/no-JS page, metadata, reciprocal language alternatives and sitemap entry. Language/history switching retains the selected file, mode, page-range expression, chunk size, active work and verified ZIP result without reloading the workspace.
- Authored guidance explains custom ranges, overlapping/omitted pages, fixed chunks with a shorter last part, one PDF per page, ZIP extraction, the single-custom-range warning, 50 MiB/300-page limits, signature/form caveats and reset boundaries. It does not promise immediate interruption of every background operation or secure operating-system memory erasure.
- A failed PDF-processing asset download can require reloading the page because the existing PDF.js worker fallback retains its failed setup. German guidance warns that a reload clears selection/settings; browser acceptance verifies recovery with a fresh selection. Recoverable configuration/quota errors are separately tested with settings retained and a successful adjusted retry.
- Acceptance covers all three modes with synthetic PDFs: independently read each downloaded ZIP member using qpdf to verify page counts and order; test invalid/backwards/out-of-bounds ranges, chunk errors, malformed input, processing failure and cancellation, locale continuity, no document-data requests/storage and existing startup budgets. Native-device, legal and owner-account acceptance remain separate release gates.

## Existing public URL contract

The shipped canonical English URLs now live under `https://mypdfplace.de/`, including tools, category, guide, help, privacy, limitations and trust routes. Legacy `https://akshat4112.github.io/pdf-tools/` project URLs are historical redirect sources, not current canonicals. The dedicated German equivalents use `/de/` and `/de/<path>/`; the Spanish pilot uses `/es/` and its three approved tool paths. Canonical routes must provide direct HTTP 200 including no-JS static HTML. Do not alter the separate portfolio origin's robots policy or another project's routes.

## Gate each language pair before indexing

1. **Translated content parity:** For each English indexable page, translate the page title, meta description, visible headings, no-JS article, navigation, key warnings, tool limitations and JSON-LD where appropriate. German content must be independently reviewed; duplicated English content under /de/ does not pass.
2. **Route/build:** Generate physical `dist/de/.../index.html` files. App hydration must recognize route locale without depending on localStorage and preserve tool selection, download/reset and keyboard behavior. The language switch must point to the equivalent route (fallback to language catalog only when no translated equivalent exists) and have meaningful accessible names.
3. **Canonical:** English page links to itself, German page links to itself, both absolute under the selected build's canonical base with trailing slash. Do not canonicalize a translated German page to English.
4. **Reciprocal alternatives:** Only for a *fully validated pair*, publish `hreflang="en"` and `hreflang="de"` on both pages, optionally `x-default` on the English default. Never publish missing/untranslated alternatives.
5. **Sitemap:** Include only actually shipped, indexable locale URLs in the sitemap. Hreflang sitemap annotations are optional; if used, parity and reciprocity must match HTML links. Preserve existing English routes and their indexability.
6. **Rendering and language semantics:** HTML root `lang` must match the rendered page. German tool content, limitations, privacy statements, keyboard labels and guide examples cannot be English just because the document `lang` is de. Avoid country redirects based on IP/browser settings.
7. **Checks:** Exact build tests for direct deep links, 404 paths, canonical/hreflang parity, sitemap uniqueness, static HTML without JavaScript, no accidental mixed-language metadata, browser language switching and synthetic local PDF downloads in both locales; test screen-reader labels and mobile state.

## Preparing an additional language

The shared published-route map is `PUBLISHED_LOCALIZED_PATHS` in `app/src/lib/localizedRoutes.ts`. Each entry names a locale and its canonical English route keys, currently `es: ['/', '/merge', '/split', '/images-to-pdf']` for the published four-page pilot. Any expansion requires separate evidence and owner authorization; no new entry or new language is added by this documentation update.

A new locale must have actual static pages, correct root language and self-canonicals, and the same exact language/URL alternate set on each sibling page. The build validator and deployed canary both compare the sitemap and page heads against the shared map. The canary still exercises the existing six English/German download workflows; a new pilot also needs its own functional and translated-copy acceptance.

## Safety rule pending rollout

**Do not add any further `/de/` route alias, German canonical, or reciprocal `hreflang` before that pair passes content and route parity.** Keep unapproved routes English-only rather than indexing a duplicate.

## Planned implementation slices

- Slice A: shared locale/path helpers and one testable bilingual catalog/content pair; prove locale survives direct load and no-JS.
- Slice B: extend localized page data and static prerendering to all shipped routes, with translated trust/legal text reviewed against existing actual technical claims.
- Slice C: reciprocal canonical/hreflang, sitemap, navigation switch, schema language and extensive browser/crawler regression; then hosted Search Console verification when credentials are available.

The route set above is the bounded release contract, not a claim that all implementation slices or human/account acceptance have shipped.
