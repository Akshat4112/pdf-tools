import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DocumentConversionWorkspace } from './DocumentConversionWorkspace'
import { CSV_PDF_LIMITS } from '../prototypes/csvLimits'

createRoot(document.getElementById('root')!).render(
  <StrictMode><DocumentConversionWorkspace
    title="CSV to PDF" formats={['.csv', '.tsv']} byteLimit={CSV_PDF_LIMITS.bytes} pageLimit={CSV_PDF_LIMITS.pages}
    hint="Choose UTF-8 CSV or TSV, up to 256 KiB, 12 columns, 1,000 records and 4,000 text units per cell. Include a header. Cells are printed as literal text, never evaluated. Only supported Latin characters are rendered."
    createWorker={() => new Worker(new URL('./csvWorker.ts', import.meta.url), { type: 'module' })}
    settings={<><label htmlFor="csv-delimiter">Delimiter</label>
      <select id="csv-delimiter" name="delimiter"><option value="comma">Comma</option><option value="semicolon">Semicolon</option><option value="tab">Tab</option></select>
      <label htmlFor="csv-orientation">Page orientation</label>
      <select id="csv-orientation" name="orientation"><option value="portrait">Portrait</option><option value="landscape">Landscape</option></select></>}
  /></StrictMode>,
)
