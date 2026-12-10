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

A future release must separately pin a versioned built asset list with byte
budgets and verified responses, keep document URLs/bytes and user settings
outside Cache Storage, and test interrupted installs, stale tabs, update/rollback,
cleanup of only project-owned caches, fresh offline navigation, and real-device
limits before any production change. The worker's registration scope limits
which clients it controls, so request URLs still need their own exact allowlist.
See the [Service Workers spec](https://www.w3.org/TR/service-workers/).
