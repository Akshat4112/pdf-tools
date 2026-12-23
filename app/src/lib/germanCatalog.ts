import { SITE_BASE } from './siteConfig.ts'
import { TOOLS, type ToolId } from '../registry.ts'
import { hasGermanPage } from './localizedRoutes.ts'
export { GERMAN_CATALOG_META } from './germanCatalogMeta.ts'

/**
 * PT-SEO-010: German catalog is the first fully authored localized page.
 * Merge, Split, Rotate, Delete Pages, Extract Pages, Organize and Images to PDF have translated workflows; other tools and legal/help routes remain
 * at existing English canonical URLs and are explicitly labelled as such here.
 * Never add untranslated tools or policy pages to the German sitemap.
 */

const germanTitles: Record<ToolId, string> = {
  'print-layout': 'PDF-Seiten pro Blatt',
  'fill-forms': 'PDF-Formulare ausfüllen',
  'resize-pages': 'PDF-Seitengröße ändern',
  'extract-images': 'Originalbilder aus PDF extrahieren',
  'sign-pdf': 'PDF visuell unterschreiben',
  'edit-pdf': 'PDF bearbeiten',
  crop: 'PDF-Seiten zuschneiden',
  merge: 'PDFs zusammenfügen',
  split: 'PDF teilen',
  rotate: 'PDF drehen',
  'delete-pages': 'PDF-Seiten entfernen',
  'extract-pages': 'PDF-Seiten extrahieren',
  organize: 'PDF-Seiten organisieren',
  'images-to-pdf': 'Bilder in PDF umwandeln',
  'pdf-to-jpg': 'PDF in JPG umwandeln',
  'pdf-to-png': 'PDF in PNG umwandeln',
  'compare-pdfs': 'PDFs vergleichen',
  reader: 'PDF lesen',
  'page-numbers': 'Seitenzahlen hinzufügen',
  watermark: 'Wasserzeichen hinzufügen',
  'pdf-to-text': 'PDF-Text exportieren',
  'doc-info': 'PDF-Dokumentinformationen prüfen',
  compress: 'PDF komprimieren',
}

/** All strings below are authored public copy; never insert document text. */
const descriptions: Record<ToolId, string> = {
  'print-layout': '2 oder 4 PDF-Seiten pro Blatt.',
  'fill-forms': 'Felder ausfüllen und eine bearbeitbare Kopie speichern.',
  'resize-pages': 'Seitenformate ändern, Ränder ergänzen oder eine leere Seite einfügen.',
  'extract-images': 'Unterstützte eingebettete JPEG-Dateien speichern.',
  'sign-pdf': 'Sichtbare Unterschriften in einer PDF-Kopie platzieren, ohne Zertifikat.',
  'edit-pdf': 'Text, Bilder und Markierungen lokal hinzufügen.',
  crop: 'Sichtbare Seitenränder in einer PDF-Kopie zuschneiden. Verborgene Inhalte bleiben erhalten.',
  merge: 'Mehrere PDFs in der gewünschten Reihenfolge zu einer Datei verbinden.',
  split: 'Ein PDF nach Seitenbereichen oder in einzelne Seiten aufteilen.',
  rotate: 'Ausgewählte PDF-Seiten um 90 Grad drehen.',
  'delete-pages': 'Ganze Seiten aus einer neuen PDF-Kopie entfernen; keine Schwärzung.',
  'extract-pages': 'Ausgewählte Seiten zu einer neuen PDF-Datei zusammenstellen.',
  organize: 'Seiten sortieren, drehen, kopieren oder entfernen und das Ergebnis prüfen.',
  'images-to-pdf': 'JPG- und PNG-Bilder in ein PDF-Dokument einfügen.',
  'pdf-to-jpg': 'PDF-Seiten als JPG-Bilder exportieren.',
  'pdf-to-png': 'PDF-Seiten als PNG-Bilder exportieren.',
  'compare-pdfs': 'Zwei PDFs lokal vergleichen und sichtbare Seitenänderungen prüfen.',
  reader: 'PDF-Seiten anzeigen, vergrößern und vorhandenen Text durchsuchen.',
  'page-numbers': 'Sichtbare Seitenzahlen zu einer PDF-Kopie hinzufügen.',
  watermark: 'Ein sichtbares Textwasserzeichen in eine PDF-Kopie einfügen.',
  'pdf-to-text': 'Vorhandene Textebenen als TXT exportieren; ohne OCR.',
  'doc-info': 'Seitenzahl, Abmessungen und verfügbare Metadaten prüfen.',
  compress: 'Die tatsächliche Größe einer neuen PDF-Kopie mit dem Original vergleichen.',
}

