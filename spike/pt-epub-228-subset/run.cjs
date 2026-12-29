/* Browser fixture-only execution; no server or remote requests. */
const assert=require("node:assert/strict"), fs=require("node:fs"), path=require("node:path");
const {pathToFileURL}=require("node:url"),{createRequire}=require("node:module");
const [modules,fixtureDir,outDir,chromiumPath]=process.argv.slice(2);
const requireApp=createRequire(path.resolve(modules,"../package.json"));
const {chromium}=requireApp("playwright");
const version=name=>requireApp(name+"/package.json").version;
const zipVersion=JSON.parse(fs.readFileSync(path.resolve(modules,"fflate/package.json"),"utf8")).version;
assert.equal(version("playwright"),"1.58.2");assert.equal(version("pdf-lib"),"1.17.1");assert.equal(zipVersion,"0.8.3");
const out=path.resolve(outDir);fs.mkdirSync(out,{recursive:false});
const html=path.join(out,"blank.html");fs.writeFileSync(html,"<!doctype html><title>Synthetic EPUB lab</title>");
const fixture=name=>Array.from(fs.readFileSync(path.join(fixtureDir,name)));
(async()=>{
  const browser=await chromium.launch({executablePath:chromiumPath,args:["--disable-background-networking"]});
  try{
    const context=await browser.newContext(),blocked=[];
    await context.route(/^https?:\/\//,route=>{blocked.push("network attempted");return route.abort();});
    const page=await context.newPage();await page.goto(pathToFileURL(html).href);
    assert(await page.evaluate(()=>!!crypto.subtle));
    for(const name of ["pdf-lib/dist/pdf-lib.min.js","fflate/umd/index.js"])
      await page.addScriptTag({content:fs.readFileSync(path.resolve(modules,name),"utf8")});
    await page.addScriptTag({content:fs.readFileSync(path.join(__dirname,"probe.cjs"),"utf8")});
    const run=(kind,input,confirmed=true)=>page.evaluate(({kind,input,confirmed})=>window.runSyntheticEpub(kind,input,confirmed),{kind,input,confirmed});
    const positive=await run("original.epub",fixture("original.epub"));
    assert(positive.pdf?.length>0,JSON.stringify(positive));
    fs.writeFileSync(path.join(out,"result.pdf"),Buffer.from(positive.pdf),{flag:"wx"});
    const changed=fixture("original.epub");changed[0]^=1;
    const cases=[
      ["scripted-marker.epub",fixture("scripted-marker.epub"),true,"scripted_metadata_refused"],
      ["remote-marker.epub",fixture("remote-marker.epub"),true,"remote_metadata_refused"],
      ["fixed-layout-marker.epub",fixture("fixed-layout-marker.epub"),true,"fixed_layout_refused"],
      ["encryption-marker.epub",fixture("encryption-marker.epub"),true,"encryption_metadata_refused"],
      ["original.epub",changed,true,"fixture_refused"],
      ["original.epub",[],true,"fixture_refused"],
      ["original.epub",fixture("original.epub"),false,"simplified_layout_not_confirmed"],
    ];
    const refusals=[];
    for(const [name,input,confirmed,expected] of cases){
      const result=await run(name,input,confirmed);assert.deepEqual(result,{refusal:expected});
      refusals.push({name,reason:expected});
    }
    const repeat=await run("original.epub",fixture("original.epub"));
    assert(repeat.pdf?.length>0,JSON.stringify(repeat));
    fs.writeFileSync(path.join(out,"repeat.pdf"),Buffer.from(repeat.pdf),{flag:"wx"});
    assert.equal(blocked.length,0);
    console.log(JSON.stringify({browser:browser.version(),playwright:version("playwright"),pdfLib:version("pdf-lib"),fflate:zipVersion,
      httpRequestsObserved:blocked.length,positive:{sha:positive.sha,inspection:positive.inspection},refusals,repeatedOutputs:1},null,2));
    await context.close();
  }finally{await browser.close();}
})().catch(err=>{console.error(err);process.exitCode=1;});
