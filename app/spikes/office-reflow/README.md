# Synthetic DOCX reflow probe (PT-SP-006)

This standalone diagnostic tests three repository fixtures in desktop Chromium,
Firefox and Linux WebKit. It is not a user-file parser, a public route, or a
fidelity claim.

From the repository root, with the locked app dependencies, Playwright browsers,
Python 3, qpdf and Poppler (`pdftotext`) available:

```sh
python3 scripts/generate_office_probes.py
PYTHONPATH=scripts python3 -c 'from benchmark_office_rendering import complex_docx, CORPUS, DOCX_SLICE; complex_docx(CORPUS / DOCX_SLICE)'
python3 app/spikes/office-reflow/reflow_fixture.py
node app/spikes/office-reflow/run.mjs
```

The runner opens temporary browser contexts and a loopback-only host. It optionally
takes one engine name (`chromium`, `firefox`, or `webkit`) and accepts
`PDF_TOOLS_CHROMIUM_PATH` for a test Chromium executable. All three exact fixture
hashes are checked before ZIP extraction. A changed fixture is a refusal, not
something to work around by accepting arbitrary input. No production build or
shared PDF Tools UI imports the probe. No new dependencies are needed.

- O-01 contains one plain paragraph with German characters and an em dash. The
  download must be one page, pass qpdf and yield exactly the original selectable
  text in Poppler.
- O-02 contains a table and two columns. The probe must refuse it rather than
  silently discard layout. Changed and oversized bytes must also be refused.
- O-03 contains three simple paragraphs. The middle paragraph must wrap at a word
  boundary. The one-page download must pass qpdf and Poppler reads the exact 35
  words in four lines, including punctuation and German characters. Its word
  bounds must stay inside the page margins and the paragraph gaps must be larger
  than the gap inside the wrapped paragraph. O-03 uses stored ZIP members so its
  fixture hash is independent of zlib's compressor.
- After module load the runner fails on any observed request during conversion or
  download. Each resulting object URL is revoked. This is not a storage/privacy
  audit or an arbitrary ZIP safety test.

Standard Helvetica at 12 pt on US Letter is a deliberate new layout, not Word
layout replication. Pagination, broader Unicode, styles/fonts, richer layout,
arbitrary file admission, cancellation, native devices and target-tool comparison
remain untested by this probe. XLSX, PPTX and the inverse PDF-to-Office directions
are not evaluated.
