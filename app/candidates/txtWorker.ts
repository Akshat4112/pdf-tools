import { makeTextPdf, TextPdfError, TEXT_PDF_LIMITS } from '../prototypes/textPdf'
import { runCandidateWorker } from './protocol'

runCandidateWorker(TEXT_PDF_LIMITS.bytes, (bytes, options) => {
  if (Object.keys(options).some(key => key !== 'paper' && key !== 'heading') ||
    (options.paper !== 'a4' && options.paper !== 'letter') || typeof options.heading !== 'string') {
    throw new TextPdfError('input', 'Invalid text PDF settings.')
  }
  const paper = options.paper
  return makeTextPdf(bytes, { paper, heading: options.heading })
}, (error): error is TextPdfError => error instanceof TextPdfError)
