# Local HTML-to-PDF bounded evidence (#213)

**Research only; hold R4.** This does not ship a sanitizer, HTML parser or browser converter. No upload, user document, live route, browser HTML insertion, URL capture, new app package or arbitrary input is accepted. The fixed authored strings are parsed into a narrow text-block representation, then independently typeset as inert PDF text. The existing #406 structured conversion proof covers Markdown and email, not HTML; the repository main tree `83628e308f60316338d44ab9a5e3bfe232feded6` has no HTML converter candidate in the app. Avoid duplication of those workflows.

## Exact synthetic profile

- Fixed unadorned, nonnested h1/h2/p snippets only, no attributes; plain printable ASCII and decoded ordinary entity text.
- A4-like 595×842 pt, Helvetica/Helvetica-Bold at 11/16/20 pt, minimum 48 pt horizontal margins, 37 pt baseline spacing. Source limit 4,096 UTF-8 bytes, 20 blocks/page, two pages maximum. Refuse measured overwide lines rather than silently clip or wrap.
- No CSS, scripts, images, fonts from input, hyperlinks, markup nesting or general HTML parsing/fidelity promised. No source-to-browser DOM rendering, active PDF annotations or attachments.
- Unsupported synthetic markup—including inert script declaration markers, reserved example.invalid image/stylesheet/link declarations, style, nesting, unclosed markup—and non-ASCII, source/page/line overflow are refused without writing PDFs. No actual scripts were executed, no real external resource was fetched. Mocked Python network clients recorded zero attempts; this is a harness observation, **not** browser, OS-wide network isolation or production security verification.

## Reproduction and receipt

Run in a dedicated local test environment only, with pre-installed ReportLab 4.4.10, PyMuPDF 1.26.6, Python 3.12.16, native qpdf 12.4.4 and Poppler pdftotext. No dependency added to the app. Use a reviewed existing qpdf executable, not an uploaded file:

```sh
python3 -B spike/pt-html-213/probe.py /path/to/qpdf
```

Actual run: two accepted documents (3 total PDF pages, 25 selectable lines), 11 expected refusals. PyMuPDF independently reopened all pages, checked exact source text/order, dimensions, text bounding boxes, heading sizes, links/annotations/widgets/images/embedded file counts and nonblank raster. Poppler independently extracted exact expected lines; native qpdf syntax checks both 0. Source/output and raster SHA-256 observations in `report.json`; no fixture output PDFs are committed. The hashes describe the observed local version set, not cross-platform deterministic render equivalence. Qpdf came from the previously verified 12.4.4 reference (#564); here it is an independent PDF reader, not the renderer. The fixture set is our own generated text, containing no user or employer material.

Python's HTMLParser was used strictly in a fixed-fixture-only harness and is **not** offered as a robust sanitizer. ReportLab and its base fonts were existing native research tools only, not evaluated/approved browser dependencies. No general CSS/Unicode/font fallback, wrapping, table/image handling, document structure, accessible tagging, cancellation, performance, preview/download, privacy/network or native browser/device acceptance was established.

## Remaining gate

Keep #213 open. R4/PT-REL-004, PT-SP-006 and PT-SEC-001 remain explicit dependencies. Before any real input implementation: choose and review bounded inert parse/typed representation policy and licensed local renderer; prevent execution or external contact by construction; require independent output and refusal evidence in every supported browser, enforce limits/cancellation, document the supported subset and every omission, and obtain owner approval. Do not silently flatten unsupported documents or imply web-page capture.
