# PT-REL-003: Release candidate for editor, forms and visual signatures

This change prepares the supported slice. A pull request or green staging build is not a release. Do not mark the release complete until the deployed artifact is verified.

## Before merge

- [ ] Record the exact candidate commit and passing app, compatibility and startup jobs. Run the [output matrix](../qa/PT-QA-003-r2-output-matrix.md) and [local-data audit](../security/PT-REL-003-r2-local-data-audit.md).
- [ ] Confirm Help, Limitations and Privacy describe the same supported actions. Direct-load the editor, form and signing routes, follow their help links, and verify a valid local downloaded copy independently on each route.
- [ ] Keep unimplemented routes and features unpublished. Certificate signing, removing existing text, permanent redaction, broad metadata/XMP cleanup and unsupported form/annotation workflows remain out of scope. No German or Spanish editor or sign routes are published by this candidate.
- [ ] Check the prior verified Pages deploy and record its full SHA and available rollback path before any production change.

## After separately authorized merge and deployment

- [ ] Wait for Pages deployment of the merged SHA and compare the public release receipt to that build. Confirm deployment rather than inferring it from a successful merge. Run the existing public smoke and then manually exercise /edit-pdf/, /fill-forms/ and /sign-pdf/ with synthetic inputs, checking Help and actual downloads on each route.
- [ ] Record native desktop and physical mobile results separately when available. Do not label emulation as a device pass.
- [ ] On failed smoke or fidelity/privacy regression, stop release sign-off. Follow the established Pages rollback procedure to the prior verified artifact or revert the change through a reviewed PR. Recheck the public SHA and core flows; report what remains open.

The full R2 release issue keeps its broader output-verification dependencies. This candidate implements current routes and documentation and provides a verification path; it does not mark untested future features, device checks or production deployment complete.
