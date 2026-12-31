/** Synthetic research-only OCR region review. No UI, worker, network, or PDF writing. */
import { createHash } from 'node:crypto'
import { buildOcrTextExport } from './ocr-text-export.mjs'

const MAX_PAGES = 2, MAX_PIXELS = 1_250_000, MAX_WORDS = 4096, MAX_REGIONS = 32, MAX_WORD = 128
const HEX = /^[0-9a-f]{64}$/
const digest = value => createHash('sha256').update(JSON.stringify(value)).digest('hex')
const validId = value => typeof value === 'string' && HEX.test(value)
function exactKeys(object, keys) {
  return object && typeof object === 'object' && !Array.isArray(object) &&
    Object.keys(object).length === keys.length && keys.every(k => Object.hasOwn(object,k))
}
function token(value) {
  if (typeof value !== 'string' || !value || value.length > MAX_WORD ||
      /[\s\p{Cc}\p{Cf}\p{Cs}]/u.test(value) || value !== value.normalize('NFC')) {
    throw new RangeError('Review accepts a single nonempty NFC token; no whitespace, control characters, insertion or deletion')
  }
  return value
}
function checkedBox(box, width, height) {
  if (!exactKeys(box,['x0','y0','x1','y1'])) throw new RangeError('Expected exact raster box coordinates')
  const { x0,y0,x1,y1 } = box
  if (![x0,y0,x1,y1].every(Number.isFinite) || x0 < 0 || y0 < 0 || x1 <= x0 ||
      y1 <= y0 || x1 > width || y1 > height) throw new RangeError('Box is outside the OCR raster')
  return {x0,y0,x1,y1}
}
const overlap = (a,b) => a.x0 < b.x1 && a.x1 > b.x0 && a.y0 < b.y1 && a.y1 > b.y0
const contains = (outer,inner) => outer.x0 <= inner.x0 && outer.y0 <= inner.y0 &&
  outer.x1 >= inner.x1 && outer.y1 >= inner.y1
const score = value => typeof value === 'number' && Number.isFinite(value) && value >= 0 && value <= 100 ? value : null

/** OCR words have explicit order (line order and then word order) and original raster boxes.
 *  Token text is NFC and exactly one word; invalid input is refused. No text is recognized here.
 */
export function freezeProofreadingPlan({ sourceSha256, ocrRunSha256, pages, regions }) {
  if (!validId(sourceSha256) || !validId(ocrRunSha256)) throw new RangeError('Exact source and OCR-run digests required')
  if (!Array.isArray(pages) || !pages.length || pages.length > MAX_PAGES) throw new RangeError('Select one or two OCR pages')
  if (!Array.isArray(regions) || !regions.length || regions.length > MAX_REGIONS) throw new RangeError('Select one to 32 review regions')
  const seen = new Set()
  const normalized = pages.map(raw => {
    const {page,width,height,lines} = raw ?? {}
    if (!Number.isSafeInteger(page) || page < 1 || seen.has(page)) throw new RangeError('Distinct positive OCR page numbers required')
    seen.add(page)
    if (![width,height].every(x => Number.isSafeInteger(x) && x > 0) || width > Math.floor(MAX_PIXELS / height)) {
      throw new RangeError('Raster exceeds scoped review budget')
    }
    if (!Array.isArray(lines) || lines.length > MAX_WORDS) throw new RangeError('Invalid OCR lines')
    let count = 0
    const reviewedLines = lines.map((line,li) => {
      if (!Array.isArray(line) || !line.length || count + line.length > MAX_WORDS) throw new RangeError('Invalid OCR word count')
      count += line.length
      return line.map((rawWord,wi) => ({
        id: `p${page}-l${li+1}-w${wi+1}`,
        text: token(rawWord?.text),
        box: checkedBox(rawWord?.box,width,height),
        confidence: score(rawWord?.confidence),
      }))
    })
    return {page,width,height,lines:reviewedLines}
  })
  const review = [], selectedIds = new Set()
  for (const raw of regions) {
    if (!exactKeys(raw,['page','box'])) throw new RangeError('Expected explicit page/region')
    const page = normalized.find(p => p.page === raw.page)
    if (!page) throw new RangeError('Region does not belong to selected OCR pages')
    const box = checkedBox(raw.box,page.width,page.height)
    if (review.some(r => r.page === page.page && overlap(r.box,box))) throw new RangeError('Review regions must not overlap')
    const ids = []
    for (const word of page.lines.flat()) {
      if (!overlap(box,word.box)) continue
      if (!contains(box,word.box)) throw new RangeError('Region cuts a word; select complete word boxes')
      if (selectedIds.has(word.id)) throw new RangeError('Word selected more than once')
      selectedIds.add(word.id); ids.push(word.id)
    }
    if (!ids.length) throw new RangeError('Region contains no complete word')
    review.push({page:page.page,box,ids})
  }
  const plan = {schema:'ocr-proofread-v1',sourceSha256,ocrRunSha256,pages:normalized,regions:review,
    selectedIds:[...selectedIds]}
  return {...plan,planSha256:digest(plan)}
}

