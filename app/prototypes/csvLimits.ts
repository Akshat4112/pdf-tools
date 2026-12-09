export const CSV_PDF_LIMITS = { bytes: 256 * 1024, chars: 100_000, records: 1000, columns: 12, cellChars: 4000, pages: 120 } as const
export type CsvDelimiter = ',' | ';' | '\t'
