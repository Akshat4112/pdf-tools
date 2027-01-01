# PT-GAP-386 — local PDF recovery feasibility (synthetic only)

**Decision: continue research; do not ship a repair route.** This is an offline
native reference probe, not a local browser engine or a promise to restore damaged files.
It accepts no document paths or network input. All eight inputs are invented in
memory and no real PDFs are opened. The optional output directory must be new;
only accepted synthetic recovered copies are written, never an input or existing
file. No production app files, routes, packages or permissions change.

## Engine and license

The reference is [pypdf 6.21.4](https://github.com/py-pdf/pypdf/tree/b2c3fa2ee689f582a0de256a45e30bd96c68f807),
whose exact [BSD-3-Clause license](https://github.com/py-pdf/pypdf/blob/b2c3fa2ee689f582a0de256a45e30bd96c68f807/LICENSE)
was reviewed. Its [strict/forgiving parsing documentation](https://pypdf.readthedocs.io/en/6.21.4/user/robustness.html)
explains why interpretation of malformed PDFs is not guaranteed. The native
reference engine and external qpdf and Poppler validation tools are not bundled,
redistributed, or exposed to the browser. Do not treat this as approval for
bundling or arbitrary untrusted-document parsing; fresh maintenance, advisory,
license, isolation and resource-limit review would be required.

## Reproduce

From repository root, with Python 3.12, an isolated environment with
`pypdf==6.21.4`, `pdfinfo` and `pdftoppm` installed:

```sh
python -B docs/architecture/probes/pdf_repair_fixture.py
# Qualified structural check and exclusive saved copies (native qpdf required):
python -B docs/architecture/probes/pdf_repair_fixture.py --require-qpdf --new-output-dir /path/to/nonexistent-synthetic-output
```

The optional qpdf mode requires native [qpdf --check](https://qpdf.readthedocs.io/en/stable/cli.html)
(exit zero, no stderr) for every accepted original/recovered result, separately
from strict pypdf reopen and independent Poppler diagnostics and two-page
raster equality. It uses only ephemeral generated files. The hosted probe
records its native qpdf/Poppler versions and tests actual exclusive output
creation, not browser execution. Without qpdf the script explicitly reports
`qpdf_checked: false`; ordinary diagnostic-free Poppler parsing is **not**
a full structural certification. Even qpdf cannot certify semantic fidelity.

## Initial actual local receipt (2026-12-31)

Python 3.12, pypdf 6.21.4, Poppler 26.05.0; qpdf unavailable on this worker.
No file writes attempted here. Two reference pages contain distinct text and
colored shapes. Both page rasters at 72 dpi matched byte-for-byte, and both
known text sentinels were recovered in each accepted reconstruction.

| Input | Result | Observation |
| --- | --- | --- |
| Clean 929 bytes | Parseable | strict parser and independent render matched; no copy needed |
| Incorrect startxref | Recovered | separate 935-byte output, same two raster hashes |
| Incorrect object offset | Recovered | separate 935-byte output, same two raster hashes |
| Missing EOF | Failed | stream ended unexpectedly |
| Truncated before xref | Failed | stream ended unexpectedly |
| Missing content object | Failed | expected text/page content did not survive |
| Encrypted fixture | Failed/refused | no password handling |
| Non-PDF bytes | Failed/refused | not a PDF header |

Both reconstructed byte streams have SHA-256
`37619fd218b188032ddeb3acd40b29abe1e3e4ad85fd67893a76b1c95f36da07`.
Reference Poppler raster SHA-256 values (renderer-version-dependent):
`193fc920894155d5f026baa1d22eeae58ce965c70fd84c11be46e7a660f0ff03`,
`4801f03ef0bc39fbbfe878beb839c264b7d76bf45429f6fc812331fbbf4198a2`.
Reproducibility checks compare rasters against a fresh same-run reference,
not hard-coded version-specific pixels. Repaired output is not necessarily
smaller; this result grew by six bytes.

## Remaining browser/release gate

The experiment only covers two synthetic pointer corruptions and five refusal
controls. Real damage may be ambiguous, hide missing pages, alter metadata or
structures, lose contents or signatures, or even be malicious. The synthetic
oracle knows the correct pages; users' damaged files lack such ground truth.
A clean render does not prove annotations, attachments, links, forms, metadata,
layers, signatures, or historical revisions survived. Recovery is never
sanitization or decryption. Keep #386 open for browser-local implementation
and acceptance: a maintained patched and license-reviewed isolated browser
engine, CPU/memory/time bounds, supported structural damage and rejection
matrix, visible possible-loss diagnostics, independent syntax/render and
feature-specific verification, private separate downloads and no upload,
cancellation & malformed-file safety, and native browser/device acceptance.
No production claim, no route, no automatic recovery of real unknown inputs.
