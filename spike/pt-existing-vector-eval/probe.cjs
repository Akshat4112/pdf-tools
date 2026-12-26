/* Fixed synthetic existing-vector replacement evaluation (#412); no user input. */
const { strict: assert } = require("node:assert")
const { createHash } = require("node:crypto")
const { createRequire } = require("node:module")
const path = require("node:path")
const { spawnSync } = require("node:child_process")

const argv = process.argv.slice(2)
if (argv.length !== 1) throw Error("Provide only the lock-installed app directory")
const appRequire = createRequire(path.resolve(argv[0], "package.json"))
const { PDFDocument, PDFArray, PDFDict, PDFName, PDFRawStream, PDFRef,
  decodePDFRawStream } = appRequire("pdf-lib")
assert.equal(appRequire("pdf-lib/package.json").version, "1.17.1")

const bytesHash = bytes => createHash("sha256").update(bytes).digest("hex")
const oldStream = "q 1 0 0 rg 20 30 80 50 re f Q\n"
const newStream = "q 0 1 0 rg 70 80 80 50 re f Q\n"
const otherStream = "q 0 0 1 rg 20 30 80 50 re f Q\n"
const text = stream => Buffer.from(decodePDFRawStream(stream).decode()).toString("ascii")
const contentsKey = PDFName.of("Contents")
const resourcesKey = PDFName.of("Resources")
const loadOptions = { throwOnInvalidObject: true, ignoreEncryption: false, updateMetadata: false }
const saveOptions = { useObjectStreams: false, addDefaultPage: false, updateFieldAppearances: false }

async function fixture(kind) {
  const doc = await PDFDocument.create({ updateMetadata: false })
  const a = doc.addPage([200, 180])
  const b = doc.addPage([200, 180])
  const content = kind === "extra-operations" ? oldStream + "q 0 g 2 2 5 5 re f Q\n" : oldStream
  const stream = doc.context.register(doc.context.flateStream(content))
  if (kind === "multiple-streams") {
    const second = doc.context.register(doc.context.flateStream("q Q\n"))
    a.node.set(contentsKey, doc.context.obj([stream, second]))
  } else {
    a.node.set(contentsKey, stream)
  }
  b.node.set(contentsKey, doc.context.register(doc.context.flateStream(otherStream)))
  return doc.save(saveOptions)
}

function inspectKnownRectangle(doc) {
  assert.equal(doc.getPageCount(), 2, "unsupported page count")
  const [a, b] = doc.getPages()
  for (const page of [a,b]) {
    assert.equal(page.getWidth(), 200, "unsupported width")
    assert.equal(page.getHeight(), 180, "unsupported height")
    assert.equal(page.getRotation().angle, 0, "unsupported rotation")
    assert.deepEqual(page.node.keys().map(k => k.toString()).sort(),
      ["/Contents", "/MediaBox", "/Parent", "/Resources", "/Type"], "unsupported page keys")
    const resources = page.node.get(resourcesKey)
    assert(resources instanceof PDFDict && resources.keys().length === 0, "unsupported resources")
  }
  const aRef = a.node.get(contentsKey)
  const bRef = b.node.get(contentsKey)
  assert(aRef instanceof PDFRef && !(aRef instanceof PDFArray), "one referenced stream required")
  assert(bRef instanceof PDFRef && aRef.toString() !== bRef.toString(),
    "distinct stream references required")
  const aStream = doc.context.lookup(aRef)
  const bStream = doc.context.lookup(bRef)
  assert(aStream instanceof PDFRawStream && bStream instanceof PDFRawStream, "raw streams required")
  assert.equal(text(aStream), oldStream, "unsupported content stream")
  assert.equal(text(bStream), otherStream, "unexpected other-page stream")
  return { aRef, before: { pageIndex: 0, kind: "known filled rectangle", x: 20, y: 30,
    width: 80, height: 50, color: [1,0,0] }, after: { pageIndex: 0, kind: "known filled rectangle",
    x:70, y:80,width:80,height:50,color:[0,1,0] } }
}

async function replaceKnownRectangle(input, reviewed) {
  const doc = await PDFDocument.load(input, loadOptions)
  const { aRef, before, after } = inspectKnownRectangle(doc)
  assert.deepEqual(reviewed, { before, after }, "explicit exact reviewed selection required")
  // Replace the exact existing stream at its current ref. No append, extra paint
  // layers, or new page. This is safe only for the deliberately fixed fixture.
  doc.context.assign(aRef, doc.context.flateStream(newStream))
  assert.equal(text(doc.context.lookup(aRef)), newStream)
  return doc.save(saveOptions)
}

