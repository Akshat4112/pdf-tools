/** Synthetic-only PT-SP-005 prototype; not a shipped or supported tool. */
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdir, readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { createCanvas, GlobalFonts } from "@napi-rs/canvas";
import fontkit from "@pdf-lib/fontkit";
import { PDFDocument, TextRenderingMode, beginText, endText, popGraphicsState,
  pushGraphicsState, setFontAndSize, setTextMatrix, setTextRenderingMode, showText } from "pdf-lib";
import { getDocument } from "pdfjs-dist/legacy/build/pdf.mjs";
import { createWorker, OEM, PSM } from "tesseract.js";

const scale = 2;
const maxPixels = 1_250_000;
const maxPages = 2;
const pageSize = [500, 340];
const languages = {
  eng: ["Quarterly revenue reached 125 euros.", "Search this synthetic invoice."],
  deu: ["Fünf größere Geräte kosten 125 Euro.", "Grüße aus München und Köln."],
};
const documents = {
  eng: [languages.eng, ["Annual expenses total 156 euros.", "Search this synthetic receipt."]],
  deu: [languages.deu, ["Die Straße führt über die Brücke.", "Zwölf Bücher kosten 156 Euro."]],
};
const local = (p) => fileURLToPath(new URL(p, import.meta.url));
const fontSource = await readFile(local("../../app/src/assets/overlayFont.ts"), "utf8");
const fontBytes = Buffer.from(fontSource.match(/BASE64 = '([^']+)'/)[1], "base64");
assert(GlobalFonts.register(fontBytes, "OCR Probe"));
await mkdir(local("./out/"), { recursive: true, mode: 0o700 });
const maxRss = () => process.resourceUsage().maxRSS;
const rssBefore = maxRss();
const report = { stage: "synthetic Node feasibility only", node: process.version,
  maxPages, maxPixels, scale, maxRssBeforeOcrKiB: rssBefore, cases: [] };

function boundedShape(width, height) {
  const w = Math.ceil(width), h = Math.ceil(height);
  assert(Number.isSafeInteger(w) && w > 0 && Number.isSafeInteger(h) && h > 0 &&
    w <= Math.floor(maxPixels / h), "raster beyond probe pixel budget");
  return [w, h];
}
assert.throws(() => boundedShape(2000, 1000), /pixel budget/);
const digest = (bytes) => createHash("sha256").update(bytes).digest("hex");
const normalized = (s) => s.normalize("NFC").trim().replace(/\s+/gu, " ");

function editDistance(a, b) {
  const lhs = [...a], rhs = [...b];
  let prior = rhs.map((_, i) => i + 1);
  prior.unshift(0);
  for (let i = 0; i < lhs.length; i++) {
    const row = [i + 1];
    for (let j = 0; j < rhs.length; j++) {
      row.push(Math.min(prior[j + 1] + 1, row[j] + 1, prior[j] + Number(lhs[i] !== rhs[j])));
    }
    prior = row;
  }
  return prior.at(-1);
}

async function fixture(pages) {
  const doc = await PDFDocument.create();
  for (const lines of pages) {
    const page = doc.addPage(pageSize);
    const canvas = createCanvas(...boundedShape(...pageSize.map((d) => d * scale)));
    const ctx = canvas.getContext("2d");
    ctx.fillStyle = "white";
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = "black";
    ctx.font = "34px OCR Probe";
    lines.forEach((line, i) => ctx.fillText(line, 72, 142 + i * 82));
    const png = await doc.embedPng(canvas.toBuffer("image/png"));
    page.drawImage(png, { x: 0, y: 0, width: pageSize[0], height: pageSize[1] });
    canvas.width = canvas.height = 1;
  }
  return Buffer.from(await doc.save());
}

async function render(bytes, visit) {
  const task = getDocument({ data: new Uint8Array(bytes), isEvalSupported: false,
    useSystemFonts: false, useWorkerFetch: false });
  try {
    const pdf = await task.promise;
    assert(pdf.numPages <= maxPages, "PDF beyond probe page budget");
    for (let i = 1; i <= pdf.numPages; i++) {
      const page = await pdf.getPage(i);
      assert.equal(page.rotate, 0, "rotation not in probe scope");
      assert.deepEqual(page.view, [0, 0, ...pageSize], "nonstandard boxes not in probe scope");
      const viewport = page.getViewport({ scale });
      const canvas = createCanvas(...boundedShape(viewport.width, viewport.height));
      try {
        await page.render({ canvas, canvasContext: canvas.getContext("2d"), viewport }).promise;
        await visit(canvas, page, i - 1);
      } finally {
        page.cleanup();
        canvas.width = canvas.height = 1;
      }
    }
  } finally {
    await task.destroy();
  }
}

function addWord(page, font, fontName, glyphs, word, height) {
  const { x0, x1, y0, y1 } = word.bbox;
  assert([x0, x1, y0, y1].every(Number.isFinite) && x0 >= 0 && y0 >= 0 &&
    x1 > x0 && y1 > y0 && x1 <= page.getWidth() * scale && y1 <= height);
  const text = word.text.normalize("NFC");
  assert([...text].every((ch) => glyphs.has(ch.codePointAt(0))), "OCR output exceeds scoped font");
  const size = (y1 - y0) / scale;
  const width = font.widthOfTextAtSize(text, size);
  assert(width > 0);
  page.pushOperators(pushGraphicsState(), beginText(), setFontAndSize(fontName, size),
    setTextRenderingMode(TextRenderingMode.Invisible),
    setTextMatrix((x1 - x0) / (scale * width), 0, 0, 1, x0 / scale, (height - y1) / scale),
    showText(font.encodeText(text)), endText(), popGraphicsState());
}

