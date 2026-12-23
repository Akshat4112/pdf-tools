/** Only trusted, self-hosted faces of the same small OFL Latin repertoire. */
export type EditorFontFace = 'regular' | 'bold'
export const EDITOR_FONT_FACES: ReadonlyArray<{ id: EditorFontFace; label: string }> = [
  { id: 'regular', label: 'PDF Tools Sans Regular' },
  { id: 'bold', label: 'PDF Tools Sans Bold' },
]
export function isEditorFontFace(value: unknown): value is EditorFontFace {
  return value === 'regular' || value === 'bold'
}
