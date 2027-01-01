/* Fixed original geometric fixture only. No external PDF, no public API. */
const assert=require("node:assert/strict");
const path=require("node:path");
const {createHash}=require("node:crypto");
const {createRequire}=require("node:module");
const {spawnSync}=require("node:child_process");
const req=process.argv.length===3?createRequire(path.resolve(process.argv[2],"package.json")):require;
assert(process.argv.length===2||process.argv.length===3);
assert.equal(req("pdf-lib/package.json").version,"1.17.1");
const {PDFDocument,PDFDict,PDFName,PDFRef,PDFRawStream,PDFArray,decodePDFRawStream}=req("pdf-lib");
const N=PDFName.of;
const R=N("Resources"), X=N("XObject"), C=N("Contents"), OLD=N("ImShared"), NEW=N("ImReplacement");
const oldRGB=[220,30,30], newRGB=[30,180,60];
const samples=(rgb)=>Uint8Array.from(Array.from({length:16},()=>rgb).flat());
const first="q 60 0 0 40 20 100 cm /ImShared Do Q\n";
const second="q 60 0 0 40 110 100 cm /ImShared Do Q\n";
const neighbor="q 0 0 1 rg 200 100 40 40 re f Q\n";
const control="q 60 0 0 40 30 60 cm /ImShared Do Q\nq 0 0 1 rg 160 60 40 40 re f Q\n";
const before=first+second+neighbor;
const after=first.replace("/ImShared","/ImReplacement")+second+neighbor;
const overlay=before+"q 0.11764705882352941 0.7058823529411765 0.23529411764705882 rg 20 100 60 40 re f Q\n";
const loadOpts={throwOnInvalidObject:true,ignoreEncryption:false,updateMetadata:false};
const saveOpts={useObjectStreams:false,addDefaultPage:false,updateFieldAppearances:false};
const sha=b=>createHash("sha256").update(b).digest("hex");
const decoded=s=>decodePDFRawStream(s).decode();
const streamText=s=>Buffer.from(decoded(s)).toString("ascii");
const keys=d=>d.keys().map(k=>k.toString()).sort();
function imageStream(ctx,rgb,extra={}){
  return ctx.flateStream(samples(rgb),{Type:"XObject",Subtype:"Image",Width:4,Height:4,
    ColorSpace:"DeviceRGB",BitsPerComponent:8,...extra});
}
async function fixture(kind="exact"){
  const pdf=await PDFDocument.create({updateMetadata:false});
  const p1=pdf.addPage([300,200]),p2=pdf.addPage([300,200]),ctx=pdf.context;
  const old=ctx.register(imageStream(ctx,oldRGB,kind==="image-extra-key"?{Interpolate:true}:{}));
  const shared=ctx.register(ctx.obj({XObject:{ImShared:old}}));
  p1.node.set(R,shared);
  p2.node.set(R,kind==="unshared-resource"?ctx.register(ctx.obj({XObject:{ImShared:old}})):shared);
  const a=kind==="extra-operation"?before+"q 0 1 0 rg 1 1 4 4 re f Q\n":
    kind==="skew-placement"?before.replace("60 0 0 40","60 10 0 40"):before;
  const content1=ctx.register(ctx.flateStream(a));
  p1.node.set(C,kind==="multiple-streams"?ctx.obj([content1,ctx.register(ctx.flateStream("q Q\n"))]):content1);
  p2.node.set(C,ctx.register(ctx.flateStream(control)));
  return pdf.save(saveOpts);
}
function getStream(ctx,ref){
  assert(ref instanceof PDFRef,"single indirect contents required");
  const s=ctx.lookup(ref);assert(s instanceof PDFRawStream,"raw stream required");
  return s;
}
function inspect(pdf,source){
  assert.equal(pdf.getPageCount(),2);
  const [p1,p2]=pdf.getPages(),ctx=pdf.context;
  for(const p of [p1,p2]){
    assert.equal(p.getWidth(),300);assert.equal(p.getHeight(),200);assert.equal(p.getRotation().angle,0);
    assert.deepEqual(keys(p.node),["/Contents","/MediaBox","/Parent","/Resources","/Type"],"unsupported page dictionary");
  }
  const r1=p1.node.get(R),r2=p2.node.get(R);
  assert(r1 instanceof PDFRef&&r2 instanceof PDFRef&&r1.toString()===r2.toString(),"expected shared indirect resource dictionary");
  const dictionary=ctx.lookup(r1);
  assert(dictionary instanceof PDFDict);assert.deepEqual(keys(dictionary),["/XObject"],"unsupported resources");
  const xobjects=dictionary.lookup(X);
  assert(xobjects instanceof PDFDict);assert.deepEqual(keys(xobjects),["/ImShared"],"unexpected XObjects");
  const oldRef=xobjects.get(OLD);
  assert(oldRef instanceof PDFRef);
  const old=ctx.lookup(oldRef);
  assert(old instanceof PDFRawStream);
  assert.deepEqual(keys(old.dict),["/BitsPerComponent","/ColorSpace","/Filter","/Height","/Length","/Subtype","/Type","/Width"],"unsupported image dictionary");
  for(const [k,v] of Object.entries({Type:"/XObject",Subtype:"/Image",Width:"4",Height:"4",ColorSpace:"/DeviceRGB",BitsPerComponent:"8",Filter:"/FlateDecode"}))
    assert.equal(old.dict.get(N(k)).toString(),v,"unexpected image property");
  assert.deepEqual(Buffer.from(decoded(old)),Buffer.from(samples(oldRGB)),"unexpected original image samples");
  const a=p1.node.get(C),b=p2.node.get(C);
  assert(a instanceof PDFRef&&b instanceof PDFRef&&a.toString()!==b.toString(),"single independent contents required");
  assert.equal(streamText(getStream(ctx,a)),before,"unsupported selected content stream");
  assert.equal(streamText(getStream(ctx,b)),control,"unsupported control content stream");
  const reviewed={sourceSha256:sha(source),pageIndex:0,occurrence:0,resource:"ImShared",imageRef:oldRef.toString(),
    streamRef:a.toString(),box:[20,100,60,40],beforeRgb:oldRGB,afterRgb:newRGB};
  return {p1,p2,a,b,oldRef,reviewed};
}
async function replace(source,review){
  const pdf=await PDFDocument.load(source,loadOpts),ctx=pdf.context;
  const found=inspect(pdf,source);
  assert.deepEqual(review,found.reviewed,"explicit exact reviewed selection required");
  // Copy on write: create an image and a page-local resources dictionary, keeping
  // the existing image available to the other placement and page. Replace one
  // exact known draw invocation; no trailing overlay or new drawing operation.
  const newRef=ctx.register(imageStream(ctx,newRGB));
  found.p1.node.set(R,ctx.register(ctx.obj({XObject:{ImShared:found.oldRef,ImReplacement:newRef}})));
  ctx.assign(found.a,ctx.flateStream(after));
  return pdf.save(saveOpts);
}
async function overlayControl(source){
  const pdf=await PDFDocument.load(source,loadOpts),found=inspect(pdf,source);
  // Negative control only on the generated fictional fixture. Old image invocation
  // remains intact; an extra green vector fill visually covers the first placement.
  pdf.context.assign(found.a,pdf.context.flateStream(overlay));
  return pdf.save(saveOpts);
}
function independent(source,output,controlPdf){
  const payload={source:Buffer.from(source).toString("base64")};
  if(output)payload.output=Buffer.from(output).toString("base64");
  if(controlPdf)payload.overlay=Buffer.from(controlPdf).toString("base64");
  assert(Object.values(payload).every(s=>s.length<=32768),"fixture bound");
  const r=spawnSync("python3",["-B",path.join(__dirname,"verify.py")],
    {input:JSON.stringify(payload),encoding:"utf8",timeout:10000,maxBuffer:65536});
  assert.equal(r.status,0,r.stderr||String(r.error));
  return JSON.parse(r.stdout);
}
(async()=>{
  const source=await fixture(), sourceSha=sha(source);
  const found=inspect(await PDFDocument.load(source,loadOpts),source);
  const preview=independent(source);
  assert.equal(preview.old_image_xref,found.oldRef.objectNumber);
  assert.deepEqual(preview.selected_pdf_box,found.reviewed.box);
  await assert.rejects(()=>replace(source,null),/explicit exact reviewed selection/);
  await assert.rejects(()=>replace(source,{...found.reviewed,occurrence:1}),/explicit exact reviewed selection/);
  const edited=await replace(source,found.reviewed),negative=await overlayControl(source);
  assert.equal(sha(source),sourceSha);
  const refused=["missing_confirmation","stale_placement_confirmation"];
  for(const [variant,pattern] of [
    ["extra-operation",/unsupported selected content stream/],
    ["skew-placement",/unsupported selected content stream/],
    ["multiple-streams",/single independent contents required/],
    ["image-extra-key",/unsupported image dictionary/],
    ["unshared-resource",/expected shared indirect resource dictionary/],
  ]){
    const candidate=await fixture(variant),digest=sha(candidate);
    await assert.rejects(()=>replace(candidate,found.reviewed),pattern);
    assert.equal(sha(candidate),digest);refused.push(variant);
  }
  const verified=independent(source,edited,negative);
  console.log(JSON.stringify({pdf_lib:"1.17.1",source_sha256:sourceSha,output_sha256:sha(edited),
    overlay_sha256:sha(negative),preview,verified,refused,source_unchanged:true},null,2));
})().catch(err=>{console.error(err);process.exitCode=1;});
