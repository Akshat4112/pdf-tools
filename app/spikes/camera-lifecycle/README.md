# Synthetic camera lifecycle probe (PT-ADV-013)

This local-only experiment uses Chromium's built-in fake camera. It neither
uses a physical camera nor publishes a camera feature. No document or image is
saved or uploaded. From the repository root with locked app dependencies and
Playwright Chromium installed:

```sh
node app/spikes/camera-lifecycle/run.mjs
```

Set `PDF_TOOLS_CHROMIUM_PATH` to use a specific test executable. The runner
asserts no request on load, an explicit button gesture, video only (no audio),
one in-memory frame, no duplicate start while active, immediate track cleanup
on exit, cleanup when a deliberately delayed grant returns after exit and restart,
recoverable simulated denial, and cleanup when the page-hide handler runs.
Network requests are blocked and checked once the probe starts. Page-hide
dispatch and denial are synthetic; this does not interact with real permission
prompts, hardware, a native browser, or the production app.

Pending before feature integration: real device permission outcomes and
interruption; visible state, real workspace exit/unmount, camera switching and
track-ended recovery; frame/pixel limits, review/retake and perspective
correction; accessibility; and local PDF export evidence. The public app has
no import or route for this diagnostic.
