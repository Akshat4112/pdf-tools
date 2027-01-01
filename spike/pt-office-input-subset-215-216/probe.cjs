/* Browser-only lab, no user file picker, route, or active Office content. */
(() => {
  const H = {
    "simple.docx":"f25fb0c69f1efa2573c919bc7db395f833833b9f90bc1b714f4811f67dc0649b",
    "merged.docx":"cec59d9b74fa5c7f187e1192384df6ead247f6fbc0772d11def6a1a2c76c9581",
    "range.xlsx":"8ef363d92976fb400f27650456d830d488964d8206a00c7265832ba111c528be",
    "missing-cache.xlsx":"52d08a4a04883c5bf90dc38fd1f45ad1f5c8371eec53a949cfb7fbce39ae2985",
  };
  const W="http://schemas.openxmlformats.org/wordprocessingml/2006/main";
  const WP="http://schemas.openxmlformats.org/drawingml/2006/wordprocessingDrawing";
  const A="http://schemas.openxmlformats.org/drawingml/2006/main";
  const X="http://schemas.openxmlformats.org/spreadsheetml/2006/main";
  const R="http://schemas.openxmlformats.org/officeDocument/2006/relationships";
  const REL="http://schemas.openxmlformats.org/package/2006/relationships";
  const require=(ok,code)=>{ if(!ok) throw Error(code); };
  const els=(el,ns,name)=>Array.from(el.getElementsByTagNameNS(ns,name));
  const child=(el,ns,name)=>Array.from(el.children).filter(x=>x.namespaceURI===ns&&x.localName===name);
  const one=rows=>{require(rows.length===1,"unsupported_structure");return rows[0];};
  const text=(node)=>{require(node.children.length===0,"unsupported_text");const s=node.textContent;require(s.length>0&&s.length<=100&&/^[ -~]+$/.test(s),"unsupported_text");return s;};
  const part=(bytes,path)=>{
    const data=fflate.unzipSync(bytes,{filter:entry=>entry.name===path})[path];
    require(data&&data.length<=16384,"unsupported_part");
    return data;
  };
  const xml=(bytes,path)=>{
    const d=new DOMParser().parseFromString(new TextDecoder("utf-8",{fatal:true}).decode(part(bytes,path)),"application/xml");
    require(!d.querySelector("parsererror")&&!d.doctype,"unsupported_xml");
    return d;
  };
  async function gate(kind,bytes) {
    require(Object.hasOwn(H,kind)&&bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=65536,"fixture_refused");
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    require(H[kind]===sha,"fixture_refused");
    return sha;
  }
  function relation(doc,id,type,targetPattern){
    const rel=one(els(doc,REL,"Relationship").filter(r=>r.getAttribute("Id")===id));
    const target=rel.getAttribute("Target");
    require(!rel.hasAttribute("TargetMode")&&rel.getAttribute("Type")===R+"/"+type&&targetPattern.test(target),"unsupported_relationship");
    return target;
  }
  function newText(pdfPage,font,value,x,y,width=500){
    require(value.length<=100&&font.widthOfTextAtSize(value,12)<width-12,"text_overflow");
    pdfPage.drawText(value,{x:x+6,y,font,size:12});
  }
  function row(page,font,values,top,widths=[160,160,160]){
    let x=48;
    values.forEach((value,i)=>{
      page.drawRectangle({x,y:top-26,width:widths[i],height:26,borderWidth:.8,borderColor:PDFLib.rgb(.25,.25,.25)});
      newText(page,font,value,x,top-18,widths[i]);
      x+=widths[i];
    });
  }
  async function docx(bytes){
    const root=xml(bytes,"word/document.xml");
    const rels=xml(bytes,"word/_rels/document.xml.rels");
    require(!els(rels,REL,"Relationship").some(r=>r.getAttribute("TargetMode")==="External"),"external_relationship");
    require(!els(root,W,"gridSpan").length&&!els(root,W,"vMerge").length,"merged_table_refused");
    require(!els(root,WP,"anchor").length&&!els(root,W,"headerReference").length&&!els(root,W,"footerReference").length,"unsupported_layout");
    const pdf=await PDFLib.PDFDocument.create(), font=await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
    const page=pdf.addPage([612,792]),body=one(els(root,W,"body"));
    let top=744, tableRows=0, images=0, paragraphs=0;
    const items=Array.from(body.children);
    const section=items.pop();
    require(section?.namespaceURI===W&&section.localName==="sectPr"&&items.length<=8,"unsupported_structure");
    const ptext=p=>text(one(child(one(child(p,W,"r")),W,"t")));
    for(const node of items){
      require(node.namespaceURI===W,"unsupported_structure");
      if(node.localName==="tbl"){
        const rows=child(node,W,"tr");
        require(rows.length===2,"unsupported_table");
        for(const tr of rows){
          const cells=child(tr,W,"tc");
          require(cells.length===2,"unsupported_table");
          row(page,font,cells.map(c=>ptext(one(child(c,W,"p")))),top,[240,240]);
          top-=26;tableRows++;
        }
        top-=10;
      }else if(node.localName==="p"){
        if(els(node,W,"drawing").length){
          const inline=one(els(node,WP,"inline")), extent=one(child(inline,WP,"extent"));
          const w=Number(extent.getAttribute("cx"))/12700, h=Number(extent.getAttribute("cy"))/12700;
          require(w===144&&h===72,"unsupported_image_geometry");
          const blip=one(els(inline,A,"blip")), id=blip.getAttributeNS(R,"embed");
          const target=relation(rels,id,"image",/^media\/image1\.png$/);
          const img=await pdf.embedPng(part(bytes,"word/"+target));
          require(img.width===64&&img.height===32,"unsupported_image");
          page.drawImage(img,{x:54,y:top-h,width:w,height:h});
          top-=h+14;images++;
        }else{
          newText(page,font,ptext(node),48,top-13);top-=30;paragraphs++;
        }
      }else require(false,"unsupported_structure");
    }
    require(top>=48&&tableRows===2&&images===1&&paragraphs===3,"unexpected_fixture_layout");
    return {pdf:await pdf.save(),inspection:{tableRows,images,paragraphs,pages:1}};
  }
  async function xlsx(bytes,selection){
    require(selection?.sheet==="Selected"&&selection.range==="B2:D32","unsupported_selection");
    const book=xml(bytes,"xl/workbook.xml"), rels=xml(bytes,"xl/_rels/workbook.xml.rels");
    require(!els(rels,REL,"Relationship").some(r=>r.getAttribute("TargetMode")==="External"),"external_relationship");
    const sheet=one(els(book,X,"sheet").filter(s=>s.getAttribute("name")===selection.sheet));
    const target=relation(rels,sheet.getAttributeNS(R,"id"),"worksheet",/^worksheets\/sheet2\.xml$/);
    const ws=xml(bytes,"xl/"+target);
    require(!els(ws,X,"mergeCell").length&&!els(ws,X,"drawing").length&&!els(ws,X,"row").some(r=>r.getAttribute("hidden")==="1"),"unsupported_sheet_layout");
    const strings=els(xml(bytes,"xl/sharedStrings.xml"),X,"si").map(si=>text(one(child(si,X,"t"))));
    const styles=xml(bytes,"xl/styles.xml");
    const numFormats=new Map(els(styles,X,"numFmt").map(f=>[f.getAttribute("numFmtId"),f.getAttribute("formatCode")]));
    const xfs=child(one(els(styles,X,"cellXfs")),X,"xf");
    const byAddress=new Map(els(ws,X,"c").map(c=>[c.getAttribute("r"),c]));
    let cachedFormulas=0, printedCells=0;
    function value(address){
      const cell=byAddress.get(address);require(cell,"missing_selected_cell");
      const formula=child(cell,X,"f"), values=child(cell,X,"v");
      require(formula.length<=1,"unsupported_formula");
      if(formula.length)require(values.length===1,"missing_formula_cache");
      const raw=text(one(values)), kind=cell.getAttribute("t"), index=Number(cell.getAttribute("s")||"0");
      require(Number.isInteger(index)&&xfs[index],"unsupported_style");
      if(kind==="s"){
        require(!formula.length&&/^\d+$/.test(raw)&&strings[Number(raw)],"unsupported_shared_string");
        return strings[Number(raw)];
      }
      require(kind===null||kind==="n","unsupported_cell_type");
      require(/^-?\d+(?:\.\d+)?$/.test(raw),"unsupported_numeric_cache");
      const num=Number(raw),format=numFormats.get(xfs[index].getAttribute("numFmtId"));
      require(Number.isFinite(num)&&Math.abs(num)<100000,"unsupported_numeric_cache");
      if(formula.length)cachedFormulas++;
      if(format==="0.00")return num.toFixed(2);
      if(format==="yyyy-mm-dd"){
        require(Number.isInteger(num)&&num>=61,"unsupported_date");
        return new Date(Date.UTC(1899,11,30)+num*86400000).toISOString().slice(0,10);
      }
      throw Error("unsupported_number_format");
    }
    const header=["B2","C2","D2"].map(value);printedCells+=3;
    const pdf=await PDFLib.PDFDocument.create(),font=await pdf.embedFont(PDFLib.StandardFonts.Helvetica);
    let page=null, top=0, pages=0, perPage=[];
    for(let i=3;i<=32;i++){
      if(!page||top-26<48){
        page=pdf.addPage([612,792]);top=718;pages++;perPage.push(0);
        newText(page,font,"Selected B2:D32 - cached values; not recalculated",48,744);
        row(page,font,header,top);top-=26;
      }
      row(page,font,["B","C","D"].map(col=>value(col+i)),top);
      top-=26;printedCells+=3;perPage[pages-1]++;
    }
    return {pdf:await pdf.save(),inspection:{selection,selectedCells:printedCells,renderedCells:printedCells+3*(pages-1),cachedFormulas,pages,perPage}};
  }
  window.runSyntheticOfficeProbe=async(kind,input,selection,confirmed)=>{
    try{
      const bytes=new Uint8Array(input), sha=await gate(kind,bytes);
      require(confirmed===true,"simplified_layout_not_confirmed");
      const result=kind.endsWith(".docx")?await docx(bytes):await xlsx(bytes,selection);
      return {sha,inspection:result.inspection,pdf:Array.from(result.pdf)};
    }catch(error){return {refusal:error.message};}
  };
})();
