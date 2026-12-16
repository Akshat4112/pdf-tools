// Loopback-only regression worker; never loaded by the PDF Tools app.
importScripts('./tesseract.js')

self.onmessage = async ({ data: { lang, image } }) => {
  let engine
  try {
    const local = path => new URL(path, self.location.href).href
    engine = await self.Tesseract.createWorker(lang, 1, {
      workerPath: local('./worker.js'),
      corePath: local('./core/'),
      langPath: local('./lang/'),
      workerBlobURL: false,
      cacheMethod: 'none',
      errorHandler: error => self.postMessage({ error: String(error) }),
    })
    await engine.setParameters({ tessedit_pageseg_mode: self.Tesseract.PSM.SINGLE_LINE })
    const { data } = await engine.recognize(new Uint8Array(image))
    await engine.terminate()
    engine = undefined
    const text = data.text.normalize('NFC').trim()
    const score = data.confidence
    // Keep an observed engine score, never invent a value or treat it as accuracy.
    const confidence = text && Number.isFinite(score) && score >= 0 && score <= 100 ? score : null
    self.postMessage({ text, confidence })
  } catch (error) {
    self.postMessage({ error: String(error) })
  } finally {
    await engine?.terminate()
  }
}
