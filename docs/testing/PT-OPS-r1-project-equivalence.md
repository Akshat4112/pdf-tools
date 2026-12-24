# R1 project-isolation equivalence experiment (draft-only)

**Do not change the required serial R1 check on the basis of this document.**
The existing `checks.yml`, Playwright configs, test files, required checks,
custom-domain job, fixture-corpus job, compatibility, startup and Pages
release remain unchanged. The additional PR-only workflow is evidence for one
reviewed draft; not a new provider, production switch, or release acceptance.

## Observed bottleneck and proposed experiment

Prior exact main `8c04747f8b0df5a1f74897ae4081eac6c9629ab4` (successful
[checks 51607127987](https://github.com/Akshat4112/pdf-tools/actions/runs/51607127987),
[app job 159509986193](https://github.com/Akshat4112/pdf-tools/actions/runs/51607127987/job/159509986193))
ran from 14:42:40 to 15:15:20 UTC on 2026-12-24: 32m40s. The R1 step occupied
14:50:09.896 to 15:14:45.024 (24m35.1s, 854 selected; 835 passed, 19 skipped).
Other measured step intervals: standalone canary 23.9s, unit 27.0s,
TypeScript 9.4s, build 10.0s, reader setup 17.1s, empty workspace browser
checks 126.2s, image-engine browser suite 30.8s. These are one hosted run's
log timestamp differences, not guaranteed future elapsed times. Current main
`7a346d975de48998a6683376fd2fd84ba6c59221` was still running R1 in checks
51612812615 at inspection; its total duration has not been measured here.

The one-time proof uses three **concurrent isolated hosted runners**: an
explicit serial reference (both projects, same order/configuration), desktop
Chromium, and Pixel 7 Chromium emulation. No workers compete for the same
memory or port.
Each runner uses the existing Playwright `v1.58.2-noble` container, Node version
from `app/package.json`, exact lock, ordinary notice/build steps, Chromium
executable check, qpdf/unzip, pinned PyMuPDF 1.28.0 and Pillow 13.0.0, legacy
base and generated exact-GitHub-SHA receipt. The dedicated canary environment
variables are not exported into R1, retaining its original skip semantics.
Workers remain 1, no `fullyParallel`, retries, test filters, timeouts, emulation,
assertions or test exclusions are changed. Each actual command uses the same
`npm run test:pages-ui -- --max-failures=1 --grep-invert …`, with a secondary
JSON reporter in all three proof modes, and an exact project selector only in
the two project modes. The original mandatory serial R1 run remains unchanged
and continues independently on the same draft merge commit. All existing static
and visual/privacy gates remain; the new runners do not upload any artifacts.

## Exact membership and admission evidence

On local source at `7a346d975de48998a6683376fd2fd84ba6c59221`, with the locked
Playwright client and built legacy dist, actual `--list` reports showed:

| Selection | Unique test IDs | Static skipped expectations | Sorted ID SHA-256 |
| --- | ---: | ---: | --- |
| Original both projects | 860 | 14 | `ab0866855c2632cd5dc35758c6ee90954b5532a7c54c288e2a90212cc6cccd7f` |
| desktop-chromium | 430 | 7 | `9fb37e83499062a932decdff8bf1d8e0e65485d76d37cfc5398f72df0eb60ad7` |
| mobile-chromium | 430 | 7 | `410fb2b0c1b5fd0778158c2896cffe97017cdf8ad4ed04000f71adb8d3802eeb` |

`CI=true GITHUB_ACTIONS=true node scripts/verify_r1_project_equivalence.mjs --list-only`
verified the exact original/partition equality, disjoint IDs and static skip
expectations. This is selection evidence, not execution evidence. A runtime
skip can increase the actual skipped count. In each proof runner, the script
first repeats all three lists, verifies the exact current serial command and
report configuration, and checks the original ID multiset against both
partitions. It then verifies that the actual project's report contains exactly
its expected IDs, intentional static/runtime skips, one successful execution per passing case, a real skipped result for every
runtime skip (only originally static skips may have zero results), no missing,
unexpected or flaky cases, and corresponding totals. The reference mode
validates every original ID; each project mode validates its own exact IDs.
The five Node tests check failure on changed/filter-suffix/config, missing,
duplicate or reassigned IDs, runtime skip with no result, failed execution,
and same-count/different-identity outcome swaps. Each of the three concurrently
running matrix modes emits its own unique digest outputs; the final gate
requires all three to succeed and compares serial-reference and separate-mode
SHA-256 digests of sorted `[test ID, pass/skip outcome]` pairs per project,
including the original-selection digest. Missing or unequal outputs refuse
the gate; no fail-fast or continue-on-error bypass. Raw reports are temporary
(outside checkout), removed on success/failure, and never uploaded. Summaries
contain only counts, project names and digests. The proof does not touch production data or documents.

## Review before any production workflow change

1. On the exact same draft/merge commit, require the existing mandatory serial
   R1 and the new three-mode proof to be fully green. The aggregate must confirm
   exact per-ID serial-reference vs separate-project runtime outcomes, not equal
   totals alone. Also compare the unchanged mandatory serial count with the
   independent serial-reference counts as a sanity check; use actual same-head
   hosted evidence, not the local list or stale prior counts.
2. Compare timing including runner setup, queue time and critical path. Two
   roughly 12-minute project runs plus duplicated 1–2 minute setup suggest an
   estimated 14–16-minute critical path **if** future serial R1 is replaced
   after acceptance (vs 32m40s prior); the one-time proof itself adds a separate serial reference and both project
   runs, about 50–55 extra runner-minutes (estimated) while mandatory serial
   remains; the three proof modes run concurrently rather than waiting on the
   reference. It can increase queue pressure and is not a speed improvement
   on its own. Do not claim savings
   until measured. Additional runner minutes and concurrent jobs may matter
   during a large PR swarm. A second proof is needed if the runner/lock/config
   or assertion membership changes unexpectedly.
3. For any subsequent replacement proposal, preserve existing named preflight,
   exact standalone canary, dependency audit, image-engine, visual uploads,
   custom-domain and corpus steps; preserve existing required check context by
   an explicitly fail-closed aggregate over preflight and both project jobs.
   Confirm actual branch-protection/ruleset status contexts with the owner;
   required status and deployment gates are unchanged in this draft. No merge
   or production switch until independently reviewed exact hosted evidence.

No physical native-device, assistive-technology or release approval is implied.
