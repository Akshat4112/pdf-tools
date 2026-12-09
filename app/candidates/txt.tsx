import { StrictMode } from 'react'
import { createRoot } from 'react-dom/client'
import { DocumentConversionWorkspace } from './DocumentConversionWorkspace'
import { TEXT_PDF_LIMITS } from '../prototypes/textLimits'

createRoot(document.getElementById('root')!).render(
  <StrictMode><DocumentConversionWorkspace
    title="TXT to PDF" formats={['.txt']} byteLimit={TEXT_PDF_LIMITS.bytes} pageLimit={TEXT_PDF_LIMITS.pages}
    hint="UTF-8 only, up to 256 KiB or 100,000 characters after expanding tabs. Simple Latin and supported punctuation only; unsupported characters stop conversion."
    createWorker={() => new Worker(new URL('./txtWorker.ts', import.meta.url), { type: 'module' })}
    settings={<><label htmlFor="txt-paper">Paper</label>
      <select id="txt-paper" name="paper"><option value="a4">A4</option><option value="letter">Letter</option></select>
      <label htmlFor="txt-heading">Optional heading</label>
      <input id="txt-heading" name="heading" type="text" maxLength={TEXT_PDF_LIMITS.headingChars} /></>}
  /></StrictMode>,
)
