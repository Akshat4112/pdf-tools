# PT-REL-003: Release candidate for editor, forms and visual signatures

This change prepares the supported slice. A pull request or green staging build is not a release. Do not mark the release complete until the deployed artifact is verified.

## One-command local verification

From a clean committed candidate with the locked app dependencies, Chromium, qpdf and PyMuPDF installed, run `bash scripts/verify-r2-candidate.sh`. Record the commit and artifact receipt SHA-256 from the output. The command builds the candidate, runs its exact-artifact canary and executes focused desktop/mobile-emulated Chromium flows and independent readback. It does not publish to Pages or substitute for production or native-device tests.

Existing verified rollback baseline for this candidate series: `12db6585ebc8bf9bad4b8073898c6761169da457` ([Pages run 47913243242](https://github.com/Akshat4112/pdf-tools/actions/runs/47913243242)). The public `release-canary.json` matched this commit on 2026-12-08. Reconfirm the last green exact artifact before a merge; this entry is not a guarantee that historical artifacts will remain available.

## Before merge

- [ ] Record the exact candidate commit and passing app, compatibility and startup jobs. Run the [output matrix](../qa/PT-QA-003-r2-output-matrix.md) and [local-data audit](../security/PT-REL-003-r2-local-data-audit.md).
- [ ] Confirm Help, Limitations and Privacy describe the same supported actions and where inputs are refused. Direct-load the editor, form and signing routes, follow their help links, and verify a valid local downloaded copy independently on each route.
- [ ] Keep unimplemented routes and features unpublished. Certificate signing, removing existing text, permanent redaction, broad metadata/XMP cleanup and unsupported form/annotation workflows remain out of scope. No German or Spanish editor or sign routes are published by this candidate.
- [ ] Check the prior verified Pages deploy and record its full SHA and available rollback path before any production change.

## After separately authorized merge and deployment

- [ ] Wait for Pages deployment of the merged SHA and compare the public release receipt to that build. Confirm deployment rather than inferring it from a successful merge. Run the existing public smoke and then manually exercise /edit-pdf/, /fill-forms/ and /sign-pdf/ with synthetic inputs, checking Help and actual downloads on each route.
- [ ] Record native desktop and physical mobile results separately when available. Do not label emulation as a device pass.
- [ ] On failed smoke or fidelity/privacy regression, stop release sign-off. Follow the established Pages rollback procedure to the prior verified artifact or revert the change through a reviewed PR. Recheck the public SHA and core flows; report what remains open.

The full R2 release issue keeps its broader output-verification dependencies. This candidate implements current routes and documentation and provides a verification path; it does not mark untested future features, device checks or production deployment complete.
