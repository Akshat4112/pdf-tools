/** Synthetic-only typed integration contract; not a UI or document processor.
 * It carries adapter metadata, not trusted signatures or actual output bytes.
 * No production route or artifact download can be authorized by this module.
 */
type Digest = string
export type FixturePage = Readonly<{ page: number; width: number; height: number }>
export type FixturePlan = Readonly<{
  fixtureOnly: true
  kind: 'pdf' | 'image'
  sourceSha256: Digest
  sourcePageCount: number
  pages: readonly FixturePage[]
  language: 'eng' | 'deu'
  preprocessing: 'none' | 'grayscale' | 'rotate-90' | 'rotate-180' | 'rotate-270'
}>
type Phase = 'unselected' | 'ready' | 'running' | 'review' | 'empty' | 'cancelled' | 'error'
export type PageOutcome = Readonly<{
  page: number
  state: 'recognized' | 'low-confidence' | 'unscored' | 'empty'
  confidence: number | null
  tokens: number
}>
export type OcrResultReceipt = Readonly<{
  sourceSha256: Digest
  ocrRunSha256: Digest
  pages: readonly PageOutcome[]
}>
/** Shape coordinated with #408's prepareReviewedExport receipt. */
export type TokenReviewReceipt = Readonly<{
  schema: 'ocr-reviewed-text-v1'
  sourceSha256: Digest
  ocrRunSha256: Digest
  planSha256: Digest
  selectedTokens: number
  changedTokens: number
  unreviewedTokens: number
  correctedPagesSha256: Digest
  evidence: 'explicit token review; no OCR accuracy, PDF writing, or visual verification'
  receiptSha256: Digest
}>
type ArtifactBinding = Readonly<{
  sourceSha256: Digest
  ocrRunSha256: Digest
  correctedPagesSha256: Digest
  reviewReceiptSha256: Digest
  outputSha256: Digest
  pages: readonly number[]
  confirmedFixtureOnly: true
}>
export type FixtureArtifactEvidence = ArtifactBinding & (
  | Readonly<{ kind: 'text'; independentlyReopenedUtf8: true }>
  | Readonly<{ kind: 'searchable-pdf'; exactReaderPixels: true; geometryUnchanged: true; maxAlignmentDeltaPt: number
      coveredPages: readonly number[]; skippedExistingText: readonly number[]; blankPages: readonly number[] }>
)
export const FIXTURE_WORKSPACE_LIMITS = Object.freeze({ sourcePages: 8, selectedPages: 2, side: 1600, pixels: 1_250_000, tokens: 4096 })
const validDigest = (n: unknown): n is Digest => typeof n === 'string' && /^[a-f0-9]{64}$/.test(n)
const whole = (n: unknown, min: number, max: number): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= min && n <= max
const assert = (valid: unknown) => { if (!valid) throw new RangeError('Outside synthetic OCR workspace scope') }
const samePages = (actual: readonly number[], expected: readonly number[]) =>
  Array.isArray(actual) && actual.length === expected.length && actual.every((page, i) => page === expected[i])

function validatePlan(input: FixturePlan): FixturePlan {
  assert(input?.fixtureOnly === true && validDigest(input.sourceSha256))
  assert((input.kind === 'pdf' || input.kind === 'image') && whole(input.sourcePageCount,1,FIXTURE_WORKSPACE_LIMITS.sourcePages))
  assert(input.kind !== 'image' || input.sourcePageCount === 1)
  assert(input.language === 'eng' || input.language === 'deu')
  assert(['none','grayscale','rotate-90','rotate-180','rotate-270'].includes(input.preprocessing))
  assert(Array.isArray(input.pages) && input.pages.length >= 1 && input.pages.length <= FIXTURE_WORKSPACE_LIMITS.selectedPages)
  let pixels=0
  const seen=new Set<number>()
  const pages=input.pages.map(p=>{
    assert(whole(p.page,1,input.sourcePageCount) && !seen.has(p.page))
    assert(whole(p.width,1,FIXTURE_WORKSPACE_LIMITS.side) && whole(p.height,1,FIXTURE_WORKSPACE_LIMITS.side))
    pixels+=p.width*p.height;assert(pixels<=FIXTURE_WORKSPACE_LIMITS.pixels)
    seen.add(p.page);return Object.freeze({page:p.page,width:p.width,height:p.height})
  })
  return Object.freeze({...input,pages:Object.freeze(pages)})
}
function validatePageOutcome(row: PageOutcome) {
  assert(['recognized','low-confidence','unscored','empty'].includes(row.state))
  assert(whole(row.tokens,0,FIXTURE_WORKSPACE_LIMITS.tokens))
  if (row.state === 'empty') assert(row.tokens===0 && row.confidence===null)
  else {
    assert(row.tokens>0)
    if (row.state==='unscored') assert(row.confidence===null)
    else assert(typeof row.confidence==='number' && Number.isFinite(row.confidence) && row.confidence>=0 && row.confidence<=100)
  }
}
function copyResult(receipt: OcrResultReceipt): OcrResultReceipt {
  return Object.freeze({...receipt,pages:Object.freeze(receipt.pages.map(row=>Object.freeze({...row})))})
}
function partitionGroups(groups: readonly (readonly number[])[], expected: readonly number[]) {
  const values=groups.flat()
  return values.length===expected.length && new Set(values).size===values.length && expected.every(p=>values.includes(p))
}

