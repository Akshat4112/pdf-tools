import {PDFDocument,degrees,rgb} from 'pdf-lib'
// Synthetic-only vectors: unique repeated nonadjacent colors distinguish row/column and orientation.
export async function makePosterFixture(){
  const doc=await PDFDocument.create()
  const control=doc.addPage([180,240]);control.drawRectangle({x:0,y:0,width:180,height:240,color:rgb(1,0,1)})
  const p=doc.addPage([760,1050]);p.setCropBox(20,30,700,970);p.setRotation(degrees(90))
  for(let y=0;y<1050;y+=50)for(let x=0;x<760;x+=50){
    const c=x/50,r=y/50
    p.drawRectangle({x,y,width:Math.min(50,760-x),height:Math.min(50,1050-y),color:rgb((3+c*31+r*19)%237/255,(31+c*17+r*53)%229/255,(67+c*59+r*11)%241/255)})
  }
  return doc.save()
}
