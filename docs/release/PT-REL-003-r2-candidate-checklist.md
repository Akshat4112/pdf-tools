# PT-REL-003: Release candidate for editor, forms and visual signatures

This change prepares the supported slice. A pull request or green staging build is not a release. Do not mark the release complete until the deployed artifact is verified.

## Current evidence

See the [2026-12-28 release gate refresh](PT-REL-003-r2-current-evidence.md) for the exact deployed artifact, verified route hashes, warning/output boundaries and remaining sign-off. Historical rollback information below is not the latest target.

## One-command local verification

From a clean committed candidate with the locked app dependencies, Chromium, qpdf and PyMuPDF installed, run `bash scripts/verify-r2-candidate.sh`. Record the commit and artifact receipt SHA-256 from the output. The command builds the candidate, runs its exact-artifact canary and executes focused desktop/mobile-emulated Chromium flows and independent readback. It does not publish to Pages or substitute for production or native-device tests.

Existing verified rollback baseline for this candidate series: `12db6585ebc8bf9bad4b8073898c6761169da457` ([Pages run 47913243242](https://github.com/Akshat4112/pdf-tools/actions/runs/47913243242)). The public `release-canary.json` matched this commit on 2026-12-08. Reconfirm the last green exact artifact before a merge; this entry is not a guarantee that historical artifacts will remain available.

## Rollback preflight (read-only)

From the Pages runs for `main`, pick the newest **previously deployed** commit whose Pages deployment, production canary and privacy smoke all succeeded. Skip canceled runs and commits that only passed PR checks. Record the current live commit from [the public receipt](https://akshat4112.github.io/pdf-tools/release-canary.json) and the target's full commit, run, artifact availability and expiry.

If the prior run's `github-pages` artifact still downloads, compare the ZIP's SHA-256 with the digest shown by GitHub. Inspect the contained `artifact.tar`: confirm that `release-canary.json` names the target commit, and that `sitemap.xml` and every indexed HTML file hash to the values in that receipt. The ZIP digest and the receipt digest are different checks. A checked archive is evidence of a candidate, not proof it was redeployed.

### If a production rollback is separately authorized

1. Confirm no newer Pages run is queued or deploying that could overwrite the rollback. If the prior successful run is eligible for a full rerun, use **Re-run all jobs** on that exact historical Pages run. [GitHub preserves the original commit and ref](https://docs.github.com/en/actions/how-tos/manage-workflow-runs/re-run-workflows-and-jobs); the build job creates a fresh artifact rather than relying on the old ZIP. Do not select **Run workflow** on today's `main` to target the historical commit. Do not rerun only the deploy job against an expired artifact.
2. If the historical run is not eligible, cannot build, or cannot deploy under current rules, stop and prepare a reviewed revert or recovery PR on `main`. Do not skip required checks, overwrite history or bypass deployment protections. For a recovery PR, the expected live receipt is the new merged commit, not the historical commit.
3. Verify the resulting deployment, exact public receipt, canary and privacy smoke. Check actual synthetic Edit, Fill Forms and visual Sign downloads and record the run, restored commit and reader results. A rerun or revert alone is not proof of restoration.

## Before merge

- [ ] Record the exact candidate commit and passing app, compatibility and startup jobs. Run the [output matrix](../qa/PT-QA-003-r2-output-matrix.md) and [local-data audit](../security/PT-REL-003-r2-local-data-audit.md).
- [ ] Confirm Help, Limitations and Privacy describe the same supported actions and where inputs are refused. Direct-load the editor, form and signing routes, follow their help links, and verify a valid local downloaded copy independently on each route.
- [ ] Keep unimplemented routes and features unpublished. Certificate signing, removing existing text, permanent redaction, broad metadata/XMP cleanup and unsupported form/annotation workflows remain out of scope. No German or Spanish editor or sign routes are published by this candidate.
- [ ] Run the [read-only rollback preflight](#rollback-preflight-read-only) and record the verified target before any production change.

## After separately authorized merge and deployment

- [ ] Wait for Pages deployment of the merged SHA and compare the public release receipt to that build. Confirm deployment rather than inferring it from a successful merge. Run the existing public smoke and then manually exercise /edit-pdf/, /fill-forms/ and /sign-pdf/ with synthetic inputs, checking Help and actual downloads on each route.
- [ ] Record native desktop and physical mobile results separately when available. Do not label emulation as a device pass.
- [ ] On failed smoke or fidelity/privacy regression, stop release sign-off. Follow the [authorized rollback procedure](#if-a-production-rollback-is-separately-authorized). Recheck the public SHA and core flows; report what remains open.

The full R2 release issue keeps its broader output-verification dependencies. This candidate implements current routes and documentation and provides a verification path; it does not mark untested future features, device checks or production deployment complete.