for (const [lang, pages] of Object.entries(documents)) {
  const started = performance.now();
  const input = await fixture(pages);
  const doc = await PDFDocument.load(input);
  doc.registerFontkit(fontkit);
  const font = await doc.embedFont(fontBytes, { subset: true });
  const glyphs = new Set(font.getCharacterSet());
  const expectedWords = [], originalPngDigests = [];
  // Install dependencies in advance; execution only reads pinned local models and never caches them.
  const langPath = local(`./node_modules/@tesseract.js-data/${lang}/4.0.0_best_int`);
  let worker;
  try {
    worker = await createWorker(lang, OEM.LSTM_ONLY, { langPath, cacheMethod: "none" });
    await worker.setParameters({ tessedit_pageseg_mode: PSM.SINGLE_BLOCK, user_defined_dpi: "144" });
    await render(input, async (canvas, pdfPage, index) => {
      assert.equal((await pdfPage.getTextContent()).items.length, 0, "fixture must be image-only");
      const png = canvas.toBuffer("image/png");
      originalPngDigests.push(digest(png));
      const { data } = await worker.recognize(png, {}, { blocks: true });
      const expected = normalized(pages[index].join(" "));
      const recognized = normalized(data.text);
      const edits = editDistance(expected, recognized);
      const words = data.blocks.flatMap((b) => b.paragraphs.flatMap((p) => p.lines.flatMap((l) => l.words)));
      assert.equal(edits, 0, `${lang} OCR mismatch: ${recognized}`);
      assert.equal(normalized(words.map((w) => w.text).join(" ")), expected);
      expectedWords.push(words);
      const page = doc.getPage(index);
      const fontName = page.node.newFontDictionary(font.name, font.ref);
      for (const word of words) addWord(page, font, fontName, glyphs, word, canvas.height);
      report.cases.push({ lang, page: index + 1, expectedCharacters: [...expected].length, edits,
        pixels: canvas.width * canvas.height, rasterRgbaBytes: canvas.width * canvas.height * 4 });
    });
  } finally {
    if (worker) await worker.terminate();
  }

  const output = Buffer.from(await doc.save());
  await writeFile(local(`./out/${lang}-source.pdf`), input, { mode: 0o600 });
  await writeFile(local(`./out/${lang}-searchable.pdf`), output, { mode: 0o600 });
  await render(output, async (canvas, page, index) => {
    assert.equal(digest(canvas.toBuffer("image/png")), originalPngDigests[index], "PDF.js visible render changed");
    const { items } = await page.getTextContent();
    assert.equal(normalized(items.map((i) => i.str).join(" ")), normalized(pages[index].join(" ")));
  });
  for (let n = 1; n <= pages.length; n++) {
    const raster = (variant) => execFileSync("pdftoppm", [
      "-r", "144", "-f", String(n), "-l", String(n), "-singlefile",
      local(`./out/${lang}-${variant}.pdf`),
    ], { maxBuffer: 4 * maxPixels });
    assert.equal(digest(raster("source")), digest(raster("searchable")), "Poppler visible render changed");
    report.cases.find((c) => c.lang === lang && c.page === n).popplerRasterIdentical = true;
  }
  const bbox = execFileSync("pdftotext", ["-bbox", local(`./out/${lang}-searchable.pdf`), "-"], { encoding: "utf8" });
  const bboxPages = [...bbox.matchAll(/<page\b[^>]*>([\s\S]*?)<\/page>/g)];
  assert.equal(bboxPages.length, pages.length);
  for (const [index, [, xml]] of bboxPages.entries()) {
    const found = [...xml.matchAll(/<word xMin="([^"]+)" yMin="([^"]+)" xMax="([^"]+)" yMax="([^"]+)">([^<]+)<\/word>/g)];
    assert.equal(found.length, expectedWords[index].length);
    let maxDeltaPt = 0;
    for (const [j, [, x0, y0, x1, y1, value]] of found.entries()) {
      const word = expectedWords[index][j];
      assert.equal(value.normalize("NFC"), word.text.normalize("NFC"));
      const deltas = [
        Math.abs(Number(x0) - word.bbox.x0 / scale),
        Math.abs(Number(x1) - word.bbox.x1 / scale),
        Math.abs((Number(y0) + Number(y1)) / 2 - (word.bbox.y0 + word.bbox.y1) / (2 * scale)),
      ];
      maxDeltaPt = Math.max(maxDeltaPt, ...deltas);
    }
    assert(maxDeltaPt <= 3, `independent PDF word alignment off by ${maxDeltaPt.toFixed(2)} pt`);
    Object.assign(report.cases.find((c) => c.lang === lang && c.page === index + 1), {
      pdfJsPngIdentical: true, popplerWords: found.length, maxWordAlignmentDeltaPt: +maxDeltaPt.toFixed(3),
    });
  }
  console.log(`${lang}: ${pages.length} pages passed in ${Math.round(performance.now() - started)} ms`);
}
report.maxRssKiB = maxRss();
report.maxRssIncreaseAbovePreOcrHighWaterKiB = report.maxRssKiB - rssBefore;
await writeFile(local("./out/report.json"), JSON.stringify(report, null, 2) + "\n", { mode: 0o600 });
console.log(JSON.stringify(report, null, 2));
