# #400 — fixed synthetic calibrated measurement and takeoff evaluation

**Evaluation only, not a released measurement or construction product.** Two project-generated ordinary PDF pages, no user documents, UI, public route, arbitrary document/measurement admission, auto-detection, backend/provider or new JavaScript dependency. Measurements illustrate mathematical calibration using explicitly selected drawing points and the locked PDF.js viewport; no construction or engineering accuracy, dimensional tolerance, compliance, native interaction, or general geometry guarantee.

The fixture uses different visible dimensions, nonzero crop origins and 90/270 degree rotations. Each page contains a red 100-point calibration line, a blue axis-aligned rectangle, its green diagonal, and distinct black square count markers. The known real lengths are independently specified as 5 m and 2 m. The expected distance/rectangle area/perimeter/count are 5 m / 12 m² / 14 m / 3 and 3 m / 4.32 m² / 8.4 m / 4. PDF.js maps fixed manually selected PDF points to actual cropped/rotated viewport coordinates at zoom 1 and 2.5, checks inverse mapping, then recalibrates metres per viewport unit on each page. The reported quantities must be invariant under zoom and rotation. Counts are manually selected distinct marker positions, **not an object classifier or automated quantity extraction**.

Independent PyMuPDF opens the exact generated PDF in memory, reads the actual drawing objects/colors, calibration and diagonal lengths, rectangle edges/dimensions, rotation/crop/dimensions, and distinct marker count. It separately calculates expected values and verifies all numeric fields of fixed-schema JSON and CSV summaries using standard Python readers. Source bytes are unchanged. No files or proof buffers are persisted, uploaded, or logged. Degenerate/invalid calibration, out-of-bounds and nonrectangular selections, and duplicate/out-of-bounds counts are refused by fixed mathematical controls.

Run from the existing dependency installation with independent PyMuPDF available:

```sh
cd app
npx tsc -p tsconfig.calibrated-measurements.json --noEmit
PDF_TOOLS_MEASUREMENT_RESEARCH=1 npx vitest run --config vitest.calibrated-measurements.config.ts
```

The test is opt-in and excluded from production entry and ordinary app tests. Before any real product decision, validate independent real-world scale accuracy and error tolerance, multiple/calibration/units and nonuniform or distorted drawings, manual selection interaction, area polygons/arcs, count marking and editing, accessibility, native viewer/device behavior, independent export/user review and drawing privacy. Do not equate exact fixed-fixture math with construction takeoff suitability.
