# PT-SEO-008 — Search Console setup and indexing readback

Status: **in progress; owner-account actions are pending**. A public crawl check cannot establish ownership, sitemap submission, Google indexing or Google's selected canonical. Do not mark the tracker task Done from this document or its readiness report alone.

## Property and sitemap

| Setting | Intended value |
| --- | --- |
| Property type | URL prefix |
| Exact property | `https://mypdfplace.de/` |
| Sitemap | `https://mypdfplace.de/sitemap.xml` |
| Hosting | Dedicated domain for the GitHub Pages PDF Tools project |
| Historical prerequisite report | `PT-SEO-008-public-readiness.json` (legacy property, October 26; not current migration evidence) |

The dedicated domain has been selected for PDF Tools only. Prefer this exact HTTPS URL-prefix property; an already verified `mypdfplace.de` Domain property in the owner's account may also cover it. Keep the old exact `https://akshat4112.github.io/pdf-tools/` prefix for migration observations, not the current sitemap submission. Do not select or modify the separate portfolio property. The old path-level property cannot use Change of Address; see the [migration runbook](../operations/custom-domain-migration.md).

## Public readiness evidence

2026-12-28: the dedicated apex is live at the exact source SHA `83628e308f60316338d44ab9a5e3bfe232feded6`, with [successful Pages deployment and post-deploy canary](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213). See the [dated credential-free readback](2026-12-28-domain-readback.json) for the exact release receipt, sitemap and robots layout. All **50/50** sitemap URLs were fetched without following redirects, returned HTTP 200, matched their exact release-receipt SHA-256, contained one self-canonical, nonempty title and description, and no blocking robots meta/header directive. Four representative legacy URLs returned direct 301 to the corresponding apex route; other legacy routes were not sampled in this readback. No Search Console property ownership, submitted sitemap, Google crawl/indexing or selected canonical has been verified; the owner-account gates below remain pending. The old project prefix is for separately observed migration status only.

The checked-in historical receipt compared a legacy build with the then-deployed inventory. It must not be interpreted as evidence that the custom domain is indexed. Reproduce both offline gates from the repository root, using each build before overwriting `dist`:

```sh
npm --prefix app ci
python3 -B -m unittest discover -s scripts -p test_search_console_readiness.py
npm --prefix app run build
python3 -B scripts/check_search_console_readiness.py --target legacy
PDF_TOOLS_CUSTOM_DOMAIN=1 npm --prefix app run build
python3 -B scripts/check_search_console_readiness.py --target custom
python3 -B scripts/check_search_console_readiness.py --target custom --live --check-legacy-redirects --output /tmp/pdf-tools-custom-readiness.json
```

The explicitly selected target is checked against its own sitemap and declared canonicals. The custom build must also declare the custom sitemap in its root robots file. The optional live mode sends credential-free bounded GET requests only to the selected public sitemap/routes and origin robots file. It does not follow redirects. The separate migration check observes a direct permanent 301/308 for each old listed equivalent to its exact new route, while independently checking new HTTP 200, canonical and robots state. The robots check recognizes only the exact simple generated wildcard allow-all layout (with the intended sitemap on custom); any competing group, directive, pattern, missing file or other layout requires manual review. This is not a simulation of Googlebot parsing or proof of crawl permission. Wrong destination, redirect on the current canonical route, an unsupported/missing robots policy or a failed fetch requires investigation. CI runs only offline checks for both targets; a live run is an explicit observation, not a recurring crawler.

For legacy deployment/rollback, select `--target legacy`; `/pdf-tools/robots.txt` does not govern that shared origin, and the portfolio's origin-root robots file remains separately owned. The dedicated site's controlling robots file is `https://mypdfplace.de/robots.txt`. Neither audit changes DNS, the portfolio, Google property ownership, submitted sitemaps or indexing.

## Owner-account steps remaining (not performed by public audit)

1. Sign in to Search Console using the intended site-owner Google account. First inspect the property selector: reuse this exact URL-prefix property if present, rather than creating a duplicate under another scope/account. Existing verified owner access may already cover it; read back that state.
2. If verification is required, choose HTML file verification and obtain Google's exact filename, bytes and required public URL. Do not invent a token. The expected project-root location maps to `app/public/<Google-provided-filename>.html`, copied unchanged by Vite to `dist/` and deployed at the dedicated domain root. If Google specifies a different property or URL, stop and resolve the property/method; do not modify the portfolio repository implicitly. HTML meta verification is an alternative only when explicitly selected from Google's verification options and supported in the static homepage source.
3. Review and deploy only the owner-provided public verification proof. Confirm its exact public content with a credential-free request, then click Verify and read back the ownership result. Keep the verification proof deployed. Never commit OAuth tokens, cookies, passwords or account recovery data. The intentionally public Google verification file/tag is distinct from these secrets.
4. In this exact property's Sitemaps report, submit the full sitemap URL above (or `sitemap.xml` when the UI already supplies the prefix). Reuse an existing submission if correct. Record the submitted URL, submission/read time, status, discovered-page count and any reported errors. An accessible XML file does not prove submission or processing success.
5. Inspect the priority URLs below. Record indexed-page results first; use Test live URL separately when needed. A successful live test is not proof of indexing or Google's selected canonical. Request indexing for representative changed URLs only when appropriate and permitted; repeated requests do not guarantee faster inclusion.

| Priority URL path beneath the property | Indexed result | Last crawl | User-declared canonical | Google-selected canonical | Live-test result / next action |
| --- | --- | --- | --- | --- | --- |
| `/` (property home) | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `merge/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `split/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `images-to-pdf/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `pdf-to-jpg/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `pdf-to-png/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `reader/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `pdf-to-text/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |
| `tools/convert/` | Pending account readback | Unknown | Pending readback | Unknown | Pending |

Use only public route URLs in inspections. Do not paste document names, text, file URLs, query/fragment state or private session information into Google or the tracker. Search Console setup adds no on-site analytics, tag manager or session recording.

## Completion evidence

Before Done, replace the pending account fields with dated observations: verified ownership for the exact property; confirmed sitemap submission and its reported status; priority URL Inspection records including unavailable/no-data states and any needed fixes. Keep this task In progress while sign-in or owner proof is missing. Index inclusion and rankings are not guaranteed. PR #67's hosted structured-data validation remains a separate open item.

## Primary references

- [Property types and URL-prefix scope](https://support.google.com/webmasters/answer/34592?hl=en)
- [Ownership verification methods and preserving proof](https://support.google.com/webmasters/answer/9008080?hl=en)
- [Build and submit a sitemap](https://developers.google.com/search/docs/crawling-indexing/sitemaps/build-sitemap)
- [Request crawling and understand its limits](https://developers.google.com/search/docs/crawling-indexing/ask-google-to-recrawl)