const escapeHtml = (value: string) =>
  value.replace(/[&<>"']/g, character => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character]!)

export function germanCatalogHtml(): string {
  const items = TOOLS.filter(tool => tool.implemented).map(tool =>
    '<li><a hreflang="' + (hasGermanPage(tool.route) ? 'de' : 'en') + '" href="' + SITE_BASE + (hasGermanPage(tool.route) ? 'de/' : '') + escapeHtml(tool.route.replace(/^\//, '')) + '/">' +
    escapeHtml(germanTitles[tool.id]) + '</a><p>' +
    escapeHtml(descriptions[tool.id]) +
    (hasGermanPage(tool.route) ? '' : ' <small>(Werkzeug derzeit auf Englisch)</small>') + '</p></li>',
  ).join('')
  return `<header class="tool-header">
    <p class="fl-eyebrow">KOSTENLOS · OPEN SOURCE</p>
    <h1>PDF-Tools direkt im Browser verwenden</h1>
    <p>Mit PDF Tools kannst du PDFs zusammenfügen, teilen, drehen, lesen und bearbeiten. Die vorhandenen Werkzeuge verarbeiten ausgewählte Dateien auf deinem Gerät. Ein Benutzerkonto ist nicht nötig.</p>
    <p><strong>Wichtiger Hinweis:</strong> Diese deutschsprachige Übersicht führt zu Werkzeugen und Hilfeseiten, die derzeit überwiegend auf Englisch angeboten werden. Weitere deutsche Seiten werden erst nach vollständiger Übersetzung veröffentlicht.</p>
    <p>Beim Laden der Website und ihrer Dateien stellt dein Browser eine Verbindung zu GitHub Pages her. Dokumentinhalte werden für die angebotenen lokalen Werkzeuge nicht an einen Konvertierungsserver hochgeladen.</p>
    <p><a href="${SITE_BASE}">English version</a> · <a href="${SITE_BASE}trust/">Nachweise ansehen</a> · <a href="https://github.com/Akshat4112/pdf-tools" rel="noopener noreferrer">Quellcode (MIT-Lizenz)</a></p>
  </header>
  <section aria-labelledby="de-tool-heading">
    <h2 id="de-tool-heading">Verfügbare PDF-Werkzeuge</h2>
    <ul class="hub-tool-list">${items}</ul>
  </section>
  <section aria-labelledby="de-limits-heading">
    <h2 id="de-limits-heading">So funktioniert die Verarbeitung</h2>
    <ol><li>Wähle das passende Werkzeug.</li><li>Öffne Dateien von deinem Gerät und prüfe die Einstellungen.</li><li>Kontrolliere das Ergebnis und speichere die fertige Datei.</li></ol>
    <p>Die üblichen Grenzen liegen bei 50 MiB pro Datei und 300 PDF-Seiten. Einzelne Funktionen haben engere Grenzen. Gescannte Dokumente benötigen für Texterkennung OCR; diese Funktion wird hier nicht angeboten. Änderungen können digitale Signaturen oder interaktive PDF-Inhalte beeinträchtigen. Seiten entfernen ist keine sichere Schwärzung.</p>
    <p>Weitere Informationen (auf Englisch): <a href="${SITE_BASE}privacy/">Datenschutzhinweise</a>,
    <a href="${SITE_BASE}limitations/">Grenzen der Werkzeuge</a> und
    <a href="${SITE_BASE}trust/">Quellcode und technische Nachweise</a>.</p>
    <p>Teile niemals vertrauliche Dokumente in öffentlichen GitHub-Issues.</p>
  </section>`
}
