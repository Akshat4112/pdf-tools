# PT-IMP-006: large-document thumbnail backing

The existing page controls stay mounted in groups of eight. For documents above 24 pages, only previews intersecting the viewport (plus 120px vertical and 24px horizontal margin) or holding keyboard focus allocate a raster surface. Shorter documents retain eager previews. When a long-document preview leaves that window and loses focus, its canvas is released by resetting both dimensions. There is no retained bitmap or object-URL cache and export rendering is unchanged. The shared queue permits two unsettled thumbnail jobs, drops queued stale work, cancels running renders, and waits for settlement before reusing a canvas; every obtained page is cleaned up.

## Measured comparison

Chromium 145 desktop, 390 × 620 CSS viewport, generated 300-page PDF (180 × 240 point pages, contrasting full-page colors; last page rotated). The same navigation showed the first thumbnail of each of the 38 existing groups, then the last page. For each settled step, the test counted mounted controls and nonzero canvas dimensions. It estimated displayed RGBA backing as `sum(width × height × 4)`; this is **not** hardware memory, browser RSS, PDF.js internal allocations, a latency benchmark, or physical-device evidence.

| Measure | v1.0.0 (`0228807`) | Candidate |
|---|---:|---:|
| Peak mounted controls | 8 | 8 |
| Peak active thumbnail canvases | 8 | 6 |
| Peak estimated RGBA backing | 3,110,400 B | 2,332,800 B |
| Thumbnail canvas allocations over this path | 300 | 226 |
| Initial catalog JS (gzip) | 87,977 B | 87,972 B |

Peak estimated thumbnail backing fell **25%** in this run. Scrolling every thumbnail into view or using a sufficiently large viewport can show all eight; pagination still bounds that case. No user documents or uploads are involved.

The browser checks verify visible pixels after navigation, last-page rotation, focus and selection for an offscreen control, rerender on re-entry, and release on clearing. Queue unit checks cover cancellation, concurrency and canvas reuse. Reproduce with `npx playwright test e2e/thumbnailBounds.spec.ts --project=desktop-chromium` from `app/` after building. To reproduce baseline measurements, copy only the spec into the pinned baseline and run with `PDF_TOOLS_THUMBNAIL_BASELINE=1`; this skips the candidate-only focus/release test.
