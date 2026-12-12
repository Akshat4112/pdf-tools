# PT-IMP-004 mobile download signoff

Use only synthetic fixtures. Record test date, deployed commit or Pages run, device, OS version, browser version, output name and result. An emulated phone browser does not verify the OS Downloads or Files UI.

## Physical-device checklist

Run this once on a physical Android with Chrome to close the remaining Android checks. Repeat on physical iOS Safari only for a separate iOS regression pass; keep previous iPhone evidence separate.

1. Download the [one-page synthetic cover](https://akshat4112.github.io/pdf-tools/examples/cover.pdf) and [two-page synthetic appendix](https://akshat4112.github.io/pdf-tools/examples/appendix.pdf). In [Merge PDF](https://akshat4112.github.io/pdf-tools/merge/), put the cover first. Tap **Download**, go to Chrome Downloads or the device Files app, and reopen the saved PDF. Expect exactly three pages: `SYNTHETIC_COVER`, `SYNTHETIC_APPENDIX_1`, `SYNTHETIC_APPENDIX_2`.
2. In [PDF to PNG](https://akshat4112.github.io/pdf-tools/pdf-to-png/), export all three pages of that saved PDF. Download page 1 individually and also use **Download all as ZIP**. From device Downloads, open the PNG and unzip the ZIP. Confirm it contains three readable PNGs in page order, with the same cover and appendix markers. If the file manager cannot unzip, record that separately from a missing or invalid app download.
3. Check save guidance is visible beside results, including the [German PDF-to-JPG route](https://akshat4112.github.io/pdf-tools/de/pdf-to-jpg/). If the device Downloads or Files app offers Share, open its system share sheet and cancel without choosing a destination. Confirm the saved file still opens. If no Share action is available, mark it Not available and confirm direct Download still works.
4. App generation and Download should not open a share sheet or transfer a document. Report the browser/OS versions and results for PDF, individual PNG, ZIP, localized guidance and OS share/cancel separately. Do not copy document paths or screenshots with personal details into the issue.

## Native sharing gate

In-app native sharing is not enabled. Before enabling it, obtain physical-device signoff and separately verify an explicit Share gesture, files-only support detection, cancellation/unsupported cases, and an always-available Download fallback, with no document transfer unless the user chooses a share destination.