// Independent interpreter; only internally generated source and candidate bytes
// are delivered on stdin, never file paths. No external document is accepted.
const independent = String.raw`
import base64, json, sys
from importlib.metadata import version
import pymupdf
payload = json.load(sys.stdin)
source = base64.b64decode(payload["source"], validate=True)
assert version("pymupdf") == "1.26.6"
with pymupdf.open(stream=source, filetype="pdf") as src:
    assert not src.is_repaired and src.page_count == 2
    src1 = src[0]
    assert src1.rect == pymupdf.Rect(0,0,200,180)
    srcref, = src1.get_contents()
    assert src.xref_stream(srcref) == b"q 1 0 0 rg 20 30 80 50 re f Q\n"
    base = src1.get_pixmap()
    assert base.pixel(40,130) == (255,0,0)
    assert base.pixel(80,80) == (255,255,255)
    if "output" not in payload:
        print(json.dumps({"source_preview_confirmed": True, "stream_ref": srcref}))
    else:
        output = base64.b64decode(payload["output"], validate=True)
        with pymupdf.open(stream=output, filetype="pdf") as out:
            assert not out.is_repaired and out.page_count == 2
            assert [(p.rect, p.rotation) for p in src] == [(p.rect, p.rotation) for p in out]
            destref, = out[0].get_contents()
            assert srcref == destref
            # Verify actual saved content: exactly one referenced stream and the
            # old mark is absent; the output is not an overpainted copy.
            assert out.xref_stream(destref) == b"q 0 1 0 rg 70 80 80 50 re f Q\n"
            assert b"1 0 0 rg 20 30 80 50 re f" not in output  # supplementary only
            for xref in range(1, out.xref_length()):
                if out.xref_is_stream(xref):
                    assert b"1 0 0 rg 20 30 80 50 re f" not in out.xref_stream(xref)
            dest = out[0].get_pixmap()
            assert dest.pixel(40,130) == (255,255,255)
            assert dest.pixel(80,80) == (0,255,0)
            for y in range(180):
                for x in range(200):
                    # PDF y up, image y down. Allow one pixel boundary
                    # around either former/new rectangle; compare elsewhere.
                    old = 19 <= x <= 100 and 99 <= y <= 150
                    new = 69 <= x <= 150 and 49 <= y <= 100
                    if not (old or new):
                        assert base.pixel(x,y) == dest.pixel(x,y)
            srcref2, = src[1].get_contents()
            destref2, = out[1].get_contents()
            assert src.xref_stream(srcref2) == out.xref_stream(destref2)
            assert src[1].get_pixmap().samples == out[1].get_pixmap().samples
            print(json.dumps({"same_reference": True, "old_sample_removed": True,
                "new_sample_green": True, "outside_union_pixels_equal": True,
                "unaffected_page_pixels_and_stream_equal": True,
                "old_mark_not_in_saved_decoded_streams": True}))
`

function checkIndependent(source, output) {
  const data = { source: Buffer.from(source).toString("base64") }
  if (output) data.output = Buffer.from(output).toString("base64")
  const r = spawnSync("python3", ["-B", "-c", independent], {
    input: JSON.stringify(data), encoding:"utf8", timeout:10000, maxBuffer:65536
  })
  assert.equal(r.status, 0, r.stderr || String(r.error))
  return JSON.parse(r.stdout)
}

async function run() {
  const source = await fixture("exact")
  const sourceHash = bytesHash(source)
  const { before, after } = inspectKnownRectangle(await PDFDocument.load(source, loadOptions))
  const preview = checkIndependent(source)  // fixed rendered proof, not a user-facing preview
  await assert.rejects(() => replaceKnownRectangle(source, null), /explicit exact reviewed selection required/)
  await assert.rejects(() => replaceKnownRectangle(source, {before, after:{...after, x:0}}),
    /explicit exact reviewed selection required/)
  const output = await replaceKnownRectangle(source, { before, after })
  const readback = checkIndependent(source, output)
  assert.equal(bytesHash(source), sourceHash)
  const rejected = []
  for (const [kind, pattern] of [
    ["extra-operations", /unsupported content stream/],
    ["multiple-streams", /one referenced stream required/],
  ]) {
    const input = await fixture(kind), hash = bytesHash(input)
    await assert.rejects(() => replaceKnownRectangle(input, {before,after}), pattern)
    assert.equal(bytesHash(input), hash)
    rejected.push(kind)
  }
  console.log(JSON.stringify({pdf_lib:"1.17.1", pymupdf:"1.26.6", preview,
    readback, rejected:["no-confirmation","stale-confirmation",...rejected],
    original_sources_unchanged:true, status:"fixed-vector replacement verified; general editing unqualified"},null,2))
}

run().catch(error => { console.error(error); process.exitCode = 1 })
