// Self-authored local fixture only. Bound to loopback; no upload or remote service.
import { readFile } from "node:fs/promises";
import { createServer } from "node:http";
import { resolve } from "node:path";
import { pathToFileURL } from "node:url";
import { createRequire } from "node:module";
import { createHash } from "node:crypto";
import assert from "node:assert/strict";
const [, , moduleDir, fixtureDir, chunk = "16384"] = process.argv;
const chunkSize = Number(chunk);
assert([16384, 65536].includes(chunkSize));
const pdfjs = await import(pathToFileURL(resolve(moduleDir, "pdfjs-dist/legacy/build/pdf.mjs")).href);
const require = createRequire(pathToFileURL(resolve(moduleDir, "..", "package.json")));
const { createCanvas } = require("@napi-rs/canvas");
assert.equal(pdfjs.version, "6.4.299");
const expected = {ordinary:"abefef793c5bfea97c00e5f2256b8ee5c8f6a2a5f0c48642469d1ed8c6afb3bd", linear:"86004215243e399ee91fc702bb19d2c37b9233d749e8538f49ad798a0f025942"};
const results = [];
for (const kind of ["ordinary", "linear"]) {
  const data = await readFile(resolve(fixtureDir, "multi-" + kind + ".pdf"));
  assert(data.length < 2 * 1024 * 1024);
  assert.equal(createHash("sha256").update(data).digest("hex"), expected[kind], "Not the frozen synthetic fixture");
  const transfers = [];
  const server = createServer((req, res) => {
    if (req.method !== "GET" || req.url !== "/fixture.pdf") {
      res.writeHead(404).end();
      return;
    }
    const match = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || "");
    const start = match ? Number(match[1]) : 0;
    const end = match ? Number(match[2]) + 1 : data.length;
    if (start >= end || end > data.length || (req.headers.range && !match)) {
      res.writeHead(416, {"Content-Range": "bytes */" + data.length}).end();
      return;
    }
    const status = match ? 206 : 200;
    const log = {status, start, endExclusive: end, bytesWritten: 0};
    transfers.push(log);
    const headers = {"Content-Type": "application/pdf", "Content-Length": end-start, "Accept-Ranges": "bytes", "Cache-Control":"no-store"};
    if (match) headers["Content-Range"] = "bytes " + start + "-" + (end-1) + "/" + data.length;
    res.writeHead(status, headers);
    if (match) {
      res.end(data.subarray(start, end));
      log.bytesWritten = end-start;
    } else {
      // Send headers promptly and drip initial 200 body. Range-capable PDF.js
      // cancels streaming after examining those headers; account queued bytes.
      res.flushHeaders();
      let offset = start;
      const timer = setInterval(() => {
        if (offset >= end) { clearInterval(timer); res.end(); return; }
        const next = Math.min(offset + 4096, end);
        if (!res.destroyed) {
          res.write(data.subarray(offset, next));
          log.bytesWritten += next-offset;
          offset = next;
        }
      }, 20);
      res.on("close", () => clearInterval(timer));
    }
  });
  await new Promise((ok, fail) => { server.once("error", fail); server.listen(0,"127.0.0.1",ok); });
  let task;
  try {
    task = pdfjs.getDocument({url: "http://127.0.0.1:" + server.address().port + "/fixture.pdf",
      disableAutoFetch: true, disableStream: true, disableRange: false, rangeChunkSize: chunkSize,
      standardFontDataUrl: resolve(moduleDir,"pdfjs-dist/standard_fonts") + "/"});
    const pdf = await task.promise;
    assert.equal(pdf.numPages,32);
    const page = await pdf.getPage(1);
    const text = (await page.getTextContent()).items.map(x=>x.str).join(" ");
    assert.equal(text, "Self-authored page 1");
    const viewport = page.getViewport({scale:1});
    const c = createCanvas(viewport.width,viewport.height);
    const ctx = c.getContext("2d");
    await page.render({canvasContext:ctx,viewport}).promise;
    const renderSha = createHash("sha256").update(ctx.getImageData(0,0,c.width,c.height).data).digest("hex");
    const firstPageTransfers=JSON.parse(JSON.stringify(transfers));
    const total = firstPageTransfers.reduce((sum,t)=>sum+t.bytesWritten,0);
    assert(firstPageTransfers.some(t=>t.status===206));
    results.push({kind,pdfjs:pdfjs.version,fileBytes:data.length,chunkSize,firstPageRenderSha:renderSha,textMatched:true,serverQueuedBytesThroughPageOneRender:total,transfers:firstPageTransfers});
  } finally {
    try { if (task) await task.destroy(); } finally {
      server.closeAllConnections();
      await new Promise(ok=>server.close(ok));
    }
  }
}
assert.equal(results[0].firstPageRenderSha, results[1].firstPageRenderSha);
console.log(JSON.stringify(results,null,2));
