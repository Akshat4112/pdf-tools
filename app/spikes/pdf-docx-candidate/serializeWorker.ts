import { buildDocx } from '../../prototypes/pdf-docx/package'

type Host = { onmessage: ((event: MessageEvent<string[][]>)=>void)|null; postMessage:(value:{ok:true;bytes:Uint8Array}|{ok:false},transfer?:Transferable[])=>void }
const host=self as unknown as Host
host.onmessage=({data})=>{
  try {
    const bytes=buildDocx(data)
    host.postMessage({ok:true,bytes},[bytes.buffer as ArrayBuffer])
  } catch { host.postMessage({ok:false}) }
}
