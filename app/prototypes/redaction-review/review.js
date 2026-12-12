/** Synthetic-only review. The callback simulates timing/refusal, never handles document bytes. */
export function mountReview(doc, simulate = async () => {}) {
  const get = id => doc.getElementById(id)
  const place = get('place'), layer = get('marks'), list = get('list'), review = get('review')
  const undo = get('undo'), apply = get('apply'), stop = get('stop'), status = get('status')
  const dialog = get('confirm'), ack = get('ack'), back = get('back'), confirm = get('confirm-apply')
  const inputs = ['left', 'top', 'width', 'height'].map(get)
  let marks = [], history = [], nextId = 1, active = null
  const report = message => { status.textContent = message }
  function controls() {
    undo.disabled = !history.length || Boolean(active)
    apply.disabled = !marks.length || Boolean(active)
    stop.hidden = !active
    place.querySelector('fieldset').disabled = Boolean(active)
    for (const button of list.querySelectorAll('button')) button.disabled = Boolean(active)
  }
  function redraw(message) {
    list.replaceChildren(); layer.replaceChildren()
    for (const mark of marks) {
      const row = doc.createElement('li'), remove = doc.createElement('button')
      row.append(`Mark ${mark.id}, pending: left ${mark.x}, top ${mark.y}, width ${mark.w}, height ${mark.h}. `)
      remove.type = 'button'
      remove.textContent = `Remove mark ${mark.id}`
      remove.onclick = () => {
        if (active) return
        change(marks.filter(item => item.id !== mark.id), `Removed mark ${mark.id}. Nothing was redacted.`)
        review.focus()
      }
      row.append(remove); list.append(row)
      const outline = doc.createElementNS('http://www.w3.org/2000/svg', 'rect')
      for (const [label, value] of Object.entries({
        x: mark.x, y: mark.y, width: mark.w, height: mark.h,
        fill: 'none', stroke: '#935100', 'stroke-width': 3, 'stroke-dasharray': '7 4',
      })) outline.setAttribute(label, String(value))
      layer.append(outline)
    }
    const count = marks.length
    report(`${message ? message + ' ' : ''}${count} pending mark${count === 1 ? '' : 's'}.`)
    controls()
  }
  function change(after, message) {
    history = [...history.slice(-39), marks]
    marks = after
    redraw(message)
  }
  place.addEventListener('submit', event => {
    event.preventDefault()
    if (active) return
    const [x, y, w, h] = inputs.map(el => el.valueAsNumber)
    if (![x, y, w, h].every(Number.isSafeInteger) || x < 0 || y < 0 || w < 1 || h < 1 || x + w > 400 || y + h > 300) {
      report('That rectangle is outside the sample page. No mark was added.')
      return
    }
    if (marks.length >= 24) { report('This demo allows up to 24 marks.'); return }
    change([...marks, { id: nextId++, x, y, w, h }], 'Added a pending mark. Nothing was redacted.')
    review.focus()
  })
  undo.onclick = () => {
    if (active || !history.length) return
    marks = history.pop()
    redraw('Undid the last change. Nothing was redacted.')
    if (undo.disabled) review.focus()
  }
  apply.onclick = () => {
    if (active || !marks.length) return
    ack.checked = false; confirm.disabled = true
    dialog.showModal(); back.focus()
  }
  const goBack = () => { dialog.close(); apply.focus() }
  back.onclick = goBack
  dialog.addEventListener('cancel', event => { event.preventDefault(); goBack() })
  ack.onchange = () => { confirm.disabled = !ack.checked }
  confirm.onclick = async () => {
    if (active || !dialog.open || !ack.checked || !marks.length) return
    dialog.close()
    const request = new AbortController()
    active = request
    controls()
    stop.focus()
    report('Checking the synthetic request. Nothing was redacted.')
    try { await simulate(request.signal) }
    catch { /* No external error details or artifacts are offered by the demo. */ }
    if (active !== request || request.signal.aborted) return
    active = null
    controls()
    report('Request refused: no approved removal engine is connected. Nothing was redacted and no copy was created.')
    apply.focus()
  }
  stop.onclick = () => {
    if (!active) return
    const request = active
    active = null
    request.abort()
    controls()
    report('Request cancelled. Pending marks remain. Nothing was redacted and no copy was created.')
    apply.focus()
  }
  controls()
}
