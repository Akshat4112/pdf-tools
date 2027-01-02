# Synthetic author-to-fill handoff (#376, #349)

Scope: the existing opt-in public English Fill PDF Forms route, without adding
a route or changing its implementation. Synthetic data only. This supplements
the independent reader round-trip in
[manual AcroForm authoring](../architecture/PT-GAP-376-manual-acroform-authoring.md)
rather than duplicating its four-rotation combination matrix.

## Evidence already present

On main `9abd3f03393a15213236495854e7a239563bcc7b`,
`formAuthoring.spec.ts` authors, repositions and reorders text/checkbox fields;
checks names, labels, required/default values, field-array order, actual
downloaded output and independent fill/edit/save/reopen with rendering across
all four cropped rotations. It refuses existing forms, signature indicators
and unsafe inputs. The document explicitly limits tab-order claims to stored
array order. `fillForms.spec.ts` covers the shipped compact picker and guarded
replacement, keyboard focus, retained edits, invalid/XFA replacement and
editable/flattened output. Exact hosted Chromium aggregate evidence is
[desktop 440/450](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809232/job/164301786284)
and [mobile emulation 441/450](https://github.com/Akshat4112/pdf-tools/actions/runs/53059809232/job/164301786242);
these receipts include unrelated tests/skips.

The [historical short-viewport #349 receipt](https://github.com/Akshat4112/pdf-tools/issues/349#issuecomment-7619068633)
on `6256bdd` proved keyboard access at 320 × 290 CSS pixels and two actual
qpdf/MuPDF downloads, not a physical soft keyboard or native zoom. Do not
misstate that older artifact as a new deployed check.

The [held #606 authoring replacement draft](https://github.com/Akshat4112/pdf-tools/pull/606)
is separate: preserving unsaved authoring fields on cancel/invalid replacement
passed its [dedicated authoring job](https://github.com/Akshat4112/pdf-tools/actions/runs/53048554334/job/164265058512)
(8/8 prototype and 34/34 public checks). Its
[compatibility job](https://github.com/Akshat4112/pdf-tools/actions/runs/53048554314/job/164265058559)
failed the recurrent Linux WebKit rotated Crop download cell (35/36 R2).
Do not duplicate that guarded replacement change or waive unrelated failures.
The older #552/#591 integrators are also separate held candidates.

## Added handoff verification

`app/e2e/authorFillHandoff.spec.ts` runs in the existing desktop and mobile
Chromium project suite. It validates one new cross-workflow boundary: the
**actual authoring download** is reopened by the application's existing
Fill Forms workspace. No filename or PDF is reconstructed from preview state.

1. Author text and checkbox fields on a two-page synthetic static PDF whose
   selected page is rotated and crop-offset. Download a new editable copy.
2. Return explicitly to the filling workspace and upload the downloaded bytes,
   under a 113-character filename. Verify compact picker, default field values,
   and editable text/checkbox changes.
3. At a 320 × 290 CSS-pixel viewport, confirm horizontal reflow, edited state,
   interactive output, keyboard focus from output radio to Prepare, and full
   action hit-test visibility. Prepare by keyboard and download a separate
   filled copy with the bounded output filename.
4. MuPDF independently opens the original, authored and filled copies without
   repair. It checks ordered field types/names, stored labels, required/default
   values, current values, widget bounds and nonempty appearances, unchanged
   page geometry/text, exact control-page pixels, and changes within the two
   field regions only. Original source and authored input bytes retain exact
   SHA-256. Reset clears the workspace; the existing privacy audit verifies
   local-only asset traffic and no observable retained document state.

Local test on the exact-main application source (new test only): existing
`npm run build` and E2E TypeScript check passed. The focused command
`npx playwright test authorFillHandoff.spec.ts --reporter=list --workers=1`
passed **2/2** (desktop Chromium and Pixel 7 emulation, 1.2 minutes). Used
Playwright 1.58.2 with external npm-packaged Chromium 158.0.8127.0 because the
canonical browser CDN returned HTTP 403, and PyMuPDF 1.26.6. Local qpdf was
unavailable; no local qpdf result is claimed. Both actual downloads per run
were independently read; no input/output documents were published. The test
initially expected the full long filename on output, then was corrected to the
existing documented 50-code-point output stem. No application fix was necessary.

This is constrained CSS viewport/keyboard automation, not an actual soft
keyboard, native browser zoom, screen reader or real mobile device. It does not
verify all document inputs or authorize production release, #606 merge, or
closure of #376/#349. Native device, reader tab navigation, assistive interaction,
broader review and deployment acceptance remain explicitly separate.
