/** PT-UX-005: UI-only translations. Never translate user file names or document bytes. */
import { useSyncExternalStore } from 'react'

export type Locale = PageLocale
import { hasPublishedLocale, parseLocalizedPath, type PageLocale } from './lib/localizedRoutes'

type Dictionary = (message: string) => string | undefined
const dictionaries: Partial<Record<PageLocale, Dictionary>> = {}
const pending: Partial<Record<PageLocale, Promise<void>>> = {}

export function loadLocale(next: PageLocale): Promise<void> | undefined {
  if (next === 'en' || dictionaries[next]) return
  const load = next === 'de'
    ? () => import('./germanUi').then(({ default: words }) => (message: string) => Object.hasOwn(words, message) ? words[message] : undefined)
    : () => import('./spanishUi').then(({ default: translate }) => translate)
  return pending[next] ??= load().then(dictionary => { dictionaries[next] = dictionary })
    .finally(() => { delete pending[next] })
}

// Keep preferences in memory: PT-PD-003 prohibits web storage for the frontend.
// Only published German routes may initialize a German UI. Do not turn
// unshipped aliases or sibling project paths into German tool workspaces.
export function localeForPath(pathname: string): Locale {
  const route = parseLocalizedPath(pathname)
  return route && hasPublishedLocale(route.path, route.locale) ? route.locale : 'en'
}

let activeLocale: Locale =
  typeof window !== 'undefined' ? localeForPath(window.location.pathname) : 'en'
const listeners = new Set<() => void>()
const subscribe = (listener: () => void) => { listeners.add(listener); return () => { listeners.delete(listener) } }
const getSnapshot = () => activeLocale
const getServerSnapshot = (): Locale => 'en'

export function setLocale(next: Locale) {
  if (next !== 'en' && !dictionaries[next]) return
  activeLocale = next
  if (typeof document !== 'undefined') document.documentElement.lang = next
  listeners.forEach(listener => listener())
}

/** Exact UI messages only: no fuzzy matching or document-derived HTML. */
export function translate(message: string, language: Locale = activeLocale): string {
  if (language === 'es') return dictionaries.es?.(message) ?? message
  if (language !== 'de') return message
  const fileLimit = /^Up to (\d+) MiB per file · (\d+) pages · processed locally$/.exec(message)
  if (fileLimit) return `Bis zu ${fileLimit[1]} MiB pro Datei · ${fileLimit[2]} Seiten · lokal verarbeitet`
  const count = /^(\d+) files were generated and verified\.$/.exec(message)
  if (count) return `${count[1]} Dateien wurden erstellt und geprüft.`
  const mergeCount = /^(\d+) PDFs will be merged top to bottom, producing one document with their combined pages\.$/.exec(message)
  if (mergeCount) return `${mergeCount[1]} PDFs werden von oben nach unten zu einem Dokument mit allen enthaltenen Seiten zusammengefügt.`
  const fileSizeLimit = /^This file exceeds the current limit of (\d+) MiB\.$/.exec(message)
  if (fileSizeLimit) return `Diese Datei überschreitet die aktuelle Grenze von ${fileSizeLimit[1]} MiB.`
  const mergePageLimit = /^The merged result would have (\d+) pages; the current limit is (\d+)\.$/.exec(message)
  if (mergePageLimit) return `Das zusammengefügte Ergebnis hätte ${mergePageLimit[1]} Seiten; die aktuelle Grenze liegt bei ${mergePageLimit[2]}.`
  const documentPageLimit = /^This document has (\d+) pages; the current limit is (\d+)\.$/.exec(message)
  if (documentPageLimit) return `Dieses Dokument hat ${documentPageLimit[1]} Seiten; die aktuelle Grenze liegt bei ${documentPageLimit[2]}.`
  const outputPageCount = /^The generated PDF has (\d+) pages but (\d+) were expected\.$/.exec(message)
  if (outputPageCount) return `Die erzeugte PDF-Datei hat ${outputPageCount[1]} ${outputPageCount[1] === '1' ? 'Seite' : 'Seiten'}; erwartet wurden ${outputPageCount[2]}.`
  const splitCount = /^(\d+) files? from a (\d+)-page document, zipped into one download\.$/.exec(message)
  if (splitCount) return `${splitCount[1]} ${splitCount[1] === '1' ? 'Datei' : 'Dateien'} aus einem Dokument mit ${splitCount[2]} ${splitCount[2] === '1' ? 'Seite' : 'Seiten'}, als ZIP-Datei in einem Download.`
  const splitParts = /^Parts: (\d+(?:–\d+)?(?:, \d+(?:–\d+)?)*)$/.exec(message)
  if (splitParts) return `Teile: ${splitParts[1]}`
  const invalidRange = /^'([\s\S]*)' is not a valid page or range\.$/.exec(message)
  if (invalidRange) return `'${invalidRange[1]}' ist keine gültige Seite oder kein gültiger Seitenbereich.`
  const rangeBounds = /^Range '(\d+(?:\s*-\s*\d+)?)' is not valid for a (\d+)-page document\.$/.exec(message)
  if (rangeBounds) return `Der Bereich '${rangeBounds[1]}' ist für ein Dokument mit ${rangeBounds[2]} ${rangeBounds[2] === '1' ? 'Seite' : 'Seiten'} ungültig.`
  const backwardsRange = /^Range '(\d+\s*-\s*\d+)' runs backwards\.$/.exec(message)
  if (backwardsRange) return `Der Bereich '${backwardsRange[1]}' verläuft rückwärts.`
  const chunkSize = /^Chunk size (\d+) is larger than the (\d+)-page document\.$/.exec(message)
  if (chunkSize) return `Die Anzahl von ${chunkSize[1]} Seiten pro Datei ist größer als das Dokument mit ${chunkSize[2]} ${chunkSize[2] === '1' ? 'Seite' : 'Seiten'}.`
  const splitLimit = /^This split would create (\d+) files; the current limit is (\d+)\.$/.exec(message)
  if (splitLimit) return `Diese Teilung würde ${splitLimit[1]} Dateien erzeugen; die aktuelle Grenze liegt bei ${splitLimit[2]}.`
  const zipLimit = /^The result would contain (\d+) files; the current limit is (\d+)\.$/.exec(message)
  if (zipLimit) return `Das Ergebnis würde ${zipLimit[1]} Dateien enthalten; die aktuelle Grenze liegt bei ${zipLimit[2]}.`
  const splitProgress = /^verifying part (\d+) of (\d+)…$/.exec(message)
  if (splitProgress) return `Teil ${splitProgress[1]} von ${splitProgress[2]} wird geprüft …`
  const invalidPage = /^Page (\d+) is not valid for a (\d+)-page document\.$/.exec(message)
  if (invalidPage) return `Seite ${invalidPage[1]} ist für ein Dokument mit ${invalidPage[2]} ${invalidPage[2] === '1' ? 'Seite' : 'Seiten'} ungültig.`
  return dictionaries.de?.(message) ?? message
}

export function useLocale() {
  const locale = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot)
  return { locale, setLocale, t: (message: string) => translate(message, locale) }
}

export function hasTranslation(message: string) { return dictionaries.de?.(message) !== undefined }
