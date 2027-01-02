# Offline scope probe (PT-ADV-017)

This runs a **test-only** worker on a disposable loopback origin. Nothing here is
registered or bundled by the deployed app. There is no web manifest, installer,
navigation cache, or end-to-end offline workflow in this diagnostic.

With the locked app dependencies and Playwright Chromium installed:

```sh
node app/spikes/offline-scope/run.mjs
```

Optionally set `PDF_TOOLS_CHROMIUM_PATH` for the local test browser executable.
The probe verifies explicit `/pdf-tools/` registration scope, an uncontrolled
sibling portfolio page, an untouched sibling cache, and cache readback of exactly
two public fixture assets. Document URLs, cross-project requests from the
controlled app, query variants and POSTs go to network rather than this cache;
they fail offline. No user files are used. The disposable origin and browser
context are closed at the end.

The probe then returns a synthetic 503 for the second asset during a v2
install. That revision becomes redundant, discards its partial cache and
leaves v1 serving its open tab. After the server recovers, v2 waits without
taking over that tab. Closing the old tab lets v2 activate and remove only the
known v1 fixture cache. It serves the two v2 assets offline without serving the
document, and the sibling page and cache remain untouched.

A future release must separately pin a versioned built asset list with byte
budgets and verified responses, keep document URLs/bytes and user settings
outside Cache Storage, and test abrupt interruption, rollback, fresh offline
navigation and real-device limits before any production change. The worker's registration scope limits
which clients it controls, so request URLs still need their own exact allowlist.
See the [Service Workers spec](https://www.w3.org/TR/service-workers/).

## Verified fixture shell follow-up (#207)

`verified-policy.mjs`, `verified-policy.test.mjs` and `verified-shell.mjs` are a second, isolated fixture. They address unverified bytes, static navigation, teardown, and stale/corrupt release responses missing from the original two-asset probe. They are **not production service-worker code** and no app registration, web manifest or install prompt has been added. The fixture deliberately does not process a PDF or represent all real asset formats.

```sh
node --test app/spikes/offline-scope/verified-policy.test.mjs
PDF_TOOLS_CHROMIUM_PATH=/path/to/chromium node app/spikes/offline-scope/verified-shell.mjs
```

Run after locked app dependency install. The disposable loopback browser contexts and two HTTP servers close after each scenario; no personal browsing profile, file, account or remote site is used.

### Cache admission and offline semantics

- Four exact public fixture assets: one static HTML shell, JS, CSS and a minimal valid WASM module. Each filename includes the first 16 hex characters of its SHA-256; full hash, exact byte length, expected MIME and explicit role are verified in the manifest. Bounded inventory: 12 assets max, 256,000 bytes per asset, 512,000 bytes total. The fixture contains no font download; a future production manifest must separately pin real app assets, fonts, workers and WASM and qualify their larger byte budgets.
- Worker installs with credential omission, no-store fetch and redirect refusal. Require exact successful response URL, type, byte length and SHA-256 before cache put; body reads are bounded. The cache name is an exact manifest digest. Reject a corrupt/missing cached value on reads without network-to-cache fallback. Same-manifest existing cache is validated rather than deleted on update; only explicitly known previous fixture cache names are eligible for cleanup. No broad cache prefix deletion, skipWaiting, claim takeover, or generic runtime cache.
- GET navigation to the exact approved root without query may return only the installed verified HTML shell. Assets are exact URL allowlisted; no runtime store of documents, API, cross-origin, query variants, ranges, POSTs or authorization-bearing requests. Unknown requests bypass the fixture worker and fail offline rather than being cached. Local synthetic Blob create/read/revoke does not enter HTTP cache. This is a cache admission test, not a guarantee against browser/host extensions or ordinary network requests made while online.
- In a fresh context first-ever offline navigation fails (no installed shell). A returning warm context can navigate offline in a **new tab**, load the verified shell and execute its minimal WASM check. Query navigation remains unavailable. No claim is made that the real PDF tools, arbitrary deep links, fonts, complex engines or fresh offline users work offline.
- Two disposable origins exercise legacy shared project scope `/pdf-tools/` and an explicitly dedicated root scope `/`. The shared-origin sibling remains uncontrolled. A root registration controls origin-level clients by design; the test does not claim that a same-origin sibling remains uncontrolled there. Its nonallowlisted requests go to network, and its cache sentinel remains unchanged. Never use root scope on the old shared portfolio origin.
- Shared-path update fixture: deliberately corrupt a late v2 static response with **same-sized bytes and matching MIME**. Digest rejection cleans the partial v2 cache; old v1 serves its shell while offline. Recover the server; v2 waits until the old controlled tab closes, then only its known predecessor cache is removed. New offline navigation serves v2; stale v1 JS is unavailable. An uncontrolled sibling writes a same-URL/size/MIME but corrupted response into v2 Cache Storage; read verification rejects it as 503. These update/corruption cases were tested on the legacy shared-path fixture, not the dedicated-root variant.
- Explicit teardown unregisters the fixture and removes only its two known cache names. After old tabs close, a fresh online visit has no controller and sibling cache sentinel persists; offline navigation in a fresh tab fails again. No actual user settings or document bytes are involved.

### Observed local result and release gate

On 2026-12-28 Node 24.24.0 and headless Chromium 143.0.7499.0, all 3 pure manifest tests passed and both shared-path and dedicated-root browser fixture scenarios passed. The two contexts each cached exactly four verified static assets, excluded seven request variants from cache, preserved unrelated cache, verified cold versus warm navigation and explicit teardown. Shared-path failed update, stale asset and cache corruption tests passed; the dedicated-root variant did not run those three cases. The dedicated-domain production build and 50-page locale verifier passed and `dist` contained neither the fixture folder nor its worker/cache marker. Targeted Node syntax and lint passed. This supplements rather than replaces the earlier diagnostic and does not establish a full offline product, installed app or actual user-document privacy certification.

Before a real R3 release: explicit owner/privacy acceptance; actual build-generated complete manifest and byte budgets including fonts, worker/wasm dependency paths, exact origin/domain and safe worker scope; verify first/warm/refresh and explicit offline status across supported tools/deep links; abrupt process termination, rollback, update/old-tab behavior on both origins, race/error recovery, corrupted cache recovery, user reset and secure limits, all supported browser/device native acceptance, and no document/settings/result cache. Keep #207 open. Do not copy the worker to public assets or register it from app HTML. No actual PDF document, output, or cache artifact should be committed or uploaded.

## 2027-01-02: dedicated-root update and refusal qualification

The previous receipt documents an actual shared-path update but an explicitly
unexecuted dedicated-root update. The new synthetic test extends the same
locked Chromium harness to run the bad-digest partial install, deferred
activation, stale asset refusal and same-size poisoned-cache refusal on
**both** origins. On the dedicated origin, a reloaded same-origin sibling
is controlled by v1; closing the app alone must leave v2 waiting and the
sibling able to read v1 offline. Only after the controlled sibling closes
can v2 activate. An observer opened *before* initial registration is not
reloaded or claimed; it checks cache inventory and injects a controlled
synthetic corruption without using the service worker itself. The original
shared-path uncontrolled-sibling and unrelated-cache invariants remain.

A new pure Node VM test executes the exact **emitted worker source** for
the dedicated root with in-memory fake cache and synthetic response
fixtures. It checks bad-digest install cleanup, old shell before activation,
explicit old cache removal on activation, new shell, stale asset and
document/API/query/authorization/range non-interception, and 503 on
same-size digest-poisoned cached bytes. `node --test
app/spikes/offline-scope/verified-policy.test.mjs`: 4/4 passed locally,
including this new case. This is worker semantics with simulated platform
events, not evidence that a browser controls/activates clients correctly.

Fresh exact hosted browser verification is required; the local Chromium
wrapper has no executable and the locked Playwright browser download is
unavailable in this execution environment. Do not mark the dedicated-root
browser row passed based on the Node VM test. No production service worker,
cache, manifest, app installation or real PDF offline output was added.
`#207` remains gated by real asset inventory, explicit privacy/owner
approval, physical devices, actual offline tools and native memory
qualification.
