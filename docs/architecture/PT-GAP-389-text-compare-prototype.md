# Selectable-text comparison prototype (#389)

Research-only local module. Not part of the production UI or route table; do not describe as a shipped feature. Existing Compare PDFs matching-page rendered mode is unchanged. No new dependency, source edit, upload, network service, OCR, signing, or PDF output.

The prototype consumes the bounded, strict existing PDF.js adapter one page at a time, retaining extracted characters and declared EOL markers exactly as returned, not normalized for semantic or visual equivalence. Limits: 25 MiB and 40 pages per input, 64k characters/10k items per page, 1M characters/80k items across both documents, 512 worker chunks per page/2048 across both inputs, existing 30-second soft deadline. Excess character/item evidence marks that page unavailable and discards remaining chunks without inspecting them; PDF.js reader cancellation mid-stream can race with outstanding chunks, so draining remains bounded by chunk quota and overall deadline. Exhausting either chunk cap or deadline cancels the entire operation with no report. Abort races pending read promises and destroys the parser through its owned signal. These bound inspected/retained evidence and consumed chunks, not all PDF parsing allocation or synchronous work. PDF.js can extract hidden text, order text differently, or fail to map characters accurately; apparent equality of extracted strings is not document equivalence.

- Only supported nonempty text pages enter alignment. Image-only/scanned, blank, unmapped/replacement-character, unsupported or limit cases are unknown/partial; no OCR or blank assertion. Use rendered comparison to assess visual content.
- Equal character strings occurring exactly once on each side match, even across changed page numbers. A position change may stem from insertion/deletion/reordering. Repeated content anywhere on either side is ambiguous; no pairing guess.
- One unmatched selectable-text page on each side between the same consecutive matching boundary anchors (or document boundaries) is a **change candidate**. Compute just the maximal common prefix/suffix and remaining changed lengths in Unicode code points; not a full diff or semantic label. Other unmatched pages are not proven added/deleted.
- Metadata, forms, annotations, images, fonts, clipping, layout and actual reading order are outside scope. A metadata-only control should match extracted text; rendered comparison remains authoritative for its own sampled visual scope.
- Summary and default optional structured UTF-8 TXT report contain fixed labels, page numbers/counts, lengths and statuses only; no filename, source text, metadata or URLs. A separate affirmative local-download consent is required even for the summary, and a distinct explicit choice is required to include text excerpts (maximum 160 code points per side / candidate, truncation explicit). Excerpts may be sensitive, must be previewed and reviewed before any sharing. No external sharing or auto-download is implemented. Report verification checks UTF-8/output bounds; tests independently parse JSON. Abort or source replacement must discard active result; future UI must wire source lifetime to signal and clear/destroy state and URLs on reset.

Open gates: actual public route opt-in mode design and integration, source/reset/cancellation/attention tests in real UI, accessible/localized review panel, independent text extraction for non-Latin/complex PDFs, native Safari and real-device checks. Do not close #389 from this prototype.

## Gated loopback-only browser evidence

The separate research harness is under `app/research/text-compare/`, not imported by the public app; its Vite configuration refuses to build unless explicitly enabled and an absolute output directory outside this repository is specified. The preview binds only to 127.0.0.1:4193. Do not copy its output into public assets, a deployment, or a published directory. Run only with synthetic files:

```sh
cd app
export PDF_TOOLS_TEXT_RESEARCH=1
export PDF_TEXT_RESEARCH_OUT_DIR="$(mktemp -d)"
npx vite build --config research/text-compare/vite.config.ts
npx playwright test --config research/text-compare/playwright.config.ts
```

The harness shows a local summary, requires opt-in separately for excerpts and report preparation, previews exact output as inert text, and requires a distinct review confirmation before an explicit download. Source replacement, reset, discard, cancel and page exit discard pending/report state and revoke the one report object URL. Desktop and mobile-emulated Chromium tests verify keyboard focus, exact downloaded bytes matching preview, default no source strings, consent and stale-state guards, blocked off-origin requests, no page errors, and recovery. Real browser cancellation tests instrument (without replacing) the native reader promise and worker terminate method; they wait for an actual PDF.js text chunk and a subsequent genuinely pending read from that same reader, then trigger Cancel, source replacement, or Start over. Workers terminate, no stale result appears and a healthy new comparison runs. This is actual desktop/mobile-emulated Chromium evidence only, not physical-device Safari, VoiceOver/TalkBack or general PDF.js lifecycle proof.

The normal custom-domain app build still produces 50 existing indexed-route artifacts, excludes the harness directory and prototype marker from public HTML/JS, and leaves original visual comparison unchanged. Public product integration, localized copy, native device/assistive-technology validation and more diverse text fixtures remain gates.
