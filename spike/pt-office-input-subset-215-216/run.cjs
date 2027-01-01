/* Self-authored fixture lab, no server, file picker, or outbound routes. */
const assert=require("node:assert/strict");
const fs=require("node:fs");
const path=require("node:path");
const {pathToFileURL}=require("node:url");
const {createRequire}=require("node:module");
const [modules,fixtureDir,outDir,chromiumPath]=process.argv.slice(2);
const requireApp=createRequire(path.resolve(modules,"../package.json"));
const {chromium}=requireApp("playwright");
const probe=fs.readFileSync(path.join(__dirname,"probe.cjs"),"utf8");
const out=path.resolve(outDir);
fs.mkdirSync(out,{recursive:false});
const html=path.join(out,"blank.html");fs.writeFileSync(html,"<!doctype html><title>Synthetic fixture lab</title>");
const version=(name)=>requireApp(name+"/package.json").version;
const zipVersion=JSON.parse(fs.readFileSync(path.resolve(modules,"fflate/package.json"),"utf8")).version;
assert.equal(version("playwright"),"1.58.2");
assert.equal(version("pdf-lib"),"1.17.1");
assert.equal(zipVersion,"0.8.3");
(async()=>{
  const browser=await chromium.launch({executablePath:chromiumPath,args:["--disable-background-networking"]});
  try {
    const context=await browser.newContext();
    const blocked=[];
    await context.route(/^https?:\/\//,route=>{blocked.push("network attempted");return route.abort();});
    const page=await context.newPage();
    await page.goto(pathToFileURL(html).href);
    assert(await page.evaluate(()=>!!crypto.subtle));
    for(const name of ["pdf-lib/dist/pdf-lib.min.js","fflate/umd/index.js"])
      await page.addScriptTag({content:fs.readFileSync(path.resolve(modules,name),"utf8")});
    await page.addScriptTag({content:probe});
    const fixture=name=>Array.from(fs.readFileSync(path.join(fixtureDir,name)));
    const run=(kind,bytes,selection,confirmed=true)=>page.evaluate(({kind,bytes,selection,confirmed})=>window.runSyntheticOfficeProbe(kind,bytes,selection,confirmed),{kind,bytes,selection,confirmed});
    const select={sheet:"Selected",range:"B2:D32"};
    const receipts={};
    for(const [name,selection] of [["simple.docx",null],["range.xlsx",select]]){
      const r=await run(name,fixture(name),selection);
      assert(r.pdf?.length>0,JSON.stringify(r));
      fs.writeFileSync(path.join(out,name+".pdf"),Buffer.from(r.pdf),{flag:"wx"});
      receipts[name]={sha:r.sha,inspection:r.inspection};
    }
    const mutated=fixture("simple.docx");mutated[0]^=1;
    const cases=[
      ["merged.docx",fixture("merged.docx"),null,true,"merged_table_refused"],
      ["missing-cache.xlsx",fixture("missing-cache.xlsx"),select,true,"missing_formula_cache"],
      ["simple.docx",mutated,null,true,"fixture_refused"],
      ["simple.docx",fixture("simple.docx"),null,false,"simplified_layout_not_confirmed"],
      ["range.xlsx",fixture("range.xlsx"),{sheet:"Exclude",range:"B2:D32"},true,"unsupported_selection"],
      ["range.xlsx",fixture("range.xlsx"),select,false,"simplified_layout_not_confirmed"],
      ["range.xlsx",[],select,true,"fixture_refused"],
    ];
    const refusals=[];
    for(const [name,bytes,selection,confirmed,expected] of cases){
      const r=await run(name,bytes,selection,confirmed);
      assert.deepEqual(r,{refusal:expected});
      refusals.push({name,reason:expected});
    }
    // A real repeat after refusals. Bytes can differ by timestamps; re-open both.
    for(const [name,selection] of [["simple.docx",null],["range.xlsx",select]]){
      const r=await run(name,fixture(name),selection);
      assert(r.pdf?.length>0,JSON.stringify(r));
      fs.writeFileSync(path.join(out,name+".repeat.pdf"),Buffer.from(r.pdf),{flag:"wx"});
    }
    assert.equal(blocked.length,0);
    console.log(JSON.stringify({browser:browser.version(),playwright:version("playwright"),pdfLib:version("pdf-lib"),
      fflate:zipVersion,
      httpRequestsObserved:blocked.length,positive:receipts,refusals,repeatedOutputs:2},null,2));
    await context.close();
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
