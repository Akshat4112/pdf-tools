# PT-OPS-002 — Public feedback and issue templates

Status: both templates are merged and present on main. Source/schema and non-native deployed helper review completed below; signed-in GitHub chooser verification remains pending.

The public [issue chooser](https://github.com/Akshat4112/pdf-tools/issues/new/choose) offers a **Bug report** form and a **Feature request** form plus links to Help, Trust and the GitHub Security page. No email inbox, confidential upload channel, analytics, or application code is introduced.

Both issue forms prominently explain that GitHub Issues are public; require acknowledgements against private PDFs, real document text, identifying filenames, credentials, document hashes/job identifiers, logs and sensitive screenshots; and forbid posting vulnerability details. The Security link only tells visitors to check whether private vulnerability reporting is available: it does not claim it is enabled.

Bug reporting asks for the affected implemented tool, browser/version, OS/device, synthetic reproducible steps, expected/actual result and synthetic-input type. Feature reporting asks for the problem, desired behavior, category, optional workarounds and privacy/accessibility considerations. **Never require actual source documents or promise that a requested feature will ship.**

## Acceptance checks

1. Run `cd app && npx vitest run src/__tests__/issueForms.test.ts`. The source test guards field IDs, required privacy confirmations, links and chooser configuration.
2. After merge, open [GitHub's public issue chooser](https://github.com/Akshat4112/pdf-tools/issues/new/choose) and inspect the rendered fields (including mandatory acknowledgements) of each form without submitting anything private.
3. Confirm the Help, Trust and Security links resolve and that unrestricted blank issues are disabled. Check Security settings separately; a generic security tab is not a guaranteed confidential channel.
4. Do not submit a test issue. Inspect the signed-in chooser and each required input/checkbox without posting. No real user files, filenames or private logs are acceptable.

GitHub ultimately stores public submissions. The warnings cannot enforce redaction of pasted documents. Maintainers should monitor for accidentally disclosed sensitive data and follow GitHub procedures.


## Source and live helper verification (2026-12-28)

PR #415 already merged the actual in-app workflow; there is no second
support editor. The current reviewed source revision was
`83628e308f60316338d44ab9a5e3bfe232feded6`. Open the report deliberately from an implemented
tool or its failure panel. The formatter accepts only registry tool ID,
public source release/build revision and enumerated error code; reproduction
starts blank and remains an editable in-memory draft. It does not read
document bytes, names, contents, document hashes, job objects, thumbnails,
browser metadata or raw errors. Its public build revision is supplied by the
CI build, not a document fingerprint. No semantic version is invented.

A non-native Chromium browser visit to deployed [EN Merge](https://mypdfplace.de/merge/),
[DE Merge](https://mypdfplace.de/de/merge/), and
[ES Merge](https://mypdfplace.de/es/merge/) showed the matching
`83628e308f60316338d44ab9a5e3bfe232feded6` public build revision, local warning and blank
reproduction prompt in all three languages. The EN synthetic text edit was
discarded on close/reopen; the link used the fixed public bug-form URL,
new tab, noopener/noreferrer, no-referrer, and had no draft query parameter.
No documents were loaded, no clipboard contents were read or changed, and
no report/issue submission occurred during this live readback. The existing
actual-route synthetic Playwright tests separately exercise explicit copy,
denied-copy fallback, context discard and privacy/network/storage behavior.

The live [GitHub chooser](https://github.com/Akshat4112/pdf-tools/issues/new/choose)
redirected to GitHub sign-in in the available cloud browser. **Do not mark
the signed-in chooser/render verification done.** The source form has all
23 implemented registry titles plus four general choices, exact required
fields, and two individually mandatory privacy acknowledgements on each
form. The source contract is covered by expanded tests; it is not a
substitute for the GitHub-hosted form renderer.

Manual support instructions: paste only the locally reviewed text into the
English “Reproduction steps using synthetic data” form field. Enter required
browser/version, operating system/device, expected behavior, actual
behavior, and input category manually. Prefer the public enumerated error
code; do not attach a PDF or disclose document hashes, job identifiers,
credentials, personal data or security vulnerability details. The link does
not send the draft; publishing a public issue remains the person's explicit
action.

Remaining gates: signed-in preview of both forms (no submission), physical
native-device/accessibility acceptance where required, and exact-head CI for
the updated source-contract tests. Do not claim physical native clipboard
behavior from browser emulation or this readback.
