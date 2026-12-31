# PT-EXT-001 — Optional processing backend decision brief

**Decision proposed: retain local-only, defer R5. No owner approval recorded.** Current repository baseline `e7f04ac2dd07f00bd57c701d39043fbabf27dce4` (repository-only recheck, December 31, 2026). [#231](https://github.com/Akshat4112/pdf-tools/issues/231) and all 19 implementation/validation/release tasks remain open and deferred. #220 (PT-REL-005) is not accepted; R5 is not a shortcut around R4. This document fills the product decision and budget/approval gap, not an architecture implementation or approved procurement.

## Existing binding decisions

- [PT-PD-001](../product/PT-PD-001-product-scope.md) sections 5–7: free static R1, optional R5 only with separate decision on upload, retention, providers, infrastructure, budget; commercial SaaS reopens hosting decision.
- [PT-PD-003](../product/PT-PD-003-data-lifecycle.md): current document data remains in browser memory; server processing explicitly out of scope. App cleanup is not physical memory erasure.
- [PT-PD-006](PT-PD-006-dependency-decisions.md): permissive dependencies by default; any other license or paid SDK requires explicit amendment before adding it. Prototype/independent output evidence precedes selection.
- [PT-REL-001](../release/PT-REL-001-public-help-privacy.md): technical privacy copy is not legal certification; publisher/controller/contact and applicable legal obligations still need review.
- The current [README](../../README.md) describes the released application as browser-local document processing, no account, subscription, paid export or forced watermark for released browser tools. Static host logging is distinct from document processing. GitHub Pages serves frontend assets; Actions builds/tests synthetic fixtures, **not user documents**. No document backend, credentials, or authorization approved by these records.

## Options, decision and boundaries

| Option | Value | Tradeoff / decision |
|---|---|---|
| A — retain static local-only Pages | Free/no-login workflows; private document handling; no additional provider bill or user file custody. | Native/local format fidelity limits, no server-only AI/collaboration; finish current quality/acceptance backlog first. **Recommended now.** |
| B — separately hosted optional conversion service | Potential faithful Office, PDF/A or other validated conversion with independently measured quality. | New upload/data controller duties, infrastructure/SDK cost, abuse exposure, operational support. Existing local tools remain usable with backend unavailable; explicitly opt in per job. Consider only after #220, measured demand, actual quality gap, approval and accepted limits. |
| C — optional AI/document collaboration | Potential page-grounded assistance, sharing/signing/integrations. | Provider-specific privacy/terms, model quality and cost, identity/recipient consent, legal and lifecycle complexity. Separate affirmative decisions by purpose and provider; do not infer consent from B. |
| D — optional accounts/storage/billing / commercial hosting | Persistent authorized workspace or paid tiers if users demonstrably need them. | Persistent sensitive data, payments/tax/support obligations, migration and access/export/deletion lifecycle. Fresh business/hosting decision; never make local tools dependent on an account or paid export. |

A recommendation is not approval. No provider/platform/region, price, retention duration, budget ceiling, legal basis, accounts requirement, or host migration authorized; these values are deliberately unset. No current vendor quote or external deployment tested. Do not select or provision any service from this note, transfer documents, open accounts, install paid engines, contact vendors, enable analytics, modify DNS/host/credentials or execute billing.

## Approval checklist before implementation

| Owner decision / review | Required record before action |
|---|---|
| Product and measured need | Which single optional feature solves an independently measured local limitation, expected use from actual demand, local alternative, explicitly excluded capabilities (faithful conversion, AI, sharing, accounts each separately opted in). |
| Upload model | Exact data categories, endpoint purpose, approved provider and processors, permitted document types and destination region. Visible pre-upload explanation and affirmative user consent per purpose; no silent cloud fallback and no upload during page load/local use. |
| Retention and deletion | Explicit input/output/temp/cache/backups/metadata TTLs, deletion-on-request, failed/cancelled job cleanup, meaningful verified deletion evidence and honest exceptions. No document names/text/content or secrets in telemetry or logs. |
| Provider/legal approval | Publisher/controller identity, applicable privacy notice, processor/terms, data location/transfers/subprocessors, no training or reuse without separately approved basis, supported rights/export/deletion; review by qualified owner/legal adviser. Review SDK/license, fonts, model and data rights; do not assume MIT covers providers. |
| Security/identity | Independent security review and documented risk boundaries, per-job access, authorization/revocation, resource and abuse limits, server-side secrets, incident response and data-isolation/deletion tests. No credentials in static assets; no arbitrary document-driven external actions. |
| Financial/host approval | Exact proposed separate service and hosting region, current quotes, usage limits, maximum monthly spend and approval for overages, operational staffing, monitoring and rollback. Pages local-only fallback preserved. If monetized, explicitly approve a suitable commercial host/migration and review its terms. |
| Evidence and sign-off | Exact approved scope and version, independent conversion/AI correctness, privacy and resource evidence, native browser/device/AT checks, release and rollback readiness; signed or recorded owner acceptance. A prototype or green generic CI does not equal approval. |

## Cost worksheet (no estimates masquerading as prices)

Collect measured processing time, worker CPU/RAM, peak concurrency, per-job input/output/temp bytes, egress, storage-days, requests, optional licensed SDK charges, AI tokens (only after separate consent) and operator/support time using authorized synthetic corpus. Validate exact provider pricing and taxes only when a specific proposal is authorized. 

Monthly scenario cost = fixed host/queue/storage/account charges + measured job compute × expected jobs + storage-time + outbound transfer + licensed per-use/per-seat or AI token costs + support/monitoring allowance + applicable tax. Record low/expected/high usage, cost per successful output, failures/retries and a maximum monthly billed exposure. A workload assumption is not actual demand. No trial or “free” plan with unapproved overage exposure; quotas/cost ceilings and stop behavior must be independently verified before real use. Local-only baseline does not justify claiming all current hosting/domain costs are zero; this brief budgets **no additional R5 spend** until approval.

## Dependency inventory and release order

Exact literal issue dependencies rechecked against all 20 live R5 tracker issues on December 31, 2026. All tasks below are open; tracker import status is Deferred. After owner approves #231, the conceptual order is: common API and privacy/worker foundations (#233/#234/#237); authentication/cost controls (#236); only specifically approved feature lanes (conversion #235/#241/#240/#239; AI #242/#238/#243/#246; sharing/signature/cloud #245/#247/#244/#248/#251); end-to-end gates (#249), separate deploy approval (#250). Cross-lane ordering follows the literal dependencies. #249 currently depends on all listed feature gates: if some are not approved, revise scope/acceptance transparently with owner agreement rather than bypassing issues or silently treating unavailable features as passed.

| Issue | Scope | Literal prerequisite | Decision |
|---|---|---|---|
| [#231](https://github.com/Akshat4112/pdf-tools/issues/231) | PT-EXT-001 — Approve optional processing backend | PT-REL-005 | Deferred; no implementation |
| [#233](https://github.com/Akshat4112/pdf-tools/issues/233) | PT-EXT-002 — Define API jobs and processing contracts | PT-EXT-001 | Deferred; no implementation |
| [#234](https://github.com/Akshat4112/pdf-tools/issues/234) | PT-EXT-003 — Build sandboxed processing workers | PT-EXT-002 | Deferred; no implementation |
| [#237](https://github.com/Akshat4112/pdf-tools/issues/237) | PT-EXT-004 — Implement upload consent and retention deletion | PT-EXT-002, PT-PD-003 | Deferred; no implementation |
| [#236](https://github.com/Akshat4112/pdf-tools/issues/236) | PT-EXT-005 — Add authentication quotas and abuse controls | PT-EXT-003, PT-EXT-004 | Deferred; no implementation |
| [#235](https://github.com/Akshat4112/pdf-tools/issues/235) | PT-EXT-006 — Integrate faithful Office to PDF pipeline | PT-EXT-003, PT-EXT-005 | Deferred; no implementation |
| [#241](https://github.com/Akshat4112/pdf-tools/issues/241) | PT-EXT-007 — Integrate advanced PDF to Office reconstruction | PT-EXT-003, PT-EXT-005 | Deferred; no implementation |
| [#240](https://github.com/Akshat4112/pdf-tools/issues/240) | PT-EXT-008 — Implement PDF/A conversion and validation | PT-EXT-003, PT-EXT-005 | Deferred; no implementation |
| [#239](https://github.com/Akshat4112/pdf-tools/issues/239) | PT-EXT-009 — Implement URL website to PDF capture | PT-EXT-003, PT-EXT-005 | Deferred; no implementation |
| [#242](https://github.com/Akshat4112/pdf-tools/issues/242) | PT-EXT-010 — Define AI data model evaluation and consent | PT-EXT-001, PT-EXT-004 | Deferred; no implementation |
| [#238](https://github.com/Akshat4112/pdf-tools/issues/238) | PT-EXT-011 — Implement page-grounded PDF chat | PT-EXT-010, PT-EXT-005 | Deferred; no implementation |
| [#243](https://github.com/Akshat4112/pdf-tools/issues/243) | PT-EXT-012 — Implement summaries and translation | PT-EXT-011 | Deferred; no implementation |
| [#246](https://github.com/Akshat4112/pdf-tools/issues/246) | PT-EXT-013 — Implement grounded question generation | PT-EXT-011 | Deferred; no implementation |
| [#245](https://github.com/Akshat4112/pdf-tools/issues/245) | PT-EXT-014 — Implement secure file sharing | PT-EXT-005 | Deferred; no implementation |
| [#247](https://github.com/Akshat4112/pdf-tools/issues/247) | PT-EXT-015 — Integrate signature requests and tracking | PT-EXT-005, PT-EDIT-008 | Deferred; no implementation |
| [#244](https://github.com/Akshat4112/pdf-tools/issues/244) | PT-EXT-016 — Evaluate certificate-based PDF signing | PT-EXT-005, PT-EXT-015 | Deferred; no implementation |
| [#248](https://github.com/Akshat4112/pdf-tools/issues/248) | PT-EXT-017 — Add Drive and Dropbox import export | PT-EXT-005, PT-EXT-014 | Deferred; no implementation |
| [#251](https://github.com/Akshat4112/pdf-tools/issues/251) | PT-EXT-018 — Plan cloud workspace accounts and billing | PT-EXT-005, PT-EXT-001 | Deferred; no implementation |
| [#249](https://github.com/Akshat4112/pdf-tools/issues/249) | PT-EXT-019 — Validate optional backend end to end | PT-EXT-006, PT-EXT-007, PT-EXT-008, PT-EXT-009, PT-EXT-012, PT-EXT-013, PT-EXT-014, PT-EXT-016, PT-EXT-017, PT-EXT-018 | Deferred; no implementation |
| [#250](https://github.com/Akshat4112/pdf-tools/issues/250) | PT-EXT-020 — Deploy optional services and approved tools | PT-EXT-019 | Deferred; no implementation |

## R5 release holds

- #220/#221 are still open: no new R4 format approval. The newly recorded [HWP/HWPX and Pages deferral](../spikes/PT-CONV-019-022-hwp-pages-deferral.md) retains zero approved source versions pending review; this is not approval for backend processing. #231 does not change public claims or the product's local-only boundary.
- #234/#236/#237 require independent privacy/security/resource acceptance before any real document transfer; #249 verifies each authorized feature, cost and incident/deletion behavior before #250. This brief is not such evidence.
- No backend host or secrets in Pages, no live document processing in CI, no silent upload or on-by-default AI, cloud storage, account, signature request or payment. Keep the existing browser-local app working when optional services are disabled/unavailable.
- No security, legal, certificate or regulatory compliance claim based on this plan. No external actions, test deployments, service setup or contacts occurred. No issue closure requested.
