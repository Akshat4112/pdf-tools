# #390 — Standalone hidden-data inspection and sanitation feasibility

**Decision (2026-12-23): evaluate a narrowly scoped local inventory/review workflow, defer public sanitation claims.** The current [metadata controls #183](../../docs/tools/PT-EDIT-013-remove-title-author.md) support selected Info/XMP actions and explicitly do not perform general sanitization. [#200](https://github.com/Akshat4112/pdf-tools/issues/200) concerns redaction-dependent content removal and is separate. Neither an Info/XMP edit, a visible overlay, a clean page render, nor a successful parser establishes hidden-data absence. See [Adobe's hidden-content categories](https://helpx.adobe.com/acrobat/desktop/protect-documents/redact-pdfs/redactable-data.html) and [selective hidden-content workflow](https://helpx.adobe.com/ie/acrobat/desktop/protect-documents/redact-pdfs/sanitize.html) for the distinction between candidate inventory and removal.

## Executed synthetic inventory

Five one-page fixtures contain combinations of synthetic Info title, document XMP, an embedded attachment, an inert JavaScript comment marker (never executed), text annotation, hidden optional-content group and an incremental revision replacing earlier metadata. All are created locally with pypdf 6.21.4. In the complex fixture, the earlier Info value remains in escaped PDF string bytes despite the current title changing; both readers reopen the older prefix and confirm that prior value. The hidden text is not in the ordinary visible page's extracted text but remains in the decoded content stream. This is precisely why rendering or inspecting a current metadata field is insufficient.

The read-only pypdf inventory is independently checked with PyMuPDF 1.26.6 metadata, XMP, attachment names/bytes, optional-content presence and prior-revision retrieval. For these fixed ASCII markers only, the second reader searches both raw bytes, current uncompressed object dictionaries and decoded streams (including the pypdf octal underscore spelling). The complex fixture reports **all eight** markers: Info, XMP, attachment, script, comment, layer name, hidden layer text, prior revision. The eligible and unsupported-annotation variants report the expected five present markers; layer-only and revision-only variants separately exercise their respective unsupported structures. This is evidence for fixed synthetic sentinels, not a complete forensic scanner.

## Explicitly reviewed synthetic removal subset

The standalone test runner uses the existing pdf-lib 1.17.1 writer in Node, no new runtime. It accepts exactly a test-confirmed complete selection of five present fixture classes: **Info, XMP, embedded files, catalog script and text comments**. It first checks fixed one-page structure, catalog/name-tree/page keys, static font-only resources and comment subtype. It removes the selected text annotation from the in-memory source page, copies only that page and its supported resources into a fresh PDF with metadata updates disabled; it does not save the old catalog/trailer or mutate original bytes. This is not a UI or a general graph traversal. New file only; no automatic removal based on detection.

| Test | Result |
| --- | --- |
| Eligible, complete selected classes and confirmation | New candidate prepared; independent checks passed |
| Complex (layers + revision history) | Refused, no output |
| Layer-only | Refused, no output |
| Revision-only | Refused, no output |
| Non-text annotation | Refused, no output |
| No explicit confirmation | Refused, no output |
| Partial selection | Refused, no output (must not silently remove unselected classes) |

The independent result inventory finds none of the known sentinel classes; raw and decoded MuPDF searches find none of the eight ASCII markers. Strict pypdf and PyMuPDF reopen the candidate without repair. Visible page text and geometry exactly match the eligible source, and page pixels match excluding the deliberately selected text-comment appearance. Original source hashes match for every fixture. The separate complex source remains unchanged; no claim was made that its layer or prior revision could be safely sanitized. See report.json for actual inventories, refusal reasons and readback. The fixture's script is an inert comment and no script execution was invoked.

## Reproduce (synthetic only)

From repository root, lock-installed app dependencies (npm --prefix app ci), Python 3.12 with pypdf 6.21.4/PyMuPDF 1.26.6 and Node 24:

```sh
WORK=$(mktemp -d)
python3 -B spike/pt-hidden-data-eval/synthetic.py generate "$WORK"
node spike/pt-hidden-data-eval/selected.mjs app "$WORK"
python3 -B spike/pt-hidden-data-eval/synthetic.py validate "$WORK" > "$WORK/report.json"
```

The fixed test files are generated in a new temporary directory. The inventory and manipulated PDF are not accepted from arbitrary user input. This probe does not establish a general safe document processor, production sanitizer or guarantee about sensitive information. The hidden-data search method, source hash checks, explicit selection and refusal tests apply only to the fixture shapes.

## Remaining acceptance

1. Build a bounded local **read-only inventory** of actual reachable and unreachable objects, inherited and page/object metadata, file spec/AF tree, JavaScript and other actions, forms, annotations, optional-content layers, previous cross-reference/revision chains, embedded thumbnails/indexes, and hidden/cropped content. Distinguish observed, unknown, unsupported and historical bytes; never execute actions. Exact user-specific review and explicit selection precede removal; no automatic blanket process.
2. Scope each supported removal class independently with graph/reference/revision analysis. Preserve unrelated content and all supported unselected classes, do not leave orphaned sensitive objects/streams or previous revisions, and refuse unsupported/encrypted/signed/complex input. This one fixture deliberately rebuilds only a supported static page and refuses partial selections; arbitrary fonts, nested resources or PDF forms require separate proof.
3. Independently validate syntax, actual downloaded output, exhaustive scoped object/stream/attachment/text/render readback with representative sentinels incl. encodings, compressed and incremental objects, and refusal/cancellation tests. A raw string scan alone is not proof of hidden-data absence; the fixture scanner is intentionally simple.
4. Qualify maintained engines and all supported browser/device, memory, authorization and privacy behaviors; keep unknown structures hidden rather than claiming sanitized. No new dependency or quota in this evaluation. Never market this as permanent redaction, legal compliance or a universal sanitization guarantee.

This is evidence toward #390 only, not a release or completion signal for #183/#200. The actual user review UI, generalized selective removal and independent complete-scope validation remain open.
