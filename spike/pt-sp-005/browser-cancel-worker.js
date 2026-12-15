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
    self.postMessage({ text: data.text.normalize('NFC').trim() })
  } catch (error) {
    self.postMessage({ error: String(error) })
  } finally {
    await engine?.terminate()
  }
}
