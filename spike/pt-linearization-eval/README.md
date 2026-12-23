# #397 — Linearization / Fast Web View feasibility

**Decision (2026-12-23): defer any public workflow.** This synthetic local prototype demonstrates the structure, not a qualified safe browser engine or an improvement in the tested reader. It does not change Compress PDF, registry, release or limits.

## Candidate and release blocker

The existing [PT-SP-003 spike](../pt-sp-003/) used @neslinesli93/qpdf-wasm@0.3.0 with linearization **and** compression options; its size reduction does not isolate Fast Web View. This probe uses separately installed 0.3.1, the [latest npm version](https://www.npmjs.com/package/@neslinesli93/qpdf-wasm) when checked December 23 (registry modified November 3, 2026; declared ISC). Its WASM file measures 1,334,286 bytes, SHA-256 69a17eecb26ef73e6b853487500802b18523c7b453382de0063bb2d387edb6bd. Running its bundled CLI confirms **qpdf 12.2.0**, not current upstream 12.4.4. The observed wrapper package listing contains README, package metadata and dist files, not complete upstream notices. The underlying qpdf and compiled components need review, not merely the wrapper SPDX declaration.

Upstream [qpdf release notes](https://qpdf.readthedocs.io/en/stable/release-notes.html) document linearization correctness/performance fixes in 12.4.2 and new security fixes in 12.4.3/12.4.4. The official [GHSA-248r-xqc3-9538](https://github.com/qpdf/qpdf/security/advisories/GHSA-248r-xqc3-9538) lists versions below 12.4.3 as affected by memory exhaustion while inspecting crafted linearization hints. This is especially relevant to a feature promising validated linearization; do not fuzz or process arbitrary documents using the obsolete binary. A browser sandbox does not establish parser safety against resource exhaustion. A freshly built, provenance-reviewed and patched local WASM with all required notices is a prerequisite. No malicious sample was used.

## Synthetic evidence

The probe isolates object ordering and hint construction using --linearize --stream-data=preserve --object-streams=preserve.

| Fixture | Input bytes | Output bytes | Delta | First-page section end (/E) |
| --- | ---: | ---: | ---: | ---: |
| 3 text pages (F-001) | 2,698 | 3,291 | +593 (+22%) | 1,500 |
| 8 pages; first text only, 7 distinct noisy gray scans | 2,159,570 | 2,160,465 | +895 (+0.04%) | 1,189 |

The positive qpdf --check-linearization result explicitly reported no errors for both. The independent Python harness identified the initial parameter dictionary, tested actual file-length/page-count/offset boundaries, compared every page's geometry, rotation, text and pixels in PyMuPDF and text in strict pypdf. pypdf reported a nonzero-index xref warning but reopened both outputs for text verification. This is structural and rendered evidence for two synthetic fixtures, not a complete preservation proof for forms/signatures/outlines.

A negative check changed only the declared length with unchanged byte-field width. For both, the tested qpdf command exited **zero** but explicitly reported the file was **not linearized**. A success gate must verify positive status plus semantic diagnostics/parameters, not exit code alone. See [qpdf linearization internals](https://qpdf.readthedocs.io/en/stable/linearization.html) and [CLI](https://qpdf.readthedocs.io/en/stable/cli.html). Recheck this behavior on any selected version.

The Node PDF.js 6.4.299 harness opened the original and linearized image-heavy fixture through a real localhost HTTP server supporting Accept-Ranges: bytes and 206 responses. A slow initial 200 body was canceled before any bytes; PDF.js was configured with 64 KiB chunks, automatic fetch and streaming disabled. It requested eight 206 ranges for each before first-page text and paint, with these server-written body totals:

| Fixture | HTTP 206 responses | Bytes through first-page paint | First-page pixels |
| --- | ---: | ---: | --- |
| Original | 8 | 521,170 | nonblank |
| Linearized | 8 | 522,065 | exact same pixel hash |

Both painted the same first page before fetching the full file. No first-page transfer saving was observed; the linearized file was slightly larger, despite the first-page section living near the start. This is a Node PDF.js range lab, not a timing claim, browser traffic, proof of all readers' behavior or production CDN evidence. The app's current local file workflow receives selected PDF bytes rather than serving a remote URL; rearranging a downloaded file only benefits consumers whose readers/hosting actually take advantage of it.

## Reproduce (synthetic only)

From repository root, with the locked app dependencies installed via npm --prefix app ci and Python 3.12 with PyMuPDF 1.26.6/pypdf 6.21.4 in a test environment:

```sh
WORK=$(mktemp -d)
DEPS=$(mktemp -d)
(cd "$DEPS" && npm install --ignore-scripts --no-audit --no-fund --save-exact @neslinesli93/qpdf-wasm@0.3.1)
python3 -B spike/pt-linearization-eval/synthetic.py generate "$WORK"
node spike/pt-linearization-eval/probe.mjs "$DEPS" app "$WORK" > "$WORK/probe.json"
python3 -B spike/pt-linearization-eval/synthetic.py validate "$WORK" > "$WORK/readback.json"
```

The two probes fail on missing positive structure diagnostics, a falsely positive incorrect-length fixture, missing actual range responses, blank/different first pages or independent content mismatch. The report in this folder is one observed run (generated PDF trailer IDs can vary). The Node canvas step requires the installed PDF.js optional native canvas package. The old WASM is installed only in a temporary directory, invoking the fixed synthetic data generated by the probe, not the production app. Do not provide private or unknown files to it.

## Remaining acceptance

- Select a supported, patched engine and prove exact provenance, low-memory behavior, cancellation, no persistent document storage or network transfers, full license/asset review and release corpus. The latest candidate wrapper currently fails the security/version gate.
- Repeat on representative image/text, rotated, large, form and outline fixtures, with safe refusal for locked/signed/unsupported structures. Compare against independent reader and structure evidence on the qualified version.
- Test actual browser readers with range and no-range servers, byte sizes, cold first-page readiness, font/image dependencies and errors on physical target browsers. This one Node reader did not show a benefit.
- Keep size/compression and linearization claims separate; offer a local candidate only after those checks pass. No automatic closure of #397 follows from this partial evaluation.
