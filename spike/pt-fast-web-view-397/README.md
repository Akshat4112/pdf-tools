# #397 — Fast Web View / linearization research

**Hold production exposure.** Native local conversion is feasible, but the tested PDF.js reader requested substantially more bytes before first-page rendering from the linearized output than from an equivalent ordinary rewrite. This is separate from compression and is not an implemented product capability.

## Engine and provenance

- qpdf [12.4.4 release](https://github.com/qpdf/qpdf/releases/tag/v12.4.4) is a maintained native reference; the [upstream license](https://qpdf.readthedocs.io/en/stable/license.html) is Apache-2.0. Its [linearization documentation](https://qpdf.readthedocs.io/en/stable/linearization.html) explains hint-table validation and [CLI](https://qpdf.readthedocs.io/en/latest/cli.html) documents conversion. Its checking mode is not proof of every aspect of conformity.
- The existing local official native x86-64 archive was reused. SHA-256 `97a6a97d983827e9e89694b02936c41bd832af0646a7dd0058825cb4f6da4f04` matches the official release asset digest checked during related native reference research; `qpdf --version` independently reported 12.4.4. No binary or new dependency is redistributed here.
- Native CLI is **not** a qualified browser engine. A maintained, patched, reproducible WASM build, complete transitive dependency license/notice/SBOM review and browser resource limits remain necessary. The current app dependency is PDF.js 6.4.299 (reader), not a linearization writer. Do not equate Apache licensing of qpdf with permission for every wrapper or binary dependency.
- Keep local document processing as default. There is no remote document service, arbitrary document intake, product route, feature flag, release or change to compression.

## Executed independent structure/content verification

ReportLab 4.4.10 generated original deterministic, unencrypted, unsigned fixtures: one page with simple text/vector marks, and 32 pages with a small first page and denser vector content on later pages. Each input was written twice with qpdf deterministic IDs, with the linearization flag as the only option difference. Both outputs passed qpdf syntax checks; both linearized outputs reported no hint-table errors and independent Poppler 26.05.0 `pdfinfo` reported Optimized=yes. Independent PyMuPDF 1.26.6 matched text, page size, rotation, and 72-dpi raster sample digests on all pages of all variants. Original source bytes were unchanged. This establishes only these fixtures, not arbitrary document fidelity, signature, encryption, or standards compliance.

| Fixture | Source bytes | Ordinary qpdf bytes | Linearized qpdf bytes | Linearization overhead vs ordinary |
|---|---:|---:|---:|---:|
| 1 page | 1,563 | 1,365 | 1,877 | +512 (37.51%) |
| 32 pages | 799,487 | 641,007 | 641,634 | +627 (0.10%) |

Both linearized outputs exceed the size of the corresponding ordinary rewrites. The single-page linearized output also exceeds the original source. Therefore smaller size cannot serve as a Fast Web View acceptance criterion, and the reduction against the multi-page source is not attributable to linearization itself.

## Executed local first-page range experiment

PDF.js 6.4.299 (exact app pin), Node 24.24.0, @napi-rs/canvas 1.0.10. A local loopback-only server served **only the frozen synthetic fixture hashes**, with HTTP 200 response headers, a throttled initial body, and valid HTTP 206 Range responses. The reader disables streaming and automatic prefetch to isolate on-demand requests. It opens the PDF, verifies the page count, extracts the first-page text and renders page one to canvas; all output raster digests match. The log snapshots actual server-queued bytes through completed page-one rendering. This is not a WAN timing measurement or browser-device acceptance.

| Range chunk | Ordinary 206 payload / count | Linearized 206 payload / count |
|---|---:|---:|
| 16 KiB | 18,415 bytes / 2 (2.87% of file) | 510,562 bytes / 32 (79.57% of file) |
| 64 KiB | 116,719 bytes / 2 (18.21% of file) | 641,634 bytes / 10 (100% of file) |

Each setting was repeated twice against regenerated exact source/output hashes; 206 counts and payload sizes matched both repetitions. In the 16 KiB final runs the ordinary initial canceled 200 response queued an additional 4,096 bytes; at 64 KiB it queued either 0 or 4,096 bytes. The linearized initial canceled 200 response queued zero bytes in the final runs. The receipt includes half-open range offsets and the observed queued-byte counts, including those initial 200 bytes. At 16 KiB the linearized reader fetched about 27.7x the ordinary 206 payload; at 64 KiB it fetched the entire linearized file. This is negative evidence for the tested reader and fixture, not a claim that every reader behaves this way. Do not advertise a faster first page based on the structural flag alone.

## Reproduce

Use the native qpdf 12.4.4 reference executable verified against its [official release archive](https://github.com/qpdf/qpdf/releases/download/v12.4.4/qpdf-12.4.4-bin-linux-x86_64.zip), separate Python 3.12.16 environment with ReportLab 4.4.10/PyMuPDF 1.26.6 and Poppler 26.05.0, and the existing app lock-installed Node dependency tree with @napi-rs/canvas 1.0.10. PyMuPDF is test-only and not incorporated or shipped. Run with an unused output directory (creation must succeed, no overwriting existing files); generated PDFs stay local and outside Git.

```sh
python3 spike/pt-fast-web-view-397/probe.py /path/to/verified/bin/qpdf /tmp/pt397-fresh-fixtures
node spike/pt-fast-web-view-397/range.mjs app/node_modules /tmp/pt397-fresh-fixtures 16384
node spike/pt-fast-web-view-397/range.mjs app/node_modules /tmp/pt397-fresh-fixtures 65536
```

The range script verifies both exact synthetic PDF hashes before serving; different library/build versions may change hashes and require a separately reviewed reproduction. Server binds only to 127.0.0.1 and shuts down after the probe. No PDF bytes, binary or external user data are committed. `receipt.json` contains the final executed structure and four range-run records.

## Recommendation and outstanding gate

Keep #397 as research evidence, not release approval. Native feasibility, independent structural/readback checks, size trade-off and a reproducible negative first-page observation are established. Before shipping, qualify a patched maintained browser-local writer, investigate the reader's observed range pattern with representative self-authored text/image/mixed and large documents across exact browser/device routes, validate correct HTTP range handling on the intended **user-controlled serving environment**, separately measure real first-page timing and bytes, and reject unsafe/unsupported inputs including encrypted or signed files pending explicit policies. Add cancellation, memory/bounds, source preservation, independent output validation and clear Help that serving/viewer support matters. Do not conflate compression with progressive access, or claim privacy/fidelity beyond observed tests.
