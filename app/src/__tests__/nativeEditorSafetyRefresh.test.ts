import {it,expect} from 'vitest'
import {PDFDocument,PDFHexString,PDFName} from 'pdf-lib'
import {startEditorExport} from '../tools/editorFlow'
import {rewriteSafetyFixture} from './sharedRewriteGateFixtures'
it('editor refuses unsafe source rewrites without producing a copy',async()=>{
 const signed=await PDFDocument.create();signed.addPage().drawText('Page');const sig=signed.context.register(signed.context.obj({Type:'Sig',Filter:'Adobe.PPKLite',SubFilter:'adbe.pkcs7.detached',ByteRange:[0,1,2,3],Contents:PDFHexString.of('3000')}));signed.catalog.set(PDFName.of('CustomSignature'),sig);
 for(const bytes of [rewriteSafetyFixture('text'),await signed.save({useObjectStreams:false,updateFieldAppearances:false})]){const original=bytes.slice();const job=startEditorExport({file:{displayName:'source.pdf',bytes},assets:[],objects:[{id:'one',kind:'rectangle' as const,pageNumber:1,opacity:1,strokeWidth:1,color:'#000000',fillColor:'#ffffff',rect:{x:10,y:15,width:30,height:30}}],markOutput:'native-shapes'});await job.completion;expect(job.state).toBe('failed');expect(job.error?.code).toBe('E-CONFIG-01');expect(job.result).toBeUndefined();expect(bytes).toEqual(original)}
})
