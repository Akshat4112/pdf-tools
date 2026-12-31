import { PDFDocument, StandardFonts, rgb } from 'pdf-lib'

// The plan is trusted fixture-derived content only, never arbitrary user data.
const color=channels=>rgb(...channels.map(v=>v/255))
const fail=message=>{throw Error(message)}
export async function renderSlidePlan(plan,selected){
  if(plan.width!==720||plan.height!==405||!Array.isArray(plan.slides)||plan.slides.length!==2)fail('unsupported fixture plan')
  if(!Array.isArray(selected)||!selected.length||selected.length>2||new Set(selected).size!==selected.length||
      selected.some(n=>!Number.isInteger(n)||n<1||n>2))fail('invalid selected slides')
  const pdf=await PDFDocument.create()
  const font=await pdf.embedFont(StandardFonts.Helvetica)
  const inspection=[]
  for(const n of selected){
    const page=pdf.addPage([plan.width,plan.height]),objects=plan.slides[n-1]
    if(!Array.isArray(objects)||!objects.length||objects.length>8)fail('unsupported objects')
    const entry={slide:n,size:[plan.width,plan.height],objects:[]}
    page.drawRectangle({x:0,y:0,width:plan.width,height:plan.height,color:rgb(1,1,1)})
    for(const obj of objects){
      const {x,y,w,h,kind}=obj
      if(![x,y,w,h].every(Number.isFinite)||x<0||y<0||w<=0||h<=0||x+w>plan.width||y+h>plan.height)fail('invalid object geometry')
      if(kind==='rect')page.drawRectangle({x,y:plan.height-y-h,width:w,height:h,color:color(obj.color)})
      else if(kind==='image'){
        const image=await pdf.embedPng(obj.png)
        if(image.width!==32||image.height!==16||w!==2*h)fail('unsupported decoded image')
        page.drawImage(image,{x,y:plan.height-y-h,width:w,height:h})
      }else if(kind==='text'){
        if(obj.sourceFont!=='Arial'||obj.pdfFont!=='Helvetica'||obj.size!==24||font.widthOfTextAtSize(obj.text,obj.size)>w||obj.size+3>h)fail('unsupported text geometry')
        // Explicit standard-Helvetica substitute; not Arial font retention.
        page.drawText(obj.text,{x,y:plan.height-y-obj.size-3,size:obj.size,font,color:color(obj.color)})
      }else fail('unsupported plan object')
      entry.objects.push({kind,x,y,w,h,...(kind==='text'?{text:obj.text,sourceFont:obj.sourceFont,pdfFont:obj.pdfFont}:{})})
    }
    inspection.push(entry)
  }
  const bytes=await pdf.save()
  if(bytes.length>256*1024)fail('fixture output budget')
  return {bytes,inspection}
}
