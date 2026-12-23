import { describe, expect, it } from 'vitest'
import type { AcroFormField } from '../engines/acroform'
import { exportEntries, serializeXfdf } from '../engines/xfdf'

const fields: AcroFormField[] = [
  { name:'person.name', kind:'text', maxLength:100, value:'Mara Weiß & Sohn <AG>', readOnly:false },
  { name:'person.consent', kind:'checkbox', value:true, exportValue:'OnAccepted', readOnly:false },
  { name:'person.city', kind:'dropdown', value:'mu', options:[{value:'mu',label:'München'}], readOnly:false },
  { name:'person.readonly',kind:'text',value:'Do not export',maxLength:100,readOnly:true },
  { name:'person.unsupported',kind:'unsupported',readOnly:true },
  { name:'person.delivery',kind:'radio',value:null,options:[{value:'paper',label:'paper'}],readOnly:false },
]
describe('bounded form data serialization', () => {
  it('exports selected editable values only, preserving qualified names, Unicode, XML escapes and checkbox export tokens', () => {
    const entries = exportEntries(fields, field => field.value)
    expect(entries).toEqual([
      {name:'person.name',value:'Mara Weiß & Sohn <AG>'},
      {name:'person.consent',value:'OnAccepted'},
      {name:'person.city',value:'mu'},
    ])
    const xml = new TextDecoder().decode(serializeXfdf(entries))
    expect(xml).toBe('<?xml version="1.0" encoding="UTF-8"?>\n<xfdf xmlns="http://ns.adobe.com/xfdf/" xml:space="preserve"><fields><field name="person"><field name="name"><value>Mara Weiß &amp; Sohn &lt;AG&gt;</value></field><field name="consent"><value>OnAccepted</value></field><field name="city"><value>mu</value></field></field></fields></xfdf>')
  })
  it('rejects duplicate and conflicting qualified names, empty names, control characters, depth and input bounds', () => {
    for (const invalid of [
      [], [{name:'a',value:'1'},{name:'a',value:'2'}],
      [{name:'a',value:'1'},{name:'a.b',value:'2'}],
      [{name:'a..b',value:'1'}], [{name:'a',value:'x\n'}],
      [{name:Array(13).fill('a').join('.'),value:'x'}],
      Array.from({length:301}, (_,i)=>({name:String(i),value:'x'})),
      Array.from({length:299}, (_,i)=>({name:String(i),value:'é'.repeat(1000)})),
    ]) expect(() => serializeXfdf(invalid)).toThrow()
  })
  it('refuses exporting invalid edited text or an unlisted choice', () => {
    expect(() => exportEntries(fields, field => field.kind === 'text' ? 'x'.repeat(101) : field.value)).toThrow()
    expect(() => exportEntries(fields, field => field.kind === 'dropdown' ? 'München' : field.value)).toThrow()
  })
})
