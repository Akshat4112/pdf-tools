# PDF accessibility diagnostics (#392, phase 1)

In Document Info, first inspect the PDF and select **Inspect accessibility declarations**. A separate read-only panel reports declaration indicators, followed by an explicit list of manual checks. This is not a pass/fail checker, PDF/UA certificate, accessibility score or remediation tool. No file rewrite or upload takes place. Encrypted/locked files are refused; signed files can be inspected without claiming certificate validity.

## Automated scope
- Catalog Lang: missing, empty, syntactically plausible (bounded `Intl.Locale` parse), invalid or unknown. Does not verify actual document or passage language. No language value exported.
- MarkInfo flags independently checked against PDF.js, structure root and ParentTree dictionary declaration, number of pages with numeric StructParents. Counts of structure elements and declared local content references, including duplicate same-page MCID references and references without a page. Does not inspect content streams, validate ParentTree coverage, infer actual reading order or establish correctness of headings/tables/links.
- Figure/Formula roles (standard or directly role-mapped) count nonempty, missing, empty or unknown Alt declarations. Does not inventory every image or prove alt quality, decorative artifacts or equivalence.
- Terminal AcroForm field declarations count explicit alternate names (TU), not T internal names or V field values. XFA and ambiguous structures remain unknown. Does not prove actual accessible field labels, prompts, grouping or operation.

The local parser does not save or mutate the source. It uses bounded traversal (2,000 nodes, 12,000 visits, depth 24, 1,024 encoded bytes per inspected string) and the existing PDF byte/page limits. Unresolved declarations, unknown roles, cycles, and exhausted limits mark the report partial; counts are findings, not exhaustive totals. The report uses fixed labels, numeric counts and statuses only; no document-supplied filename, language value, alt text, page text, field names, values or URLs. The user must explicitly download the TXT structured JSON report; cancelling, clearing or replacing the source discards the working result.

## Manual validation and future work
Review real intended reading order with assistive technology; check language changes, headings, lists/tables, links, meaningful alt and artifacts, form instructions/keyboard/errors. Independent PDF/UA validation and manual accessibility checks are required before any conformance assertion. Editing language/tags/reading order/alt/artifact flags needs a separately scoped authoring project with original-content preservation, independent validated structure and actual assistive-technology review. App accessibility #150/#151 is separate. This PR only advances the read-only phase.

Synthetic tests check direct role mapping and unknowns, language syntax, duplicate refs, alternate names versus internal names, limits, cycles, XFA, signed indicator read-only behavior, locked/cancelled input, unchanged bytes, privacy sentinel exclusion and actual local browser report download/reset.
