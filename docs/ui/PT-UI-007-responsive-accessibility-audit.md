# PT-UI-007 — Responsive and accessibility review

Status: **Implementation review, not a full accessibility certification.** Scope is the R1 redesigned site chrome, homepage, static content, 14 shipped tools and navigation. No real user PDFs, sensitive issue attachments, analytics or host network changes.

## Review results and fixes
- **Fixed:** shared, localized skip-to-main navigation, visually revealed on keyboard focus, works with JS on home/tools/guides/help/trust/404 and with no-JS prerendered pages. Each main receives `tabindex="-1"` for fragment targeting. Previously the 404 did not have a `main` landmark.
- **Automated:** responsive bounds for 320/390/768/1440 px, both light/dark modes, reduced-motion, shared header/footer 44px controls, no side-scrolling, single main/banners/footers/H1, keyboard skip/return, primary search/tool journey, and selected real computed text contrasts meeting at least 4.5:1. Read-only synthetic/empty workspaces only.
- **200%:** CSS zoom=2 at a 640px viewport is a browser-engine reflow approximation. Native browser 200% UI zoom on actual devices is still **not verified**.
- Existing evidence: PT-UI-005 all-tool responsive checks, PT-QA-002 emulated browser/device compatibility, PT-UI-006 progress/preview action safety, PT-UI-003 bilingual footer/nav tests.

## Remaining acceptance matrix (manual)
| Check | Method | Status |
| --- | --- | --- |
| Windows Edge native and macOS Safari native | Real OS/browser release, primary selected-document journey | Open, not tested by Linux Playwright engines |
| Physical iOS Safari and Android Chrome | 320px equivalent, file picker, select/process/download, touch and memory quota | Open, emulation != hardware |
| NVDA/JAWS/VoiceOver screen readers | Heading/landmark announce, file input hints, busy status, errors and progress, results, keyboard control | Open, Playwright roles are not AT testing |
| Browser-native 200% and 400% zoom | All pages/primary flows, long filenames, tool forms/footer/menus | Open |
| WCAG 2.2 AA systematic audit (incl. axe), high-contrast/forced colors | Auditor/axe-core, focus order, contrast non-text, status announcements, keyboard traps | Open; browser checks cover only named subset |
| Reduced-motion/dark themes on real devices | Native OS/browser preferences and assistive features | Open |

## Release decision
Do not mark PT-UI-007 Done or claim WCAG compliance until the above meaningful manual/axe acceptance is conducted and any failures are fixed or separately recorded as blockers. A green implementation PR confirms only the checks actually run.

## CI reproducibility

- Run `npm run build` inside `app/`, then `npx playwright test accessibilityRelease.spec.ts` against the preview configuration used by CI.
- The accessibility suite uses public paths and empty workspaces, and its results are limited to browser-observable DOM/CSS and interaction contracts.
- This PR is stacked on PT-UI-003 #75 until the footer is merged; do not merge out of dependency order or treat review as sign-off for physical hardware or assistive technology.

**Startup CSS guard:** Retired the superseded home-only `.site-footer` rules (the shared PT-UI-003 footer uses `.fl-site-footer`) and simplified skip-link styling. The CSS budget stays at the existing 45,000-byte raw threshold; no budget relaxation.


## 2026-12-28 — Production desktop focus and recovery evidence

On the custom-domain release `83628e308f60316338d44ab9a5e3bfe232feded6` ([receipt](https://mypdfplace.de/release-canary.json)), clicked the public guide's synthetic inputs, selected locally, activated Merge with Enter, observed focus on Processing then Done; the next natural Tab landed on Download and Enter produced a completed 1,759-byte PDF. Independent Poppler readback confirmed three pages in the expected labeled order; live Reader also reopened the download and keyboard Next advanced through all three pages. Final Next disabled and Tab moved to the following Zoom control. Navigating to Privacy by keyboard and Back returned to an unpopulated Merge. On Trust, keyboard skip-to-main focused the main region; DOM readback had one H1/one main and no horizontal document overflow at measured 1363 × 936 CSS px, DPR 1. This was a targeted, default-size desktop cloud Chrome check, not a whole-page keyboard traversal, mobile hardware or complete responsive test.

The exact deployed commit's [desktop and mobile Chromium regression jobs](https://github.com/Akshat4112/pdf-tools/actions/runs/51869526156) passed 436 and 437 cases respectively with 10 and 9 skips. Existing automated checks and 320 CSS px/CSS-zoom probes are supplemental and must not be conflated with native 200% zoom. The cloud browser shortcut did not change observed viewport/DPR; native 200%/400% browser UI, screen-reader speech, actual iOS/Android, macOS Safari and Windows Edge, forced-color/full WCAG 2.2 AA checks remain open. No accessibility certification is granted.
