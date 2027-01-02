import { makeCsvPdf, CsvPdfError, CSV_PDF_LIMITS } from '../prototypes/csvPdf'
import { runCandidateWorker } from './protocol'

runCandidateWorker(CSV_PDF_LIMITS.bytes, (bytes, options) => {
  if (Object.keys(options).some(key => key !== 'delimiter' && key !== 'orientation') ||
    (options.delimiter !== 'comma' && options.delimiter !== 'semicolon' && options.delimiter !== 'tab') ||
    (options.orientation !== 'portrait' && options.orientation !== 'landscape')) {
    throw new CsvPdfError('input', 'Invalid table PDF settings.')
  }
  const delimiter = options.delimiter === 'semicolon' ? ';' : options.delimiter === 'tab' ? '\t' : ','
  return makeCsvPdf(bytes, { delimiter, orientation: options.orientation })
}, (error): error is CsvPdfError => error instanceof CsvPdfError)
