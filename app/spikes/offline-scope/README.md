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
