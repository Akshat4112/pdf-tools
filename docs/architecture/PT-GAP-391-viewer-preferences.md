# Initial PDF viewer preferences (#391)

The existing Document information workspace offers an independent, opt-in action after inspection. It writes document-level hints to a verified, separately named `-viewer-preferences.pdf` copy. It does not update the original or change the initial state of the built-in Reader. The feature adds no new route, storage, server request, provider or dependency.

## Supported settings

| UI | Catalog entry | Supported values |
| --- | --- | --- |
| Opening page and zoom (selected together) | `/OpenAction` explicit local page destination array | `/Fit`, `/FitH null`, `/XYZ null null` with zoom 1, 1.25, 1.5 or 2 |
| Opening page layout | `/PageLayout` | `/SinglePage`, `/OneColumn`, `/TwoColumnLeft`, `/TwoColumnRight`, `/TwoPageLeft`, `/TwoPageRight` |
| Opening navigation pane | `/PageMode` | `/UseNone`, `/UseOutlines`, `/UseThumbs` |

Unselected hints are left as stored. The opening destination is a page object reference, not a zero-based or numeric page value. A pre-existing named destination, action dictionary or invalid destination is refused if the opening-page setting is changed, rather than silently deleting or rebuilding it. Full-screen mode, scripts, external destinations, document actions, and changes to other viewer preferences (toolbar/network/printing, etc.) are not offered. Bookmarks mode is a hint, not a request to create missing outlines. The source must be readable, unencrypted, and free of detected signature indicators and catalog `/Perms`. No PDF/A or signature-validity certification is claimed. Modified output is a reserialized copy, not byte-identical to the source; files with unsupported object changes fail verification.

## Verification and reader behavior

- Runtime independently reads the output with PDF.js 6.4 and checks explicit page destination and zoom arguments, requested layout/pane, unchanged geometry/page order and encryption/signature boundary. The original and result object sets are compared with pdf-lib, excluding only the selected catalog keys (stream bytes, stream dictionary other than regenerated Length, and all untouched objects are compared). The original PDF is never overwritten.
- `documentViewerPreferences.test.ts` exercises all enumerated options, no-change and invalid requests, explicit-action refusal, signature gating, cancellation, preserved form value and attachment/metadata objects, and independent text readback.
- `documentViewerPreferences.spec.ts` uses a synthetic source and the actual Document information controls. It checks keyboard access, invalid-page gating, output lifecycle, local-only requests and a reopened downloaded PDF with `qpdf --check` plus PyMuPDF catalog inspection, matching media/crop geometry, rotation, text and pixels on both pages. The separate test covers refusal and recovery from unsupported actions.
- PDF.js parser returns the saved values; a parser readback is not proof every user-facing viewer honors them. The project's own Reader intentionally uses page 1, a page-width scale, one-page scrolling and a closed navigation panel, independent of file hints. Its behavior is asserted in the browser regression after reopening the generated PDF. PyMuPDF checks structural values and page content but is not an interactive reader. Desktop Adobe Acrobat, Apple Preview, Chrome's PDF viewer and native mobile readers have not been behavior-tested for this feature; they may override, ignore, or partially honor the hints. No claim is made for those readers.