function verifyPlan(plan) {
  const clean = freezeProofreadingPlan({sourceSha256:plan?.sourceSha256,ocrRunSha256:plan?.ocrRunSha256,
    pages:plan?.pages,regions:plan?.regions?.map(({page,box}) => ({page,box}))})
  if (JSON.stringify(clean) !== JSON.stringify(plan)) throw new RangeError('Frozen proofreading plan changed')
  return clean
}

/** Explicit correction receipt. Regions are review scope, not crop/redaction regions.
 *  Unselected metadata remains exactly unchanged; output does not certify OCR correctness.
 *  TXT is normalized token reconstruction (single spaces, original line/page order),
 *  not verbatim raw OCR. Corrected boxes are for a future independently verified writer.
 */
export function prepareReviewedExport(plan, decisions, { confirmed = false, sourceSha256, ocrRunSha256, planSha256 } = {}) {
  const checked = verifyPlan(plan)
  if (confirmed !== true || sourceSha256 !== checked.sourceSha256 || ocrRunSha256 !== checked.ocrRunSha256 ||
      planSha256 !== checked.planSha256) throw new RangeError('Explicit review confirmation and matching source/run/plan required')
  if (!Array.isArray(decisions) || decisions.length !== checked.selectedIds.length) throw new RangeError('Every selected token needs one decision')
  const selected = new Set(checked.selectedIds), words = new Map(checked.pages.flatMap(p => p.lines.flat()).map(w => [w.id,w]))
  const changes = new Map()
  for (const row of decisions) {
    if (!row || !selected.has(row.id) || changes.has(row.id)) throw new RangeError('Unknown, unselected or duplicate token decision')
    const original = words.get(row.id).text
    if (row.original !== original) throw new RangeError('Stale token text')
    if (row.decision === 'keep' && exactKeys(row,['id','original','decision'])) changes.set(row.id,original)
    else if (row.decision === 'replace' && exactKeys(row,['id','original','decision','replacement'])) {
      const replacement = token(row.replacement)
      if (replacement === original) throw new RangeError('Use keep for unchanged text')
      changes.set(row.id,replacement)
    } else throw new RangeError('Only explicit keep or single-token replacement supported')
  }
  const correctedPages = checked.pages.map(page => ({
    ...page,
    lines: page.lines.map(line => line.map(word => {
      if (!selected.has(word.id)) return word
      const text = changes.get(word.id)
      return {...word,text,confidence:text === word.text ? word.confidence : null,
        reviewDecision:text === word.text ? 'keep' : 'replace'}
    }))
  }))
  const textPages = correctedPages.map(page => ({page:page.page,text:page.lines.map(line=>line.map(w=>w.text).join(' ')).join('\n')}))
  const {blob} = buildOcrTextExport(textPages.map(p=>p.page),textPages)
  const receipt = {schema:'ocr-reviewed-text-v1',sourceSha256,ocrRunSha256,planSha256,
    selectedTokens:selected.size,changedTokens:[...changes].filter(([id,text])=>words.get(id).text!==text).length,
    unreviewedTokens:words.size-selected.size,correctedPagesSha256:digest(correctedPages),
    evidence:'explicit token review; no OCR accuracy, PDF writing, or visual verification'}
  return {correctedPages,blob,receipt:{...receipt,receiptSha256:digest(receipt)}}
}
