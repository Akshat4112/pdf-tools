import {test,expect} from '@playwright/test'
import {readFile,mkdtemp,rm,writeFile} from 'node:fs/promises'
import {execFileSync} from 'node:child_process'
import {join} from 'node:path'
import {tmpdir} from 'node:os'
import {createHash} from 'node:crypto'
import {makeNestedAttachmentFixture,nestedText} from '../src/__tests__/attachment393NestedFixtures'
import {installPrivacyAudit} from './helpers/privacyAudit'

test('Document Info prepares only selected nested uncompressed text, independently reads bytes and preserves source',async({page,context})=>{
 test.setTimeout(60_000)
 const audit=await installPrivacyAudit(page,context,'doc-info')
 await page.goto('doc-info/')
 const baseline=await audit.snapshot(),source=Buffer.from(await makeNestedAttachmentFixture())
 const digest=createHash('sha256').update(source).digest('hex')
 await page.locator('input[type=file]').setInputFiles({name:'nested-synthetic.pdf',mimeType:'application/pdf',buffer:source})
 await page.getByRole('button',{name:'Inspect PDF',exact:true}).click()
 await expect(page.getByRole('region',{name:'Document summary'})).toBeVisible()
 await page.getByRole('button',{name:'Inspect embedded attachments',exact:true}).click()
 const panel=page.getByRole('region',{name:'Embedded PDF attachments'}),download=panel.getByRole('link',{name:/^Download attachment-/})
 await panel.getByRole('button',{name:'List catalog attachments'}).click()
 await expect(panel).toContainText('2 PDF pages · No portfolio collection reported')
 await expect(panel).toContainText('2 catalog-named attachments reported')
 await panel.getByRole('radio',{name:/2\. zulu\.txt/}).check()
 await expect(download).toHaveCount(0)
 await panel.getByRole('button',{name:'Prepare selected text copy'}).click()
 await expect(download).toBeVisible()
 const [saved]=await Promise.all([page.waitForEvent('download'),download.click()])
 expect(saved.suggestedFilename()).toBe('attachment-2.txt')
 const dir=await mkdtemp(join(tmpdir(),'nested-attachment-'))
 try{
  const path=join(dir,'source.pdf'),out=join(dir,'download.txt')
  await writeFile(path,source);await saved.saveAs(out)
  expect(await readFile(out)).toEqual(Buffer.from(nestedText))
  execFileSync('python3',['-c',String.raw`
import fitz,sys,pathlib,hashlib,re
source=pathlib.Path(sys.argv[1])
assert hashlib.sha256(source.read_bytes()).hexdigest()==sys.argv[3]
with fitz.open(source) as d:
    assert len(d)==2
    assert [(p.rect.width,p.rect.height) for p in d]==[(180,240),(240,180)]
    # Read the independent parser's catalog, leaf/file-spec and stream objects;
    # some reader convenience APIs only support flat embedded-file trees.
    catalog=d.xref_object(d.pdf_catalog())
    kids=re.search(r'/Kids\s*\[\s*(\d+)\s+0\s+R\s+(\d+)\s+0\s+R\s*\]',catalog)
    assert kids
    content={}
    for leaf in map(int,kids.groups()):
        descriptor=d.xref_object(leaf)
        match=re.search(r'/Names\s*\[\s*\(([^)]+)\)\s+(\d+)\s+0\s+R\s*\]',descriptor)
        assert match
        name,ref=match.groups()
        spec=d.xref_object(int(ref))
        assert '/Filespec' in spec and '/F ('+name+')' in spec
        stream=re.search(r'/EF\s*<<\s*/F\s+(\d+)\s+0\s+R\s*>>',spec)
        assert stream
        number=int(stream.group(1))
        assert '/EmbeddedFile' in d.xref_object(number)
        content[name]=d.xref_stream_raw(number)
        assert content[name]==d.xref_stream(number)
    assert set(content)=={'alpha.txt','zulu.txt'}
    assert content['zulu.txt']==pathlib.Path(sys.argv[2]).read_bytes()
    assert content['alpha.txt']==b'Synthetic first leaf.\n'
assert hashlib.sha256(source.read_bytes()).hexdigest()==sys.argv[3]
`,path,out,digest],{stdio:'pipe'})
  expect(createHash('sha256').update(source).digest('hex')).toBe(digest)
 }finally{await rm(dir,{recursive:true,force:true})}
 await panel.getByRole('radio',{name:/1\. alpha\.txt/}).check()
 await expect(download).toHaveCount(0)
 await panel.getByRole('button',{name:'Clear attachments'}).click()
 await page.getByRole('button',{name:'Start over',exact:true}).click()
 await audit.assertClean();await audit.assertPrivate(baseline)
})
