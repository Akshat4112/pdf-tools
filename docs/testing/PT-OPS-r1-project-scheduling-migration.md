# R1 project scheduling migration and bounded rehearsal candidates

**Local-only review candidates, not an approved production switch.** The
existing remote `checks.yml` remains in force. The prior draft #534 is evidence,
not an authorization to change CI. The current public rule/context readback
was independently verified; retain all voluntary quality gates, do not change
settings, and require fully green current main and independent review before
any draft publication. Rehearsal must prove exact same-head equivalence before
reference removal and final adoption.

## Observed equivalence and measured timing

Draft [#534](https://github.com/Akshat4112/pdf-tools/pull/534), exact head
`a10e7f370e906940175da482094e1072141e42e8`, completed all 18 registered workflows
successfully. Its [proof run 51616272218](https://github.com/Akshat4112/pdf-tools/actions/runs/51616272218)
compared exact test IDs and each executed pass/skip outcome on the same merge
commit and build. The final gate succeeded (job 159554228654). The unchanged
[mandatory checks 51616272217](https://github.com/Akshat4112/pdf-tools/actions/runs/51616272217)
also completed, including its broad serial R1 job 159540636832, with the same
860 selected, 841 passed and 19 skipped. The three proof jobs reported:

| Hosted mode | Selected | Passed / skipped | Browser stage (log elapsed) | Whole runner job (log elapsed) |
| --- | ---: | --- | --- | --- |
| Serial reference 159540636466 | 860 | 841 / 19 | 21m40.0s | 22m53.5s |
| Desktop Chromium 159540636737 | 430 | 420 / 10 | 12m23.6s | 13m42.7s |
| Pixel 7 Chromium emulation 159540636743 | 430 | 421 / 9 | 12m29.1s | 13m49.4s |

Both project outcome digests exactly matched the serial reference:
desktop `e41cb2050f2cbe5f205960d19a3679bd3022a0167c6089fe623077728716b10c`,
mobile `c4d5282905d6dece497cb098c0c0b27c4f308c7675b2e8e25ce1711b565f5957`.
Timing is from runner log timestamps (2026-12-24), not a guaranteed future
service level. Browser-stage critical path decreased from 21m40 to 12m29
(9m11, about 42%); two separate browser stages together took 24m53, about
3m13 additional browser runner-minutes in that comparison. Complete project
jobs summed to 27m32 vs reference 22m54, about 4m38 extra runner-minutes for
repeated setup/parallel workload; the original mandatory app job was 32m54,
including 24m36 of R1 execution and its other gates. The one-time proof used
all three extra runners (50m26 logged runner time plus the short aggregate),
and was not itself a throughput improvement. The desktop/mobile runners
started about 1m35 apart; this queue variability can offset gains. A future
migration could finish the preflight and both projects concurrently (roughly
14–16m observed-scale critical path plus aggregate/queue), but no savings claim
for this new candidate until exact hosted timing. Costs depend on runner
billing/concurrency and actual queue. No new provider is added.

## Proposed workflow change and invariant checks

Both refreshed candidates have parent `a7ec1603be0d77cb4861d7c9aad8554f83b624bd`. Retain workflow
name `checks`, path `.github/workflows/checks.yml`, original `app` job ID and
exact display name `app checks (lint, test, build)` as final aggregate. The
preflight contains every original non-R1 step (31 steps, in the same order):
locked install/lint/units/types, supply-chain/build/capacity, public SEO/privacy/
contrast, pinned independent output readers, exact standalone canary, all
named browser/visual checks and their existing permitted artifact uploads,
image-engine, full/prod dependency audit and base/asset verification. The one
removed serial invocation is replaced by two isolated project runners. A
static receipt is taken at the former R1 boundary after all earlier original
steps; it covers every file path and exact byte in the built `dist` (including
canary receipt and static assets), current GitHub SHA and exact lock hash. Each
project rebuilds using identical locked setup and verifies the same full static
receipt before and after executing R1; aggregate requires both actual artifact
digests equal the preflight build. No static or document-bearing artifact
transfer is introduced.

Both project runners use the same Playwright 1.58.2 Noble image, existing
Node version-file, lock, notice/build, pinned PyMuPDF 1.28.0/Pillow 13.0.0,
qpdf/unzip and legacy base. Dedicated canary environment remains scoped to its
original standalone step. Execute the exact former `test:pages-ui` command and
filter, with `--max-failures=1`, project selector and extra JSON reporter only.
Playwright config/worker count (1)/timeouts/retries/profile/fixtures/test files
and all skip/acceptance rules unchanged. Each verifies exact list union and
unique identities, actual selected IDs and pass/skip outcomes; an originally
passed case needs an actual executed skip result to count as runtime skipped.
Only digest scalars and counts are reported, temporary raw JSON is removed,
no document uploads. The aggregate uses `if: always()` and separate explicit
success tests for both required dependencies; any failed/skipped/cancelled or
missing/invalid/mismatched build/selection/outcome receipt cannot pass.

All top-level workflow triggers, concurrency and permissions, custom-domain
and corpus jobs, and all other workflows (including compatibility, performance,
Pages deployment, privacy and canary) are unchanged. The former serial job
stopped later steps on an R1 failure; isolated project failure now does not
prevent the independent preflight or other project from finishing. Likewise
max-failures=1 applies independently to each project instead of stopping the
other project. The final required aggregate still fails, so this may collect
more evidence on a failure but cannot turn one into passing acceptance.

## Required context and deployment topology (current readback)

Source inspection found no other workflow `needs.app` or `workflow_run`
dependency. The independent `deploy-pages.yml` has its own job `checks-app`,
also displayed `app checks (lint, test, build)`; the build-site job depends on
that job and its own site-target, not on this `checks.yml` app job. That
existing push/main deployment topology remains unchanged: do not infer that
a push deploy waits for this broad R1 check merely from its header comment.

Independent read-only public API inspection on 2026-12-24 at main
`a7ec1603be0d77cb4861d7c9aad8554f83b624bd` reported HTTP 200 on
[branches/main](https://api.github.com/repos/Akshat4112/pdf-tools/branches/main):
`protected: false`, `protection.enabled: false`, required-status enforcement
off, required contexts/checks empty; and HTTP 200 on
[rules/branches/main](https://api.github.com/repos/Akshat4112/pdf-tools/rules/branches/main)
with active rules `[]`. No active required context or merge-queue rule was
reported by these responses. This is the current observed active configuration,
not an inference about disabled/evaluate-mode rules or future settings. The
owner requested no settings changes. Preserve the exact voluntary existing
workflow/job ID/name and quality gates; recheck current active configuration
before adoption, and hold if it changes or if the expected app context is not
visible on the exact draft. The duplicate deploy-pages display name does not
establish any new cross-workflow dependency. No access change or direct-main
bypass is part of this proposal.

## Bounded same-head rehearsal before adoption

Two local variants use the exact same latest parent and the same helper/tests/
documentation. The final candidate has only desktop/mobile matrix jobs. The
**temporary rehearsal variant differs only in `checks.yml`**: it adds the
`--serial-reference` third matrix mode, increases max-parallel to 3, exposes
four unique reference output digests and requires all reference digests in the
same fail-closed `app` aggregate: full static-build identity equals preflight
and both project builds, original selection equals both project selections,
and exact desktop/mobile per-ID pass/skip outcomes equal their corresponding
serial-reference digests. Both project modes and the reference run concurrently
with identical locked setup; no conditional success/skip. The helper admits
reference execution only with the explicit three-mode rehearsal matrix.

1. Require fully green current base (at inspection checks 51636568316 was
   in progress; compat 51636568286, Pages 51636568395, structured 51636568403
   green). Independently review both exact local variants. Publish only the
   temporary rehearsal as a draft if separately authorized; do not merge it.
   Current remote serial gate remains in force until reviewed adoption.
2. On that exact rehearsal PR merge SHA, require all original non-R1 preflight
   steps, both R1 projects and serial reference to succeed, all full build/
   selection/per-ID outcome digests to match, **and** every existing hosted
   workflow (including custom-domain, fixture/corpus and compatibility) to
   finish green. Record actual project/serial setup, execution, queue and
   runner-minute timing and visible app aggregate context. No raw JSON or
   document artifacts transferred. Fail closed on missing/cancelled/skipped/
   mismatched results or current-base changes; no manual success overrides.
3. After successful independent review of the exact rehearsal evidence, remove
   precisely the temporary serial matrix entry/max-parallel increase, reference
   outputs/env/comparisons and rehearsal success message (the prepared final
   `checks.yml`; helper/tests/docs remain byte-identical). This is a new commit
   and requires fresh exact hosted proof of **all** final checks, preflight and
   both R1 projects, with the final SHA's matching static-build and selection
   receipts, expected app context and unchanged relevant rule readback. The
   source/tests/config/dependencies must remain identical to rehearsal so its
   same-head outcome evidence still applies, while final artifact identity is
   separately recomputed because Git SHA changes. Review the removal diff and
   final hosted results independently; only thereafter consider merge/adoption.
   Keep original voluntary quality gates, no deployment solely on the local
   list/build proof or prior #534 evidence. If base, rules or scope changes,
   refresh/review and rehearse again where needed.

## Local candidate evidence (not hosted/adopted)

Locked local builds at the exact parent with `CI=true GITHUB_ACTIONS=true`
`GITHUB_SHA=a7ec1603be0d77cb4861d7c9aad8554f83b624bd` across the separately built
final and rehearsal local variants produced the identical full static digest
`0538e9f23ea1bc90c6c3278dd5624d238be4b855c7369d922b77479e6ab37726`,
including generated canary digest `670eebfe8ce5b5c500754260e1da038a9e4e9765f6b5182a536ea41c59551cf8`.
The current actual pinned Playwright list proof selected 876 unique IDs (438
per project, 7 static skip expectations each); exact union/disjoint equality
passed, selection digest `8169bbeb77211500b383716db6e794bdd6d36439231959df8658a949a2039f82`.
Runtime counts on this new source are not inferred from list/static skips.
Seven verifier tests passed in both variants, including full static byte/path/lock/commit and
missing/linked-file refusal; actual aggregate shell tested success plus ten
negative receipt/status cases in final and fifteen in rehearsal (additional
missing/mismatched reference build, selection and per-ID outcome cases). Original workflow YAML parsed and exact 31
non-R1 step equality verified (receipt at former R1 boundary), top-level,
custom/corpus and other workflow files byte-identical. Locked supply-chain
(125 packages), legacy locale build (50 routes), static capacity and privacy
checks passed. No new hosted execution, production deploy, branch-access
change, native-device or accessibility acceptance claim.
