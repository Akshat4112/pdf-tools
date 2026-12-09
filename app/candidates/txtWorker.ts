import { makeTextPdf, TextPdfError, TEXT_PDF_LIMITS } from '../prototypes/textPdf'
import { runCandidateWorker } from './protocol'

runCandidateWorker(TEXT_PDF_LIMITS.bytes, (bytes, options) => {
  const paper = options.paper === 'letter' ? 'letter' : 'a4'
  return makeTextPdf(bytes, { paper, heading: options.heading })
}, (error): error is TextPdfError => error instanceof TextPdfError)
