# PT-GROW-001 — Public repository discovery and honest metadata

## Public About readback (2026-12-25 UTC)

The repository is public. Read-only GitHub repository metadata reports:

- **Description:** `Free, open-source, privacy-first PDF tools that run directly in your browser. Merge, split, rotate, convert and manage PDFs without uploading files to a server.` Keep this accurate description.
- **Website (observed, stale):** `https://akshat4112.github.io/pdf-tools/`. The current canonical product destination is `https://mypdfplace.de/`. The portfolio at the original GitHub Pages origin is a separate site.
- **Topics (observed):** `browser-based`, `document-processing`, `open-source`, `pdf`, `pdf-edit-toolkit`, `pdf-editor-pdf`, `pdf-editor-sign`, `pdf-edtor`, `pdf-lib`, `pdf-lib-js`, `pdf-library`, `pdf-parser`, `pdf-processing`, `pdf-reader`, `pdf-tools`, `pdf-viewer`, `react`, `typescript`.

An administrator should use [the repository's About → Edit control](https://github.com/Akshat4112/pdf-tools) to set **Website** to `https://mypdfplace.de/` and remove exactly `pdf-editor-sign` (which can imply certificate signing) and the misspelled `pdf-edtor`. Preserve the other 16 observed topics and the accurate description. The expected topic set is the observed set above minus those two strings. Before saving, re-read the actual settings and preserve any legitimate later changes. This is repository discovery metadata, not DNS, Pages configuration or portfolio work.

No settings were changed by this readback. The GitHub publishing connector does not expose repository-settings writes. After the administrator changes them, re-read public metadata and the rendered README/About; do not close [#154](https://github.com/Akshat4112/pdf-tools/issues/154) until the actual accepted settings and contributor links are verified. No test issue, promotion or publication is required.

## Evidence-first README quality gates

- The hero and available-tool list align with the [23 implemented English entries](https://github.com/Akshat4112/pdf-tools/blob/2c3b79e7641d7833e49db97afc2a07667013ccfd/app/src/registry.ts). There are 50 indexable route artifacts, not 50 distinct tools; OCR, redaction, password protection/unlock, Office conversion and certificate signing remain unshipped. Supported compression and visual-signature tools are distinct from these unavailable features.
- The [live catalog](https://mypdfplace.de/#tool-catalog) and public information links use the canonical dedicated domain. The default local build retains the original project base; the dedicated-domain build has its own documented selection. See the [migration runbook](../operations/custom-domain-migration.md). GitHub Issues remains the active planning source; the former spreadsheet is an archive.
- The README banner is an original **brand social-card illustration, not an application screenshot**. Do not label it as mobile/browser QA evidence. Future UI screenshots must use synthetic PDFs, show an actual current build and exclude private user filenames and content.
- CI badges link to the actual repository workflows, and never claim user counts, audited security, ratings, GDPR/WCAG certificates or device support.
- Hosting requests and host IP metadata are distinguished from client-side document processing.
- On exact main `2c3b79e7641d7833e49db97afc2a07667013ccfd`, [Pages app checks](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531/job/159753035063) completed the install, lint, test, build and both-base verification steps; the [deploy](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531/job/159753742890) and [production canary](https://github.com/Akshat4112/pdf-tools/actions/runs/51680055531/job/159753882866) succeeded. These are exact prior hosted job results, not a new rendered GitHub README or native-device check.
- Reviewer: inspect the rendered README/About image and links, check relative paths, confirm source/license and contribution/support links, and follow the current Node 24 clean-checkout commands in [CONTRIBUTING.md](../../CONTRIBUTING.md) and [README](../../README.md).
- Existing PT-OPS-002 tracks public GitHub Issue templates; avoid duplicating that work here.

## Remaining acceptance work

- Administrator updates the two topics and stale Website field, preserving the description and legitimate topics.
- Verify public settings after saving and check rendered README/About links and artwork.
- Consider a separately privacy-reviewed, original synthetic UI screenshot later; the current main README preview is explicitly labeled artwork.
