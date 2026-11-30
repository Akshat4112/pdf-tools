# PT-IMP-004 mobile download signoff

Use only synthetic fixtures. Record test date, deployed commit or Pages run, device, OS version, browser version, output name and result. An emulated phone browser does not verify the OS Downloads or Files UI.

## Physical-device checklist

Repeat on iOS Safari and Android Chrome:

1. On the deployed app, open Merge PDF and select two synthetic PDFs. Generate a result and tap **Download**. Open the result from the browser's downloads or device Files app and verify the new PDF opens and contains both pages.
2. Repeat using PDF to PNG or PDF to JPG. Save an individual image and the ZIP. Confirm the image opens and the ZIP contains the expected image with the matching name.
3. Verify that the save guidance is visible beside the results, including with the German PDF-to-JPG route. Check the saved file can be shared from the browser's downloads or Files app if the OS offers that action. Do not send the fixture to anyone.
4. Confirm no native share UI or upload occurs during generation or Download. Record any prompts or browser limitations without claiming broader platform coverage.

## Native sharing gate

In-app native sharing is not enabled. Before enabling it, obtain physical-device signoff and separately verify an explicit Share gesture, files-only support detection, cancellation/unsupported cases, and an always-available Download fallback, with no document transfer unless the user chooses a share destination.