/** A local fixture adapter can model UI lifecycle safely without mounting a UI.
 * IDs only prevent stale results inside this instance. Real adapters must
 * compute/check the supplied digests and independently verify actual bytes.
 */
export function createWorkspaceReadiness() {
  let phase: Phase='unselected', plan: FixturePlan|undefined, token=0, completed=0
  let result: OcrResultReceipt|undefined, review: TokenReviewReceipt|undefined, reviewPlanSha256: Digest|undefined
  let textCandidate: Digest|undefined, searchable: { outputSha256:Digest; covered:number; skipped:number; blank:number }|undefined
  const invalidateEvidence=()=>{review=undefined;textCandidate=undefined;searchable=undefined}
  const clearJob=()=>{token++;completed=0;result=undefined;reviewPlanSha256=undefined;invalidateEvidence()}
  const selection=()=>plan?.pages.map(p=>p.page)??[]
  const totalTokens=()=>result?.pages.reduce((n,p)=>n+p.tokens,0)??0
  const current=(jobId:number)=>jobId===token
  function configure(input: FixturePlan) {
    clearJob();plan=undefined;phase='unselected'
    try{plan=validatePlan(input);phase='ready'}
    catch(error){phase='error';throw error}
  }
  function start() {
    assert(plan && phase!=='running')
    clearJob();phase='running'
    return token
  }
  function cancel() {
    clearJob();phase=plan?'cancelled':'unselected'
  }
  function reset() {clearJob();plan=undefined;phase='unselected'}
  function recordProgress(jobId:number, count:number) {
    if(!current(jobId)||phase!=='running')return false
    assert(whole(count,completed,selection().length));completed=count;return true
  }
  function fail(jobId:number) {
    if(!current(jobId)||phase!=='running')return false
    clearJob();phase='error';return true
  }
  function finish(jobId:number, receipt:OcrResultReceipt) {
    if(!current(jobId)||phase!=='running')return false
    assert(plan && receipt.sourceSha256===plan.sourceSha256 && validDigest(receipt.ocrRunSha256))
    assert(completed===selection().length && Array.isArray(receipt.pages) && samePages(receipt.pages.map(p=>p.page),selection()))
    receipt.pages.forEach(validatePageOutcome)
    assert(receipt.pages.reduce((n,p)=>n+p.tokens,0)<=FIXTURE_WORKSPACE_LIMITS.tokens)
    result=copyResult(receipt);phase=totalTokens()===0?'empty':'review';return true
  }
  /** Bind the exact plan returned by the dedicated #408 freeze adapter. */
  function beginReview(jobId:number, binding:{sourceSha256:Digest;ocrRunSha256:Digest;planSha256:Digest}) {
    if(!current(jobId)||phase!=='review')return false
    invalidateEvidence();reviewPlanSha256=undefined
    assert(result && binding.sourceSha256===result.sourceSha256 &&
      binding.ocrRunSha256===result.ocrRunSha256 && validDigest(binding.planSha256))
    reviewPlanSha256=binding.planSha256
    return true
  }
  function recordReview(jobId:number, receipt:TokenReviewReceipt) {
    if(!current(jobId)||phase!=='review')return false
    // A changed review always invalidates earlier artifact evidence.
    invalidateEvidence()
    assert(result && receipt.schema==='ocr-reviewed-text-v1' && receipt.sourceSha256===result.sourceSha256 &&
      receipt.ocrRunSha256===result.ocrRunSha256 && reviewPlanSha256===receipt.planSha256 && validDigest(receipt.planSha256) &&
      validDigest(receipt.correctedPagesSha256) && validDigest(receipt.receiptSha256))
    assert(receipt.evidence==='explicit token review; no OCR accuracy, PDF writing, or visual verification')
    assert(whole(receipt.selectedTokens,1,totalTokens()) && whole(receipt.changedTokens,0,receipt.selectedTokens) &&
      whole(receipt.unreviewedTokens,0,totalTokens()) && receipt.selectedTokens+receipt.unreviewedTokens===totalTokens())
    review=Object.freeze({...receipt});return true
  }
  function recordArtifact(jobId:number, evidence:FixtureArtifactEvidence) {
    if(!current(jobId)||phase!=='review')return false
    // Never hold stale candidate metadata after a replacement is attempted.
    if(evidence.kind==='text')textCandidate=undefined
    else searchable=undefined
    assert(result && review && review.unreviewedTokens===0 && evidence.confirmedFixtureOnly===true)
    assert(evidence.sourceSha256===result!.sourceSha256 && evidence.ocrRunSha256===result!.ocrRunSha256 &&
      evidence.correctedPagesSha256===review!.correctedPagesSha256 && evidence.reviewReceiptSha256===review!.receiptSha256 &&
      validDigest(evidence.outputSha256) && samePages(evidence.pages,selection()))
    if(evidence.kind==='text'){
      assert(evidence.independentlyReopenedUtf8===true);textCandidate=evidence.outputSha256
    }else{
      assert(evidence.kind==='searchable-pdf' && plan?.kind==='pdf' && evidence.exactReaderPixels===true && evidence.geometryUnchanged===true &&
        Number.isFinite(evidence.maxAlignmentDeltaPt) && evidence.maxAlignmentDeltaPt>=0 && evidence.maxAlignmentDeltaPt<=3)
      assert([evidence.coveredPages,evidence.skippedExistingText,evidence.blankPages].every(Array.isArray) &&
        partitionGroups([evidence.coveredPages,evidence.skippedExistingText,evidence.blankPages],selection()) && evidence.coveredPages.length>0)
      const byPage=new Map(result!.pages.map(p=>[p.page,p]))
      assert(evidence.coveredPages.every(p=>byPage.get(p)?.tokens) && evidence.blankPages.every(p=>byPage.get(p)?.state==='empty'))
      searchable={outputSha256:evidence.outputSha256,covered:evidence.coveredPages.length,skipped:evidence.skippedExistingText.length,blank:evidence.blankPages.length}
    }
    return true
  }
  /** Counts/disclosures only; no raw text, bytes, digest, document paths, URLs,
   * user-facing feature authorization or claim of accessibility conformance.
   */
  function snapshot() {
    return {
      phase, selected:selection().length, completed, token,
      recognized:result?.pages.filter(p=>p.state==='recognized').length??0,
      lowConfidence:result?.pages.filter(p=>p.state==='low-confidence').length??0,
      unscored:result?.pages.filter(p=>p.state==='unscored').length??0,
      empty:result?.pages.filter(p=>p.state==='empty').length??0,
      reviewedTokens:review?.selectedTokens??0, unreviewedTokens:review?.unreviewedTokens??totalTokens(),
      textCandidateMetadataReady:!!textCandidate,
      searchableCandidateMetadataReady:!!searchable,
      searchableCoverage:searchable?{covered:searchable.covered,skippedExistingText:searchable.skipped,blank:searchable.blank}:null,
      publicRouteEnabled:false, releaseReady:false, downloadsEnabled:false,
      disclosures:[
        'Synthetic fixture only; not a released OCR tool.',
        'OCR can be wrong even at a high score; scores are not probabilities.',
        'Skipped existing-text regions may contain unsearchable raster content.',
        'Searchable text is not an accessibility-conformance claim.',
      ],
    }
  }
  return {configure,start,cancel,reset,recordProgress,finish,fail,beginReview,recordReview,recordArtifact,snapshot}
}
