import { useRef, useState } from 'react'
import { parsePageRanges } from '../lib/pageRanges'

export function OrganizeRangeSelection({ pageCount, german, onSelect }: {
  pageCount: number
  german: boolean
  onSelect: (positions: number[]) => void
}) {
  const [range, setRange] = useState('')
  const [invalid, setInvalid] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  return <form className="page-range-field" onSubmit={event => {
    event.preventDefault()
    let positions: number[]
    try { positions = parsePageRanges(range, pageCount).pages }
    catch {
      setInvalid(true)
      inputRef.current?.focus()
      return
    }
    setInvalid(false)
    onSelect(positions)
  }}>
    <label htmlFor="organize-selection-range">{german ? 'Ausgabepositionen auswählen' : 'Select output positions'}</label>
    <input id="organize-selection-range" ref={inputRef} type="text" inputMode="text" value={range}
      placeholder="1-3, 7" aria-invalid={invalid} aria-describedby={invalid ? "organize-selection-help organize-selection-error" : "organize-selection-help"}
      onChange={event => { setRange(event.target.value); setInvalid(false) }} />
    <p id="organize-selection-help" className="panel-hint">{german
      ? 'Beispiel: 1–3 und 7 als „1-3, 7“ eingeben. Die Auswahl ersetzt die bisherige Auswahl und ändert die Seitenreihenfolge nicht.'
      : 'Enter positions such as 1-3, 7. Applying the range replaces your selection without reordering pages.'}</p>
    {invalid ? <p id="organize-selection-error" className="page-selection-status" role="alert">{german
      ? `Gib Positionen und aufsteigende Bereiche zwischen 1 und ${pageCount} ein, durch Kommas getrennt.`
      : `Enter positions and ascending ranges from 1 to ${pageCount}, separated by commas.`}</p> : null}
    <button type="submit" className="btn-ghost">{german ? 'Bereich auswählen' : 'Select range'}</button>
  </form>
}
