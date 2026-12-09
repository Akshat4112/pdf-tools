import { makeCsvPdf, CsvPdfError, CSV_PDF_LIMITS } from '../prototypes/csvPdf'
import { runCandidateWorker } from './protocol'

runCandidateWorker(CSV_PDF_LIMITS.bytes, (bytes, options) => {
  const delimiter = options.delimiter === 'semicolon' ? ';' : options.delimiter === 'tab' ? '\t' : ','
  return makeCsvPdf(bytes, { delimiter, orientation: options.orientation === 'landscape' ? 'landscape' : 'portrait' })
}, (error): error is CsvPdfError => error instanceof CsvPdfError)
