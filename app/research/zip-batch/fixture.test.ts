import { execFileSync } from 'node:child_process'
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { expect,test } from 'vitest'
import { convertFixedZipFixture, inspectFixedZipFixture, makeFixedZipFixture } from './fixture'

test('fixed stored synthetic inventory lists unsupported members, without converting them',async()=>{
  const bytes=makeFixedZipFixture(), report=await inspectFixedZipFixture(bytes)
  expect(report.delivery).toBe('separate-output-only')
  expect(report.members.map(row=>[row.name,row.eligibility])).toEqual([
    ['portrait.png','existing-image-engine'],['notes.txt','not-offered'],
    ['corners.jpg','existing-image-engine'],['landscape.png','existing-image-engine'],['table.csv','not-offered'],
  ])
  expect(report.sourceSha256).toMatch(/^[a-f0-9]{64}$/)
  expect(await inspectFixedZipFixture(makeFixedZipFixture())).toEqual(report)
  expect(Object.isFrozen(report.members)).toBe(true)
})

test('fixed selection refuses stale identity, unselected output types and arbitrary mode',async()=>{
  const bytes=makeFixedZipFixture(), {sourceSha256}=await inspectFixedZipFixture(bytes)
  for(const selected of [[],['notes.txt'],['table.csv'],['portrait.png','portrait.png'],['unknown.png']]) {
    await expect(convertFixedZipFixture(bytes,{sourceSha256,selected,mode:'separate'})).rejects.toThrow()
  }
  await expect(convertFixedZipFixture(bytes,{sourceSha256,selected:['portrait.png'],mode:'merge'})).rejects.toThrow()
  await expect(convertFixedZipFixture(bytes,{sourceSha256:'0'.repeat(64),selected:['portrait.png'],mode:'separate'})).rejects.toThrow('Stale')
  const nonFixture=bytes.slice();nonFixture[0]^=1
  await expect(inspectFixedZipFixture(nonFixture)).rejects.toThrow('authored synthetic')
})

test('reordered selected JPEG+PNG results independently reopen and raster-match source geometry',async()=>{
  const bytes=makeFixedZipFixture(), before=bytes.slice(), {sourceSha256}=await inspectFixedZipFixture(bytes)
  const results=await convertFixedZipFixture(bytes,{sourceSha256,selected:['landscape.png','corners.jpg','portrait.png'],mode:'separate'})
  expect(results.map(r=>r.name)).toEqual(['landscape-images.pdf','corners-images.pdf','portrait-images.pdf'])
  expect(bytes).toEqual(before)
  const dir=mkdtempSync(join(tmpdir(),'fixed-zip-fixture-'))
  try {
    for(let i=0;i<results.length;i++) {
      const file=join(dir,'output-'+i+'.pdf'), prefix=join(dir,'output-'+i)
      writeFileSync(file,results[i].bytes,{flag:'wx'})
      const info=execFileSync('pdfinfo',[file],{encoding:'utf8',timeout:15000})
      expect(info).toMatch(/^Pages:\s+1$/m)
      expect(info).toMatch(/^Encrypted:\s+no$/m)
      execFileSync('pdftoppm',['-r','96','-singlefile',file,prefix],{timeout:15000})
      // Poppler PPM P6 readback; fixed source fixture dimensions/marker colors
      // independently stated, not inferred from writer geometry.
      const content=readFileSync(prefix+'.ppm')
      const header=content.subarray(0,40).toString('ascii').match(/^P6\n(\d+) (\d+)\n255\n/)
      expect(header).not.toBeNull()
      const [width,height]=[Number(header![1]),Number(header![2])]
      const expected=i===2?[40,80]:[80,40]
      expect([width,height]).toEqual(expected)
      const offset=header![0].length
      for(const [x,y,color] of [[.25,.25,[255,0,0]],[.75,.25,[0,255,0]],
        [.25,.75,[0,0,255]],[.75,.75,[255,255,0]]] as const) {
        const pos=offset+3*(Math.floor(y*height)*width+Math.floor(x*width))
        for(let c=0;c<3;c++) expect(Math.abs(content[pos+c]-color[c])).toBeLessThanOrEqual(i===1?15:0)
      }
    }
  } finally { rmSync(dir,{recursive:true,force:true}) }
},30000)

test('retains the exact in-memory source snapshot rather than a mutable later selection',async()=>{
  const bytes=makeFixedZipFixture(), reference=await inspectFixedZipFixture(bytes)
  const pending=inspectFixedZipFixture(bytes)
  bytes.fill(0)
  expect(await pending).toEqual(reference)
})
