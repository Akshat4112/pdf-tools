/** Synthetic Node fixture worker. Never an app worker or arbitrary input path. */
import { parentPort, workerData } from 'node:worker_threads'
import { createHash } from 'node:crypto'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import { createWorker, OEM, PSM } from 'tesseract.js'

export const MODEL_SHA256 = Object.freeze({
  eng: '45b4cb346724ac1774f1c36f42f182b887bcdb28ebe63e6fff90ac41f3fcff91',
  deu: '306c4280d0cbed46fbff727486bd43b92730181bae80f56941a091f363bdf28b',
})

async function main() {
  const { lang, png } = workerData
  if (!Object.hasOwn(MODEL_SHA256, lang) || !(png instanceof Uint8Array) || png.byteLength < 1 || png.byteLength > 5_000_000) {
    throw new RangeError('Fixture input outside local OCR scope')
  }
  const langPath = fileURLToPath(new URL(`./node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/`, import.meta.url))
  const model = await readFile(new URL(`./node_modules/@tesseract.js-data/${lang}/4.0.0_best_int/${lang}.traineddata.gz`, import.meta.url))
  if (createHash('sha256').update(model).digest('hex') !== MODEL_SHA256[lang]) throw new Error('Unpinned language artifact')
  // Only pinned installed local files; no user-supplied language names or URL.
  const worker = await createWorker(lang, OEM.LSTM_ONLY, { langPath, cacheMethod: 'none' })
  try {
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: '144' })
    const { data } = await worker.recognize(Buffer.from(png))
    return { text: data.text, confidence: data.confidence }
  } finally { await worker.terminate() }
}

if (parentPort) {
  try { parentPort.postMessage({ result: await main() }) }
  catch { parentPort.postMessage({ error: 'Local fixture recognition failed' }) }
}
