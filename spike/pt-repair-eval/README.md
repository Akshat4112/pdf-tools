# #386 — Local PDF repair/recovery evaluation

**Decision (2026-12-23): defer production repair.** Three controlled structural defects were recoverable in the synthetic lab; a missing content stream produced an apparently parseable two-page candidate with lost text and was rejected. The app's existing invalid-input and generated-output gates are not a repair product ([corpus contract](../../docs/testing/PT-PD-005-benchmark-corpus.md)). No app, route, new dependency or public behavior changes.

## Engines and maintenance

The probe uses only the existing pinned browser writer pdf-lib 1.17.1 (MIT) in Node, strictly loading with throwOnInvalidObject: true, ignoreEncryption: false and metadata updates disabled. [pdf-lib's parser tests](https://github.com/Hopding/pdf-lib/blob/master/tests/core/parser/PDFParser.spec.ts) explicitly demonstrate tolerant recovery from some cross-reference damage; [the API](https://github.com/Hopding/pdf-lib/blob/master/src/api/PDFDocument.ts) documents its load options. Strict mode does not imply the complete source is intact. As documented in the project's [dependency decision](../../docs/architecture/PT-PD-006-dependency-decisions.md) and recent #206 review, the pdf-lib published pin is dormant; its approval for current narrow writing workflows is not a new qualified maintained arbitrary-file repair engine.

The app's maintained PDF.js 6.4.299 (Apache-2.0) is used only as a **reader** for retained copies with stopAtErrors enabled, not as a PDF writer. pypdf 6.21.4 and PyMuPDF 1.26.6 are independent local test readers, not new browser runtime dependencies. The native qpdf CLI is absent locally and no old qpdf WASM or untrusted recovery dependency was used. #397 records the stale WASM qpdf 12.2.0 finding; [official release notes](https://qpdf.readthedocs.io/en/stable/release-notes.html) document later security fixes. Do not waive these to deliver repair.

## Executed on fixed synthetic inputs

A fresh two-page text PDF has unique ALPHA/BRAVO page markers, mixed page sizes and first-page rotation. Five controlled variants preserve known pristine reference bytes for comparison (clean, wrong startxref, no xref/trailer, no terminal EOF, absent second content stream). Additionally exercise the repository's malformed/truncated, empty, encrypted and interactive-form examples; no recovery offer for those unsupported/unverified inputs.

Pre-checks use strict pypdf, MuPDF repair flags and a deliberately narrow classic-xref offset/terminal-pointer check. A successful writer load is only a candidate, never success on its own. Only candidate files in a temporary test directory are written; separate independent validation reopens them, checks exact xref pointers, every page's text against the pristine reference in pypdf, then non-repair MuPDF page geometry, rotation, text and pixels. A failed candidate is deleted. The three retained candidates are additionally opened with PDF.js stopAtErrors and matched against original page text/dimensions/rotation.

| Input | Strict reader / MuPDF input state | Outcome |
| --- | --- | --- |
| Clean reference | readable / no repair | parseable, no unnecessary rewrite |
| Wrong startxref | failed / repair mode | recovered 916-byte, two-page synthetic copy; all independent checks passed |
| Missing xref/trailer | failed / repair mode | recovered 916-byte, two-page synthetic copy; all independent checks passed |
| Missing terminal EOF | failed / no repair | recovered 916-byte, two-page synthetic copy; all independent checks passed |
| Missing second content stream | failed / repair mode | writer returned 790-byte, two-page candidate, but strict-reader text/reference mismatch; deleted |
| F-011 truncated | failed / repair mode | writer failed/refused; no result |
| F-012 empty | failed / failed | writer failed/refused; no result |
| F-010 encrypted | locked | writer refused, no password workaround |
| F-005 interactive form | parseable | unsupported fixture, no repair or flatten action |

Warnings during source reads included missing EOF and missing object; this supports differentiating reader tolerance from sound structure. The independent all-page render and syntax checks refer to the **retained synthetic outputs only**, not a general qpdf-style validation of arbitrary files. All original file hashes were unchanged. Unknown historical content cannot be reconstructed by inspecting a successful output. See report.json for actual byte counts, diagnoses and third-reader readback.

## Reproduce (synthetic only)

From repository root, lock-installed app dependencies (npm --prefix app ci), Python 3.12 with PyMuPDF 1.26.6/pypdf 6.21.4, and Node 24:

```sh
WORK=$(mktemp -d)
python3 -B spike/pt-repair-eval/synthetic.py generate "$WORK"
node spike/pt-repair-eval/repair.mjs app "$WORK"
python3 -B spike/pt-repair-eval/synthetic.py validate "$WORK" > "$WORK/report.json"
node spike/pt-repair-eval/pdfjs-readback.mjs app "$WORK"
```

The runner uses only fixed generated/corpus inputs and compares known source/reference data. It does not expose a general input option, upload or download, overwrite originals or advertise a repair engine. Output candidates are for local test inspection only.

## Remaining acceptance

- Select a currently maintained, provenance/license/security-reviewed local recovery writer and independent structural checker. A native test runner or stale WASM does not authorize a shipped engine. Qualify corruption shapes, object/xref streams, partial page or resource loss and malicious input under resource/recursion/cancellation quotas.
- Distinguish parseable-without-repair, recovered candidate, partial/unverifiable recovery, and failure. Always keep original. Report object/page/resource loss and uncertainty even when a file opens; cannot promise recovery of bytes not present. Provide explicit review of recovered contents; a reference exists here only because the damage was synthetic.
- Refuse encryption, signature revision changes, forms, attachment/layer/action loss, unsupported structures and uncertain data unless separately scoped and independently justified. No partial output presented as a verified success. Full independent syntax check and render/readback for each supported candidate, plus browser/device/return-to-app/native save and canary verification.

This advances #386 without conferring a maintained engine qualification or production-ready recoverability guarantee. Leave the issue open.
