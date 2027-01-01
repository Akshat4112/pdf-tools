# #386 — Maintained native reference (local synthetic only)

This is a supplementary experiment to the existing [pdf-lib research](../README.md); it reuses the same project-authored mixed-page/rotated reference and four controlled structural variants rather than duplicating the earlier writer. The previous browser writer remains suitable only for its approved narrow use, not general repair. #397 is the separate engine/diagnostic qualification gate; this work addresses specific repair-output preservation and explicit loss refusal. It changes no app, package, route, or deployed behavior.

## Engine and provenance

The [official qpdf 12.4.4 release](https://github.com/qpdf/qpdf/releases/tag/v12.4.4) is a maintained native security-fix release, upstream Apache-2.0 ([license](https://github.com/qpdf/qpdf/blob/main/LICENSE.txt)). Official Linux x86-64 asset `qpdf-12.4.4-bin-linux-x86_64.zip` was verified against its official release asset SHA-256 `97a6a97d983827e9e89694b02936c41bd832af0646a7dd0058825cb4f6da4f04` before local execution; native reported 12.4.4. No binary is redistributed or added to the app. No new browser wrapper is selected; the previously examined qpdf WASM 12.2.0 core remains unacceptable as a patched repair engine. Dependency/license/SBOM, maintained browser build, review and qualification remain required before any public feature.

The only admitted inputs are internally generated fixed ordinary synthetic specimens. No external file input or user path, no password workaround or encrypted-input attempt, no warning details or source values in diagnostics. Input/output acceptance cap 64 KiB with two expected pages; native subprocess has a timeout, not a hard memory cap. Repair candidates are separate temporary files, never overwrite input, and discarded after verification. Severe truncation, empty input and a deliberately authored interactive form are refused before repair. The existing pristine source is **known** for this lab, allowing a reference comparison that cannot be presumed for actual damaged customer files.

## Actual observed result

Native qpdf status 0 denotes no warning in these checks; status 3 denotes a warning. A file existing, a successful recovery attempt, or even a subsequent clean check is not sufficient. Every retained synthetic recovery classification required native output syntax check 0, independent strict pypdf 6.21.4 and the fixed classic-xref validation, PyMuPDF 1.26.6 non-repair reopen with exact page geometry/rotation/text/raster, and Poppler 26.05.0 independent 72-dpi raster equality against the pristine source.

| Fixed case | Result |
| --- | --- |
| Clean reference | Parseable, check 0; no rewrite offered. |
| Incorrect terminal cross-reference pointer | Recovered 1,038-byte copy; input/repair warning (3), output check 0, all three independent evidence checks equal. |
| Missing terminal EOF | Recovered 1,038-byte copy; input/repair/output check 0, all independent evidence equal. |
| Missing xref/trailer | Native wrote 1,030-byte candidate, but output check still warning (3) and independent validation refused; discarded. Earlier pdf-lib recovery does not guarantee same behavior in another engine. |
| Missing second content stream | Native wrote 865-byte candidate and output syntax check 0, yet independent strict page text and both raster readers differed from pristine. Rejected and discarded: syntactically valid is not recovered content. |
| Empty, severe truncation, interactive form | Unsupported fixed roles refused before engine. |

Eight inputs unchanged; two candidate classifications recovered with exact known-reference comparison, one clean without rewrite, five refused/failed. No repaired documents are stored; only synthetic digest/status receipt [report.json](report.json). This is maintained native evidence, not a browser run. No general forensic recovery, full data preservation, hidden-object/annotation/form/signature preservation, security guarantee or public repair capability.

To reproduce only against the fixed synthetic data with the exact installed official native executable and pinned local independent readers:

```sh
python3 -B spike/pt-repair-eval/native-reference/verify.py /path/to/verified/qpdf/bin/qpdf
```

#386 remains open. Any future local browser proposal requires a specifically maintained permissive WASM build with source/binary/SBOM provenance and licensing review, bounded actual browser inputs/outputs and cancellation, warnings about possible irreversible loss, malformed/unsupported structure refusal, exact output validation/independent readback on representative fixtures, privacy controls, and physical-device/R3 acceptance. Never promise recovery of unknowable missing content or treat a repaired syntax status alone as sufficient.
