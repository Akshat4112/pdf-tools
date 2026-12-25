import {CancelledError} from '../../src/jobs/orchestrator'
import {LIMITS,ReadingLimit,queryText,readReflowPage,searchSelectedFiles} from './readingProbe'
import {FIXTURES,admitSelectedFixtures,fixtureId,makeFixture} from './syntheticSources'
const el=<T extends HTMLElement>(id:string)=>document.getElementById(id) as T
const readMode=el<HTMLButtonElement>('mode-read'),searchMode=el<HTMLButtonElement>('mode-search'),readPanel=el<HTMLElement>('read-panel'),searchPanel=el<HTMLElement>('search-panel')
const readSource=el<HTMLSelectElement>('read-source'),pageInput=el<HTMLInputElement>('page'),size=el<HTMLSelectElement>('size'),readButton=el<HTMLButtonElement>('read'),searchButton=el<HTMLButtonElement>('search'),samples=el<HTMLFieldSetElement>('samples'),picked=el<HTMLInputElement>('picked-files'),query=el<HTMLInputElement>('query')
const cancel=el<HTMLButtonElement>('cancel'),reset=el<HTMLButtonElement>('reset'),status=el<HTMLParagraphElement>('status')
const readResult=el<HTMLElement>('read-result'),readHeading=el<HTMLHeadingElement>('read-result-heading'),readInfo=el<HTMLParagraphElement>('read-info'),text=el<HTMLElement>('reflow-text')
const searchResult=el<HTMLElement>('search-result'),searchHeading=el<HTMLHeadingElement>('search-result-heading'),searchInfo=el<HTMLParagraphElement>('search-info'),hits=el<HTMLOListElement>('hits'),unknown=el<HTMLUListElement>('unknown')
let mode:'read'|'search'='read',revision=0,active:AbortController|undefined
for(const [id,label] of Object.entries(FIXTURES)){
 const o=document.createElement('option');o.value=id;o.textContent=label;readSource.append(o)
 const wrapper=document.createElement('label'),check=document.createElement('input');check.type='checkbox';check.value=id;wrapper.append(check,document.createTextNode(' '+label));samples.append(wrapper)
}
const selected=()=>Array.from(samples.querySelectorAll<HTMLInputElement>('input:checked')).map(c=>c.value).filter(fixtureId)
const selectedFiles=()=>Array.from(picked.files??[])
const selectionCount=()=>picked.files?.length||selected().length
function update(){readButton.disabled=!!active||!fixtureId(readSource.value)||!Number.isInteger(pageInput.valueAsNumber)||pageInput.valueAsNumber<1||pageInput.valueAsNumber>LIMITS.pagesPerFile;let valid=false;try{queryText(query.value);valid=true}catch{/* invalid query */}searchButton.disabled=!!active||!valid||selectionCount()<2||selectionCount()>LIMITS.files;cancel.hidden=!active}
function clearResults(){revision++;const owner=active;active=undefined;owner?.abort();readResult.hidden=true;readInfo.textContent='';text.textContent='';searchResult.hidden=true;searchInfo.textContent='';hits.replaceChildren();unknown.replaceChildren();update()}
function clearAll(){clearResults();readSource.value='';pageInput.value='1';size.value='100';text.style.fontSize='100%';query.value='';picked.value='';for(const c of samples.querySelectorAll<HTMLInputElement>('input'))c.checked=false;update()}
function switchMode(next:'read'|'search'){if(mode===next)return;clearAll();mode=next;readMode.setAttribute('aria-pressed',String(next==='read'));searchMode.setAttribute('aria-pressed',String(next==='search'));readPanel.hidden=next!=='read';searchPanel.hidden=next!=='search';status.textContent='Mode changed; sources and extracted results cleared.';if(next==='read')readSource.focus();else samples.querySelector<HTMLInputElement>('input')?.focus()}
readMode.onclick=()=>switchMode('read');searchMode.onclick=()=>switchMode('search')
for(const target of [readSource,pageInput,query,samples,picked])target.addEventListener(target===pageInput||target===query?'input':'change',()=>{if(target===samples)picked.value='';if(target===picked)for(const c of samples.querySelectorAll<HTMLInputElement>('input'))c.checked=false;clearResults();status.textContent='Selection or query changed; prior result discarded.'})
size.onchange=()=>{text.style.fontSize=`${Number(size.value)}%`}
reset.onclick=()=>{clearAll();status.textContent='Workspace cleared.';if(mode==='read')readSource.focus();else samples.querySelector<HTMLInputElement>('input')?.focus()}
cancel.onclick=()=>{clearResults();status.textContent='Cancelled. No extracted result retained.';(mode==='read'?readButton:searchButton).focus()}
const descriptions={'no-selectable-text':'No selectable text (may be blank, scan or image-only)','unsupported-extraction':'Unsupported or unavailable extraction','unreadable-file':'Unreadable synthetic file'} as const
function fail(error:unknown){status.textContent=error instanceof ReadingLimit?'Inspection stopped at the local research limit; no partial output retained.':error instanceof CancelledError?'Cancelled. No extracted result retained.':'Operation unavailable; choose supported synthetic fixtures.'}
readButton.onclick=async()=>{
 const id=readSource.value,p=pageInput.valueAsNumber;if(active||!fixtureId(id))return;clearResults();const epoch=revision,owner=active=new AbortController();update();status.textContent='Extracting selected source page…';cancel.focus()
 try{const source=await makeFixture(id);if(epoch!==revision||owner.signal.aborted)return;const next=await readReflowPage(source,p,owner.signal);if(epoch!==revision||owner.signal.aborted)return;readInfo.textContent=`${FIXTURES[id]} · page ${next.page} of ${next.pages}. `+('text' in next?'Exact extracted sequence in parser-provided order, displayed with responsive wrapping.':descriptions[next.status]+'.');text.textContent='text' in next?next.text:'';readResult.hidden=false;status.textContent='Local page inspection complete.';readHeading.focus()}
 catch(error){if(epoch===revision)fail(error)}finally{if(epoch===revision){active=undefined;update();if(readResult.hidden)readButton.focus()}}
}
searchButton.onclick=async()=>{
 let ids=selected();const pickedFiles=selectedFiles(),literal=query.value;if(active||selectionCount()<2||selectionCount()>LIMITS.files)return;clearResults();const epoch=revision,owner=active=new AbortController();update();status.textContent='Inspecting selected synthetic PDFs…';cancel.focus()
 try{const files:File[]=pickedFiles;if(files.length){ids=await admitSelectedFixtures(files,owner.signal);if(epoch!==revision||owner.signal.aborted)return}else for(const id of ids){files.push(await makeFixture(id));if(epoch!==revision||owner.signal.aborted)return}const r=await searchSelectedFiles(files,literal,owner.signal,(file,page,pages)=>{if(epoch===revision)status.textContent=`Inspecting file ${file}, source page ${page} of ${pages}.`});if(epoch!==revision||owner.signal.aborted)return
  searchInfo.textContent=`${r.hits.length} bounded literal matches shown · ${r.inspectedPages} page positions inspected. `+(r.truncated?'Result limit reached; additional matches are not listed. ':'')+(r.unavailable.length?'Partial: unavailable files/pages may contain matching content. ':'')+(!r.hits.length?'No matches in inspected available extracted text. ':'')+'Not a complete visual or semantic search.'
  for(const h of r.hits){const entry=document.createElement('li'),heading=document.createElement('strong'),snippet=document.createElement('p'),mark=document.createElement('mark');heading.textContent=`File ${h.file} (${FIXTURES[ids[h.file-1]]}), page ${h.page}`;mark.textContent=h.match;snippet.dir='auto';snippet.append(document.createTextNode((h.beforeMore?'…':'')+h.before),mark,document.createTextNode(h.after+(h.afterMore?'…':'')));entry.append(heading,snippet);hits.append(entry)}
  for(const u of r.unavailable){const li=document.createElement('li');li.textContent=`File ${u.file} (${FIXTURES[ids[u.file-1]]})${u.page?', page '+u.page:''}: ${descriptions[u.status]}`;unknown.append(li)}if(!r.unavailable.length){const li=document.createElement('li');li.textContent='None detected in this bounded inspection.';unknown.append(li)}
  searchResult.hidden=false;status.textContent='Local search inspection complete.';searchHeading.focus()
 }catch(error){if(epoch===revision){if(pickedFiles.length)picked.value='';fail(error)}}finally{if(epoch===revision){active=undefined;update();if(searchResult.hidden)searchButton.focus()}}
}
window.addEventListener('pagehide',clearAll);update()
