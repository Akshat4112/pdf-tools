export function verifyLocaleIndexing(dist: string, options?: {
  englishUrls?: readonly string[]
  localizedPaths?: Readonly<Record<string, readonly string[]>>
}): { pageCount: number; germanPageCount: number; errors: string[] }
