/* Browser lab: exact self-authored inert fixtures only; no document code execution. */
(() => {
  const H={
    "original.epub":"dc1bc029f9d2793b5688827168bb6a44116e7d3ba963c3cdbf557e7501287fd1",
    "scripted-marker.epub":"e075575048f8fe10ba7c8f96ea7dfdc8be332cee2a63f6be2f46156baba5f95a",
    "remote-marker.epub":"5a7dfdfb5f9368dafee28fe9eda2a619277baf03e368e8669b7300e2f74fe08f",
    "fixed-layout-marker.epub":"08dd79fd49a9ca3ce0d718fe09c7d93f9605491225654f22e2c4736c84eb5100",
    "encryption-marker.epub":"6938788775f072451fea6f04e67acdd508eec78a6a2fc9edceddba57d4d43e12",
  };
  const names=["mimetype","META-INF/container.xml","EPUB/package.opf","EPUB/chapter-a.xhtml",
    "EPUB/chapter-b.xhtml","EPUB/nav.xhtml","EPUB/diagram.png","META-INF/encryption.xml"];
  const C="urn:oasis:names:tc:opendocument:xmlns:container", O="http://www.idpf.org/2007/opf",
    X="http://www.w3.org/1999/xhtml";
  const require=(ok,code)=>{if(!ok)throw Error(code);};
  const els=(el,ns,name)=>Array.from(el.getElementsByTagNameNS(ns,name));
  const child=(el,ns,name)=>Array.from(el.children).filter(x=>x.namespaceURI===ns&&x.localName===name);
  const one=rows=>{require(rows.length===1,"unsupported_structure");return rows[0];};
  const utf8=new TextDecoder("utf-8",{fatal:true});
  const plain=node=>{require(node.children.length===0,"unsupported_text");const s=node.textContent;
    require(s.length>0&&s.length<=240&&/^[ -~]+$/.test(s),"unsupported_text");return s;};
  async function gate(kind,bytes){
    require(Object.hasOwn(H,kind)&&bytes instanceof Uint8Array&&bytes.length>0&&bytes.length<=65536,"fixture_refused");
    const sha=Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256",bytes)),n=>n.toString(16).padStart(2,"0")).join("");
    require(H[kind]===sha,"fixture_refused");return sha;
  }
  function enumerate(bytes){
    const members=[];let total=0;
    fflate.unzipSync(bytes,{filter:e=>{
      require(names.includes(e.name)&&!members.includes(e.name),"unexpected_member");
      require(e.compression===0&&e.size===e.originalSize&&e.originalSize>0&&e.originalSize<=8192,"unsupported_member");
      total+=e.originalSize;require(total<=32768&&members.length<8,"fixture_limit");
      members.push(e.name);return false;
    }});
    require(members[0]==="mimetype","unsupported_package");
    return members;
  }
  const part=(bytes,path)=>{
    const data=fflate.unzipSync(bytes,{filter:e=>e.name===path})[path];
    require(data&&data.length<=8192,"unsupported_part");return data;
  };
  function xml(bytes,path){
    const d=new DOMParser().parseFromString(utf8.decode(part(bytes,path)),"application/xml");
    require(!d.querySelector("parsererror")&&!d.doctype,"unsupported_xml");return d;
  }
  function outline(bytes,members){
    // No encrypted/DRM-marked content is opened or transformed. This actual
    // negative fixture has only an inert metadata marker, not encrypted data.
    require(!members.includes("META-INF/encryption.xml"),"encryption_metadata_refused");
    require(members.length===7&&utf8.decode(part(bytes,"mimetype"))==="application/epub+zip","unsupported_package");
    const c=xml(bytes,"META-INF/container.xml");
    const root=one(els(c,C,"rootfile"));
    require(root.getAttribute("full-path")==="EPUB/package.opf"&&root.getAttribute("media-type")==="application/oebps-package+xml","unsupported_container");
    const opf=xml(bytes,"EPUB/package.opf");
    const packageRoot=opf.documentElement;
    require(packageRoot.namespaceURI===O&&packageRoot.localName==="package"&&packageRoot.getAttribute("version")==="3.0","unsupported_package");
    require(!els(opf,O,"meta").some(m=>m.getAttribute("property")==="rendition:layout"&&m.textContent==="pre-paginated"),"fixed_layout_refused");
    const entries=els(opf,O,"item"), mapping=new Map();
    for(const entry of entries){
      const properties=(entry.getAttribute("properties")||"").split(/\s+/).filter(Boolean);
      require(!properties.includes("scripted"),"scripted_metadata_refused");
      require(!properties.includes("remote-resources"),"remote_metadata_refused");
      require(properties.every(p=>p==="nav"),"unsupported_manifest_property");
      const id=entry.getAttribute("id"),href=entry.getAttribute("href"),media=entry.getAttribute("media-type");
      require(id&&!mapping.has(id)&&["chapter-a.xhtml","chapter-b.xhtml","nav.xhtml","diagram.png"].includes(href),"unsupported_manifest_item");
      require(media===(href.endsWith(".png")?"image/png":"application/xhtml+xml"),"unsupported_media");
      mapping.set(id,{href,media});
    }
    const nav=one(entries.filter(e=>e.getAttribute("properties")==="nav"));
    require(nav.getAttribute("href")==="nav.xhtml"&&mapping.size===4,"unsupported_manifest");
    const order=child(one(els(opf,O,"spine")),O,"itemref").map(e=>e.getAttribute("idref"));
    require(order.length===2&&new Set(order).size===2&&order.every(id=>mapping.get(id)?.media==="application/xhtml+xml"),"unsupported_spine");
    const chapters=order.map(id=>mapping.get(id).href);
    require(chapters.every(h=>h==="chapter-a.xhtml"||h==="chapter-b.xhtml"),"unsupported_spine");
    return {chapters,image:one(entries.filter(e=>e.getAttribute("media-type")==="image/png")).getAttribute("href")};
  }
  function blocks(bytes,href,image){
    const doc=xml(bytes,"EPUB/"+href);
    require(!els(doc,X,"script").length&&!els(doc,X,"link").length&&!els(doc,X,"style").length&&!els(doc,X,"iframe").length,"unsupported_active_or_style");
    const body=one(els(doc,X,"body")), items=[];
    for(const item of Array.from(body.children)){
      require(item.namespaceURI===X&&item.attributes.length===0,"unsupported_markup");
      if(item.localName==="h1"){
        items.push({kind:"heading",text:plain(item)});continue;
      }
      require(item.localName==="p","unsupported_markup");
      if(item.children.length===0){items.push({kind:"paragraph",text:plain(item)});continue;}
      require(item.children.length===1&&item.childNodes.length===1,"unsupported_inline");
      const inner=item.firstElementChild;
      require(inner.namespaceURI===X,"unsupported_inline");
      if(inner.localName==="strong"){
        require(inner.attributes.length===0,"unsupported_inline");
        items.push({kind:"strong",text:plain(inner)});continue;
      }
      require(inner.localName==="img"&&inner.attributes.length===2&&inner.hasAttribute("alt")&&inner.getAttribute("src")===image,"unsupported_image");
      items.push({kind:"image"});
    }
    require(items.length>=2&&items.length<=40&&items[0].kind==="heading"&&items.filter(i=>i.kind==="heading").length===1,"unsupported_chapter");
    return items;
  }
  function wrap(value,font,size,max){
    const lines=[];let line="";
    for(const word of value.split(" ")){
      require(font.widthOfTextAtSize(word,size)<=max,"word_overflow");
      const next=line?line+" "+word:word;
      if(font.widthOfTextAtSize(next,size)>max){lines.push(line);line=word;}else line=next;
    }
    if(line)lines.push(line);
    return lines;
  }
  async function convert(bytes){
    const members=enumerate(bytes), structure=outline(bytes,members);
    const pdf=await PDFLib.PDFDocument.create();
    const normal=await pdf.embedFont(PDFLib.StandardFonts.Helvetica),bold=await pdf.embedFont(PDFLib.StandardFonts.HelveticaBold);
    const image=await pdf.embedPng(part(bytes,"EPUB/"+structure.image));
    require(image.width===64&&image.height===32,"unsupported_image_geometry");
    let page=null,top=0,pages=0,images=0;
    const pageCounts=[], perChapter=[];
    const newPage=()=>{page=pdf.addPage([612,792]);top=744;pages++;};
    const room=height=>{require(height<=696,"block_overflow");if(top-height<48)newPage();};
    for(const href of structure.chapters){
      const items=blocks(bytes,href,structure.image), start=pages+1;
      newPage();let lines=0;
      for(const item of items){
        if(item.kind==="image"){
          room(88);page.drawImage(image,{x:48,y:top-72,width:144,height:72});top-=88;images++;continue;
        }
        const size=item.kind==="heading"?18:12;
        const font=item.kind==="paragraph"?normal:bold;
        const leading=item.kind==="heading"?24:18;
        const wrapped=wrap(item.text,font,size,516), height=wrapped.length*leading+8;
        room(height);
        for(const line of wrapped){
          page.drawText(line,{x:48,y:top-size-2,font,size});top-=leading;lines++;
        }
        top-=8;
      }
      perChapter.push({href,firstPage:start,lastPage:pages,blocks:items.length,lines});
      pageCounts.push(pages-start+1);
    }
    require(images===1&&pages===3&&pageCounts[0]===2&&pageCounts[1]===1,"unexpected_fixture_layout");
    return {pdf:await pdf.save(),inspection:{chapterOrder:structure.chapters,pages,pageCounts,images,perChapter}};
  }
  window.runSyntheticEpub=async(kind,input,confirmed)=>{
    try{
      const bytes=new Uint8Array(input), sha=await gate(kind,bytes);
      require(confirmed===true,"simplified_layout_not_confirmed");
      const result=await convert(bytes);
      return {sha,inspection:result.inspection,pdf:Array.from(result.pdf)};
    }catch(error){return {refusal:error.message};}
  };
})();
