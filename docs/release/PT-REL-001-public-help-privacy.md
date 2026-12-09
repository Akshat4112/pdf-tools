# PT-REL-001 — Public help, privacy and limitations pages

Status: **Published.** The technical copy is maintained separately from PT-QA-002 browser/device acceptance and publisher/legal review. These pages are not a GDPR certification.

## Pages and evidence
- `/pdf-tools/help/`: steps, links to the reviewed shipped tools, FAQ, support issue instructions (synthetic data only). Compare explains page-number matching and why metadata-only changes are outside its scope.
- `/pdf-tools/privacy/`: selected documents remain in browser; GitHub Pages asset/host requests and potential IP logging are distinct from processing. No on-site analytics or browser-based document persistence. Reset releases app references but is not guaranteed physical-memory erasure; browser downloads and OS print facilities are outside app control.
- `/pdf-tools/limitations/`: app-wide and tool-specific quotas, working formats, performance caveats, signature invalidation and potential feature loss. Compare and Compress document their narrower limits; image-only compression warns about text, fields and appearance loss. OCR, password protection/unlocking, permanent redaction and cloud processing are not shipped.
- Metadata and sitemap have individual public canonicals, and no-JS HTML contains useful text. Client SPA links and history work; information pages are lazy loaded so initial PDF catalog utility stays fast. English copy is explicit via `lang="en"`. The application takes its initial language from a published German or Spanish URL, otherwise English; the legal/help pages remain English.

## Claims review
- Local processing: `docs/security/PT-SEC-002-local-processing-audit.md`; verify no document uploads/logging with the active browser matrix and actual GitHub Pages boundary.
- MIT license: `LICENSE`. Do not state independent audit, absolute security, universal zero logging or all-platform support.
- Technical privacy notice is not a legal certification. Publisher identity/contact/controller disclosure and jurisdiction-specific legal requirements need review before calling it legally complete.
- The public issue URL is not private support. No user file samples or real identifiable information should be posted there.

## Verification
- Existing Vitest and Playwright coverage exercises canonical allowlists, static HTML and disclosures. The public-copy unit tests pin the current route and warning distinctions.
- The December 9 review checked the hosted Help, Privacy and Limits routes against the successful Pages receipt for `936b0ed6d7f0aacfebaed1c63378656e119f07a8` and checked the tool behavior against the same source revision. Merge/deploy verification for updated copy is separate.
- Existing CI gates cover privacy, security, full UI and performance. Merge only on reviewed exact head with green checks; PT-QA-002 manual review may still constrain release acceptance.
- PT-TRUST-002 should reuse these public pages, while PT-UI-003 should link them from the site-wide footer instead of inventing legal/verification badges.
