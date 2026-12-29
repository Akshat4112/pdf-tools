/** Test-only synthetic fixture scan stack; never accesses navigator/camera. */
import { makeCameraSession } from '../../app/spikes/camera-lifecycle/session.mjs'
import { SCAN_LIMITS, validateRaster, rectifyScan } from './scan-cleanup.mjs'

const copy=frame=>({width:frame.width,height:frame.height,rgba:frame.rgba.slice()})
const wipe=frame=>frame?.rgba.fill(0)
const pixels=frame=>frame.width*frame.height

/** Caller supplies a fake video and permission function. Explicit fixture
 * confirmation stands in for a real UI click; no browser camera is accessed.
 */
export function createFixtureScanSession({fixtureOnly,video,openMock}){
  if(fixtureOnly!==true||typeof openMock!=='function'||!video)throw new TypeError('Synthetic mocked camera only')
  let state='idle',next=1,rows=[]
  const session=makeCameraSession(video,openMock,value=>{state=value})
  async function requestPreview(confirmedFixtureGesture){
    if(confirmedFixtureGesture!==true)throw new Error('Explicit camera preview gesture required')
    await session.start()
  }
  function stopPreview(){session.stop()}
  function find(id){const row=rows.find(p=>p.id===id);if(!row)throw new RangeError('Unknown scan page');return row}
  function stackPixelsWithout(row){return rows.filter(p=>p!==row).reduce((n,p)=>n+pixels(p.original)+(p.reviewed?pixels(p.reviewed):0),0)}
  function verifyBudget(total){if(total>SCAN_LIMITS.stackPixels)throw new RangeError('Synthetic scan stack pixel budget exceeded')}
  function capture(frame){
    if(state!=='preview')throw new Error('A confirmed active preview is required')
    validateRaster(frame)
    if(rows.length>=SCAN_LIMITS.pages)throw new RangeError('Too many fixture scan pages')
    verifyBudget(stackPixelsWithout(undefined)+pixels(frame))
    const id=next++;rows.push({id,original:copy(frame),reviewed:undefined});return id
  }
  function retake(id,frame){
    if(state!=='preview')throw new Error('A confirmed active preview is required')
    const row=find(id);validateRaster(frame)
    verifyBudget(stackPixelsWithout(row)+pixels(frame))
    const replacement=copy(frame)
    wipe(row.original);wipe(row.reviewed);row.original=replacement;row.reviewed=undefined
  }
  function reorder(ids){
    if(!Array.isArray(ids)||ids.length!==rows.length||new Set(ids).size!==rows.length)throw new RangeError('Specify exact page IDs once')
    rows=ids.map(find)
  }
  function remove(id){const row=find(id);wipe(row.original);wipe(row.reviewed);rows=rows.filter(p=>p!==row)}
  function review(id,options,confirmed){
    const row=find(id);wipe(row.reviewed);row.reviewed=undefined
    if(confirmed!==true)throw new Error('Explicit review required')
    // Validate prospective storage before creating output pixels. Rectifier
    // enforces all raster/corner/exposure limits independently.
    if(!Number.isSafeInteger(options?.width)||!Number.isSafeInteger(options?.height))throw new RangeError('Output dimensions required')
    verifyBudget(stackPixelsWithout(row)+pixels(row.original)+options.width*options.height)
    row.reviewed=rectifyScan(row.original,options)
  }
  function prepare(){
    if(!rows.length||rows.some(p=>!p.reviewed))throw new Error('Review every page before PDF preparation')
    // Caller owns these copies and must dispose them on completion. No PDF
    // writer or persistent data sink in this fixture lifecycle helper.
    return rows.map(p=>({id:p.id,...copy(p.reviewed)}))
  }
  function exit(){session.stop();for(const row of rows){wipe(row.original);wipe(row.reviewed)}rows=[]}
  function summary(){return {state,pages:rows.map(p=>({id:p.id,reviewed:!!p.reviewed})),storedPixels:stackPixelsWithout(undefined)}}
  return {requestPreview,stopPreview,capture,retake,reorder,remove,review,prepare,exit,summary}
}
