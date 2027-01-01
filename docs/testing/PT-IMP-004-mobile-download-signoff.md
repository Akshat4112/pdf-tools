# PT-IMP-004 mobile download signoff

Use only synthetic fixtures. Record test date, deployed commit or Pages run, device, OS version, browser version, output name and result. An emulated phone browser does not verify the OS Downloads or Files UI.

Current reference deployment read back on 2026-12-28: [Pages 51869526213](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526213), commit `83628e308f60316338d44ab9a5e3bfe232feded6`, https://mypdfplace.de/. Recheck [release receipt](https://mypdfplace.de/release-canary.json) on the device run date because the site may change. The two linked public synthetic PDF inputs independently reopened on Dec 28: cover 1 page SHA-256 `6924f50b57779014c34bd32557c4035c4b452b1e77f7aa5a231bfdfa6ec6bac0`, appendix 2 pages SHA-256 `25e5302c305cc63f3c592df87a07a055e25754d9eec442557672f50cc89e6ef7`. This checks source fixtures only, not Android save/share or native Safari.

## Physical-device checklist

Run this once on a physical Android with Chrome to close the remaining Android checks. Repeat on physical iOS Safari only for a separate iOS regression pass; keep previous iPhone evidence separate.

1. Download the [one-page synthetic cover](https://mypdfplace.de/examples/cover.pdf) and [two-page synthetic appendix](https://mypdfplace.de/examples/appendix.pdf). In [Merge PDF](https://mypdfplace.de/merge/), put the cover first. Tap **Download**, go to Chrome Downloads or the device Files app, and reopen the saved PDF. Expect exactly three pages: `SYNTHETIC_COVER`, `SYNTHETIC_APPENDIX_1`, `SYNTHETIC_APPENDIX_2`.
2. In [PDF to PNG](https://mypdfplace.de/pdf-to-png/), export all three pages of that saved PDF. Download page 1 individually and also use **Download all as ZIP**. From device Downloads, open the PNG and unzip the ZIP. Confirm it contains three readable PNGs in page order, with the same cover and appendix markers. If the file manager cannot unzip, record that separately from a missing or invalid app download.
3. Check save guidance is visible beside results, including the [German PDF-to-JPG route](https://mypdfplace.de/de/pdf-to-jpg/). If the device Downloads or Files app offers Share, open its system share sheet and cancel without choosing a destination. Confirm the saved file still opens. If no Share action is available, mark it Not available and confirm direct Download still works.
4. App generation and Download should not open a share sheet or transfer a document. Report the browser/OS versions and results for PDF, individual PNG, ZIP, localized guidance and OS share/cancel separately. Do not copy document paths or screenshots with personal details into the issue.

## Native sharing gate

In-app native sharing is not enabled. Before enabling it, obtain physical-device signoff and separately verify an explicit Share gesture, files-only support detection, cancellation/unsupported cases, and an always-available Download fallback, with no document transfer unless the user chooses a share destination.

## Physical loaded-form acceptance (#349)

The compact filename/replacement implementation already shipped (#356). The remaining native check is not a request for a sticky control: confirm the chosen non-overlay layout stays usable while the on-screen keyboard and zoom are actually active. Repeat on physical mobile Safari and Android Chrome using only the invented input [F-005-form-acroform.pdf](https://raw.githubusercontent.com/Akshat4112/pdf-tools/83628e308f60316338d44ab9a5e3bfe232feded6/fixtures/pdf/F-005-form-acroform.pdf) (one page; SHA-256 `4ff343f21830efa7b0f3452a0d8c851147ae712ab6acfaa6e509ab62f9940c84`). It has text field `fullname` with initial value “Synthetic Person” and checkbox `subscribe` checked. A local current-source custom-domain mobile viewport Chromium preflight successfully loaded this exact fixture, edited both fields, preserved edits through cancellation and declining replacement, downloaded and independently reopened the changed values in PyMuPDF 1.26.6. This is only test-fixture feasibility, not native keyboard/zoom/OS acceptance. Copy/rename it on-device to a long invented filename below 120 characters (the app intentionally bounds display filenames), and retain a second copy called `second-synthetic.pdf`. Do not use any real personal form.

1. Open [Fill PDF Forms](https://mypdfplace.de/fill-forms/) in portrait. Select the long-named fixture. Verify compact filename row and Replace file button; main output/prepare actions are reachable without horizontal scrolling or obscuring fields.
2. Tap the text field; while the real on-screen keyboard is open, type `Synthetic Mobile Review`. Verify text input, labels/errors, and Prepare PDF remain reachable by scrolling (nothing covered by keyboard or safe area). Dismiss/reopen keyboard and rotate if supported; preserve the changed text. Uncheck `subscribe`.
3. Increase browser zoom/text scale to 200% where supported; record the exact mechanism and percentage, or **Not available** if native browser cannot expose that setting. Confirm no clipped focused labels, errors, controls or unreachable Prepare PDF; pan is not a substitute for reflow. Use physical keyboard navigation if available as a separate observation; record unavailable hardware/AT rather than assuming success.
4. Open Replace file and cancel the system picker: retain changed text and checkbox. Select the second fixture and decline discard confirmation: retain both edits and original filename. Do not select private files. Prepare, Download PDF, then reopen the saved PDF in Files/Downloads or a reader independent of the web app. Verify one page and displayed `Synthetic Mobile Review` with checkbox unchecked; original still shows its original values. Record if the reader cannot expose interactive fields distinctly from app output failure.
5. Keep original synthetic input and output separate, then Start over. No unexpected native share sheet, automatic transfer or external destination should open.

## Unfilled native acceptance record

Use a restricted owner-controlled record; public issue evidence may contain only aggregate pass/fail states, device/browser versions, dates, source SHA and synthetic fixture identifiers. No personal screenshots, paths or filenames. Mark **NOT RUN**, **PASS**, **FAIL**, or **NOT AVAILABLE** per case; missing evidence is never PASS.

| Physical case | Android Chrome | iOS Safari |
| --- | --- | --- |
| Device/OS/browser/date/current release receipt | NOT RUN | NOT RUN (new regression only) |
| PDF Download, OS Files/Downloads, 3-page reopen | NOT RUN | NOT RUN (new regression only) |
| Individual PNG and three-image ZIP download/reopen | NOT RUN | NOT RUN (new regression only) |
| German result guidance, system Share cancel/fallback | NOT RUN | NOT RUN (new regression only) |
| Fill Forms compact long filename / replace picker cancellation | NOT RUN | NOT RUN |
| Fill Forms keyboard open, focus/scroll / 200% native zoom and safe area | NOT RUN | NOT RUN |
| Fill Forms Prepare/Download/reopen and independent values | NOT RUN | NOT RUN |

Prior physical iPhone download evidence remains separate under #161; no physical run, native sharing enablement or native device signoff is claimed by this updated checklist. Keep #161 and #349 open until their remaining native cases are actually verified.

## 2026-12-29 integration review

The December 28 receipt above is a dated reference, not a claim about the latest deployment. Recheck the live canary before any physical run. The dependency-only PR [#590](https://github.com/Akshat4112/pdf-tools/pull/590) was merged after its 29 exact-head workflows passed; [#591](https://github.com/Akshat4112/pdf-tools/pull/591) is the distinct stabilization integration. No physical native Safari, iOS, Android or AT session was available during this review. Keep all unfilled acceptance rows NOT RUN; local Linux browser results and hosted compatibility are not substitutes.

Subsequent exact candidate #591 `2ec029863198186ecc88a38bbe5c1d823db55b92` failed the same locked Linux WebKit crop Download-visibility assertion ([run 52499910212](https://github.com/Akshat4112/pdf-tools/actions/runs/52499910212)). It remains **unmerged/held**. Stacked draft [#592](https://github.com/Akshat4112/pdf-tools/pull/592) `3d07da8a55c66b886f75d3e309cd70d0f3b5ceee` is diagnostic-only, with unchanged quick-path output assertions and an additional settled-preview control; hosted result pending at review. No fix is claimed. Keep native sign-off and feature release separate.
