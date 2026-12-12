# Synthetic DOCX reflow probe (PT-SP-006)

This standalone diagnostic tests two repository fixtures in desktop Chromium, Firefox
and Linux WebKit. It is not a user-file parser, a public route, or a fidelity claim.

From the repository root, with the locked app dependencies, Playwright browsers,
qpdf and Poppler (`pdftotext`) available:

```sh
python3 scripts/generate_office_probes.py
PYTHONPATH=scripts python3 -c 'from benchmark_office_rendering import complex_docx, CORPUS, DOCX_SLICE; complex_docx(CORPUS / DOCX_SLICE)'
node app/spikes/office-reflow/run.mjs
```

The runner opens temporary browser contexts and a loopback-only host. It optionally
accepts `PDF_TOOLS_CHROMIUM_PATH` for a test Chromium executable. Both exact fixture
hashes are checked before ZIP extraction; generator-byte drift is a refusal, not
something to work around by accepting arbitrary fixtures. No production build or
shared PDF Tools UI imports the probe. No new dependencies are needed.

- O-01 contains one plain paragraph with German characters and an em dash. The
  download must be one page, pass qpdf and yield exactly the original selectable
  text in Poppler. Standard Helvetica on US Letter is a deliberate new layout.
- O-02 contains a table and two columns. The probe must refuse it rather than
  silently discard layout. Changed and oversized bytes must also be refused.
- Once modules have loaded, the runner fails on any observed request during
  conversion/download. The resulting object URL is revoked and each context
  closes. This is not a storage/privacy audit or an arbitrary ZIP safety test.

This adds evidence for a narrow reflow concept, not Word layout replication.
For a release decision, real parser and bounded archive admission, multiple
paragraphs, spacing/wrapping, broader Unicode, styles/fonts, richer layout,
cancellation and repeat runs, native devices and target-tool comparison remain
open. XLSX, PPTX and the inverse PDF-to-Office directions are not evaluated.
