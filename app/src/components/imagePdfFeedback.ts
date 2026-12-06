/** Tool-local messages stay in the lazy Images-to-PDF workspace. Never pass filenames here. */
const DE: Readonly<Record<string, string>> = {
  'Enter a margin of zero or more points.': 'Gib einen Seitenrand von mindestens 0 Punkten ein.',
  'Choose valid page sizing, fit, DPI and margins.': 'Prüfe Seitengröße, Bildanpassung, DPI und Seitenränder.',
  'The selection exceeds 25.6 million pixels. Remove images or resize them.': 'Die Auswahl überschreitet insgesamt 25,6 Millionen Pixel. Entferne oder verkleinere Bilder.',
  'The selection exceeds 25.6 million pixels. Resize images or use fewer files.': 'Die Auswahl überschreitet insgesamt 25,6 Millionen Pixel. Verkleinere Bilder oder verwende weniger Dateien.',
  'An image exceeds 16 million pixels. Resize it and try again.': 'Ein Bild überschreitet 16 Millionen Pixel. Verkleinere es und versuche es erneut.',
  'Use at most 300 images and 50 MiB of image files in total.': 'Verwende höchstens 300 Bilder mit insgesamt maximal 50 MiB.',
  'This image or its orientation metadata is damaged.': 'Dieses Bild oder seine Ausrichtungsmetadaten sind beschädigt. Wähle eine andere Datei.',
  'Use a static PNG or an 8-bit baseline/progressive JPG.': 'Verwende ein statisches PNG oder ein JPG mit 8 Bit (Standard oder progressiv).',
  'Image previews are unavailable in this browser.': 'Bildvorschauen sind in diesem Browser nicht verfügbar.',
  'This image could not be decoded. Remove it or choose another file.': 'Dieses Bild konnte nicht gelesen werden. Entferne es oder wähle eine andere Datei.',
  'Image decoding is unavailable in this browser.': 'Dieser Browser kann Bilder nicht für den Export lesen.',
  'Image dimensions do not match its header.': 'Die Bildabmessungen stimmen nicht mit den Angaben im Dateikopf überein.',
  'Select at least one image.': 'Wähle mindestens ein Bild aus.',
  'The output page count is incorrect.': 'Die Seitenzahl der erzeugten PDF-Datei stimmt nicht.',
  'The output page sizing is incorrect.': 'Die Seitengrößen der erzeugten PDF-Datei stimmen nicht.',
  'Internal progress error.': 'Interner Fehler bei der Fortschrittsanzeige.',
  'The generated output did not pass verification.': 'Die erzeugte Datei hat die Prüfung nicht bestanden.',
  'Processing stopped unexpectedly.': 'Die Verarbeitung wurde unerwartet beendet.',
}

export function localizeImagePdfFeedback(message: string): string {
  const couldNotDecode = /^Image (\d+) could not be decoded\.$/.exec(message)
  if (couldNotDecode) return `Bild ${couldNotDecode[1]} konnte nicht gelesen werden.`
  const embedding = /^Embedding image (\d+) of (\d+)$/.exec(message)
  if (embedding) return `Bild ${embedding[1]} von ${embedding[2]} wird eingebettet`
  const verifying = /^Verified page (\d+) of (\d+)$/.exec(message)
  if (verifying) return `Seite ${verifying[1]} von ${verifying[2]} geprüft`
  return Object.hasOwn(DE, message) ? DE[message] : message
}
