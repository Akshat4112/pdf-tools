import {PDFDocument,degrees,rgb} from 'pdf-lib'
const opaque = {"blue": "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAFElEQVR4nGNkYPjPgA0wYRUdtBIAy0MBD1YkjLoAAAAASUVORK5CYII=", "red": "iVBORw0KGgoAAAANSUhEUgAAAAgAAAAICAIAAABLbSncAAAAEklEQVR4nGP8z4AdMOEQH6QSAM1BAQ/oQeJvAAAAAElFTkSuQmCC"} as const
export async function ordinaryFixture(top:boolean,black=false,count=4,asImage=false){
 const doc=await PDFDocument.create({updateMetadata:false})
 const image=asImage?await doc.embedPng(Uint8Array.from(atob(top?opaque.red:opaque.blue),c=>c.charCodeAt(0))):undefined
 for(let i=0;i<count;i++){
  const page=doc.addPage(top?[180,140]:[300,240])
  page.setCropBox(10,20,top?140:260,top?100:180)
  page.setRotation(degrees([0,90,180,270][i%4]))
  if(image)page.drawImage(image,{x:20,y:30,width:40,height:30})
  else page.drawRectangle({x:20,y:30,width:40,height:30,color:black?rgb(0,0,0):top?rgb(1,0,0):rgb(0,0,1)})
  if(!top)page.drawText('Selectable source text',{x:120,y:45,size:10})
 }
 return {displayName:top?'top.pdf':'base.pdf',bytes:await doc.save()}
}
export async function formFixture(){
 const doc=await PDFDocument.create({updateMetadata:false}),page=doc.addPage([200,200])
 const field=doc.getForm().createTextField('Ordinary field');field.setText('Example');field.addToPage(page,{x:10,y:15,width:100,height:20})
 return {displayName:'form.pdf',bytes:await doc.save()}
}
