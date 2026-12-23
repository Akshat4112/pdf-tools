# MyPDFPlace domain migration

The registered domain is **mypdfplace.de**. The project remains available at
`https://akshat4112.github.io/pdf-tools/` until the controlled cutover. The
portfolio at `https://akshat4112.github.io/` is a different site.

## Build and verification

`app/src/lib/siteConfig.ts` defines two approved deployment targets.
The default is the original project URL; the dedicated-domain target is selected
with `PDF_TOOLS_CUSTOM_DOMAIN=1`. Build paths, router, canonical URLs, language
alternates, static links, the privacy evidence and the exact-build canary use the
same selection. The GitHub Pages deployment workflow resolves the target from
the configured Pages base URL, rejects any other URL, and validates both builds
before publishing. The root artifact also supplies its own sitemap and robots.txt;
the legacy artifact does not modify the portfolio's origin-root robots file.

```bash
cd app
npm ci
npm test
npm run build
PDF_TOOLS_CUSTOM_DOMAIN=1 npm run build
PDF_TOOLS_CUSTOM_DOMAIN=1 node ../scripts/verify-custom-domain.mjs dist
PDF_TOOLS_CUSTOM_DOMAIN=1 npm run test:pages-ui -- customDomain.spec.ts productionPdfToJpg.spec.ts privacy.spec.ts --project=desktop-chromium
```

## Ordered cutover

1. Merge the dual-target change only after its legacy and custom-domain CI
   checks pass. Confirm the old deployed site is still working.
2. In the personal GitHub account's Pages verified-domains settings, obtain
   the exact TXT challenge for mypdfplace.de, then add only that TXT at the
   authoritative DNS provider. Verify ownership in GitHub. Do not assign the
   domain to the portfolio repository.
3. In **pdf-tools** repository Settings → Pages, custom domain, set
   `mypdfplace.de`. Configure DNS for the GitHub Pages apex and (if desired)
   the www alias following the [official instructions](https://docs.github.com/en/pages/configuring-a-custom-domain-for-your-github-pages-site/managing-a-custom-domain-for-your-github-pages-site).
   Remove only conflicting apex/www parking records and preserve unrelated DNS.
   Do not add a wildcard. This Actions-published site does not use a committed
   CNAME file for binding.
4. Trigger the deployment workflow on main after the project domain is bound.
   The target checks must resolve the dedicated URL and the new artifact must
   pass canary, individual locale routes, downloadable synthetic PDF conversion
   and the explicit privacy audit. Wait for DNS and the certificate to be ready;
   enable Enforce HTTPS. Do not accept a mismatched TLS certificate.
5. Check old and new home, English Merge, German Merge and Spanish Split
   directly; validate that old routes permanently redirect to their equivalents
   and the separate portfolio homepage is unchanged. Check new root robots,
   sitemap, canonicals, 404, absolute local assets, independent output reopen
   and real iPhone Safari download/preview. If deep redirects are not provided
   by the host, do not claim a completed SEO migration; investigate separately.
6. Verify the dedicated domain in Search Console and submit its sitemap. The
   old project's path-level property cannot use Google's Change of Address
   tool. Keep it for observation and do not move the portfolio's property.

No document-processing backend, analytics, account requirement or automatic
domain purchase is introduced by this migration.

Rollback if the cutover fails: restore the original project Pages binding,
restore the recorded DNS values only where this migration changed them, and
redeploy the legacy target. Preserve domain ownership and verification TXT.
