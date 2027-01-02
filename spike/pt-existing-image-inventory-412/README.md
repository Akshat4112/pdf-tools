# Bounded existing-image discovery and preview (#412)

The prior [fixed vector replacement](../pt-existing-vector-eval/README.md) and [shared-image copy-on-write replacement](../pt-existing-shared-image-412/README.md) verify specific mutations independently. This complementary offline probe evaluates **discovery and preview**, not another mutation or overlay. It does not duplicate PDF-on-PDF overlay #395 or existing-text editing #222.

The reusable `inventory_preview(raw: bytes)` searches the supported content stream operator sequence rather than looking for a hardcoded resource name or location. It returns an entry for each discovered placement, binding the document SHA-256, page and image xrefs, operation index, resource name, top-left page bounding box, and an actual in-memory PNG preview. Repeated usages of one image XObject have different placement identities. The output is a primitive for a future selection UI, not an implemented UI.

The deliberately small supported profile is one flat, unencrypted, origin-zero page with only direct XObject resources, one unfiltered content stream, exact balanced `q cm Do Q` sequences, nonoverlapping and in-bounds axis-aligned integer-scale placements, and unfiltered 8-bit RGB image streams without extra keys. Conservative limits: 64 KiB input, 512 pt page side, eight resources/placements, 4 KiB content stream, 64 pixel image side. This does **not** make the underlying general PDF parser safe for arbitrary untrusted documents. There is no network, external document, shell command, script evaluation, content rewrite, or new production dependency.

## Reproduction

Run offline with Python 3.12, pypdf 6.21.4, PyMuPDF 1.26.6 and Pillow 13.0.0 already present:

```sh
python probe.py > /tmp/pt-existing-image-inventory-412.json
diff -u report.json /tmp/pt-existing-image-inventory-412.json
```

Four authored synthetic positive PDFs supply distinct image resources, renamed resources, repeated references, and a reordered/repositioned placement. Independent MuPDF extracts image geometry and resource xrefs, then renders each region; every decoded PNG preview matches the corresponding rendered region RGB bytes exactly. The report retains source and preview byte hashes. The fixture assertions fix expected geometry independently of both readers. Ten refusal examples cover skew, image masks, grayscale, overlapping/out-of-page placement, non-image painting, unresolved resources, content stream arrays, page rotation and annotation arrays. No preview is returned for unsupported cases.

## Limits

The supported discovery boundary has now been exercised beyond one hardcoded placement, but it does not combine discovery with replacement in a reusable editing pipeline. A production workflow would require a browser-compatible approved engine, safe input budgets/parser boundary, UI selection binding and review, copy-on-write handling across pages, vector discovery, unsupported content handling and independent output/native-browser fidelity verification. No issue closure or production support is claimed.
