import assert from 'node:assert/strict'
import { readFile } from 'node:fs/promises'
import { fileURLToPath } from 'node:url'
import test from 'node:test'
import ts from 'typescript'

const moduleUrl = source => `data:text/javascript;base64,${Buffer.from(source).toString('base64')}`
const transpile = source => ts.transpileModule(source, {
  compilerOptions: { target: ts.ScriptTarget.ES2022, module: ts.ModuleKind.ESNext },
}).outputText
const fontFiles = [
  'BeVietnamPro-Regular.ttf',
  'BeVietnamPro-Bold.ttf',
]
const fontPath = name => new URL(`../src/assets/fonts/${name}`, import.meta.url)
const fontData = name => moduleUrl(`export default ${JSON.stringify(fontPath(name).href)}`)
const typeModule = moduleUrl(`export const SPECIES_LABELS={SHRIMP:'Tôm sú',CRAB:'Cua biển'};`)
const workspaceModule = moduleUrl(`export const date=value=>value==='2026-12-02'?'02/12/2026':value; export const kg={format:value=>String(value).replace('.',',')};`)
const labelsSource = await readFile(new URL('../src/pages/distributor/labels.ts', import.meta.url), 'utf8')
const labelsCode = transpile(labelsSource)
  .replace(/from ['"]qrcode['"]/g, `from ${JSON.stringify(import.meta.resolve('qrcode'))}`)
  .replace(/from ['"]\.\.\/\.\.\/types['"]/g, `from ${JSON.stringify(typeModule)}`)
  .replace(/from ['"]\.\/workspace['"]/g, `from ${JSON.stringify(workspaceModule)}`)
const labels = await import(moduleUrl(labelsCode))
const QRCode = (await import(import.meta.resolve('qrcode'))).default
const printSource = await readFile(new URL('../src/pages/distributor/labels-print.ts', import.meta.url), 'utf8')
let printCode = transpile(printSource)
  .replace(/from ['"]pdf-lib['"]/g, `from ${JSON.stringify(import.meta.resolve('pdf-lib'))}`)
  .replace(/from ['"]@pdf-lib\/fontkit['"]/g, `from ${JSON.stringify(import.meta.resolve('@pdf-lib/fontkit'))}`)
  .replace(/from ['"]\.\/labels['"]/g, `from ${JSON.stringify(moduleUrl(labelsCode))}`)
for (const name of fontFiles) {
  const escaped = name.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
  printCode = printCode.replace(new RegExp(`from ['"]\\.\\.\\/\\.\\.\\/assets\\/fonts\\/${escaped}\\?url['"]`), `from ${JSON.stringify(fontData(name))}`)
}
const print = await import(moduleUrl(printCode))
const androidSource = await readFile(new URL('../src/pages/distributor/android-documents.ts', import.meta.url), 'utf8')
const { androidPdfLimit, saveAndroidDocument } = await import(moduleUrl(transpile(androidSource)
  .replace(/from ['"]@capacitor\/core['"]/g, `from ${JSON.stringify(import.meta.resolve('@capacitor/core'))}`)))

const source = {
  traceCode: 'QR-2026-0123456789', publicUrl: 'https://seafood.example/trace/QR-2026-0123456789',
  lotCode: 'TSX-2026-0001', transportCode: 'VC-2026-04', species: 'SHRIMP',
  origin: 'Đầm tôm Cà Mau', distributor: 'Công ty Hải sản Việt', harvestDate: '2026-12-02',
  packagedDate: '2026-12-02', totalKg: 125, specification: '500 g',
}
const group = { name: 'STANDARD', netKg: 0.5, suggested: 250 }
const snapshot = {
  source, templateVersion: 1, brandName: 'Thủy sản Xanh', scanText: 'Quét QR để xem nguồn gốc',
  groups: [group],
}
const config = (width, height) => ({
  commercialName: 'Tôm sú tươi sống', netKg: 0.5, expiry: '2027-12-02',
  storage: 'Bảo quản lạnh từ 0–4 °C', template: 'classic', width, height,
  showHarvest: true, showPackaging: true,
})

test('a full 50-design, 5000-copy label PDF fits the Android bridge limit', async (t) => {
  const documents = Array.from({ length: 50 }, (_, index) => ({
    copies: 100,
    template: { configuration: config(210, 297), group, snapshot: {
      ...snapshot, source: { ...source, lotCode: `TSX-${index}`, publicUrl: `https://trace.seafood.example/trace/12345678-abcd-4321-abcd-${String(index).padStart(12, '0')}` },
    } },
  }))
  const previousFetch = globalThis.fetch
  globalThis.fetch = async input => new Response(await readFile(String(input) === '/logo.png'
    ? new URL('../public/logo.png', import.meta.url)
    : fileURLToPath(String(input))))
  try {
    const pdf = await print.labelPdf(documents, await print.prepareLabels(documents), 'all-copies')
    const { PDFDocument } = await import('pdf-lib')
    assert.equal((await PDFDocument.load(pdf)).getPageCount(), 5000)
    assert.ok(pdf.length < androidPdfLimit, `${pdf.length} bytes exceeds Android bridge limit`)
    t.diagnostic(`5000 pages, ${pdf.length} bytes`)
    const name = 'nhan-thuy-san-xanh.pdf'
    await assert.rejects(saveAndroidDocument(new Blob([], { type: 'application/pdf' }), name), /không hợp lệ/)
    const oversized = new Blob([new Uint8Array(androidPdfLimit + 1)], { type: 'application/pdf' })
    await assert.rejects(saveAndroidDocument(oversized, name), /8 MiB/)
  } finally { globalThis.fetch = previousFetch }
})

test('new labels use the weight per package from the shipment specification', () => {
  const shipment = { ...source, totalKg: 200, specification: 'Túi 2 kg' }
  const configuration = labels.defaults(shipment)
  assert.equal(configuration.netKg, 2)
  assert.deepEqual(labels.groups(shipment.totalKg, configuration.netKg), [
    { name: 'STANDARD', netKg: 2, suggested: 100 },
  ])
})

const fontkit = (await import(import.meta.resolve('@pdf-lib/fontkit'))).default
const charset = names => names.flatMap(name => [...fontkit.create(Buffer.from(requireFont(name))).characterSet])
function requireFont(name) {
  return fontBytes.get(name)
}
const fontBytes = new Map(await Promise.all(fontFiles.map(async name => [name, await readFile(fontPath(name))])))
const allFontChars = new Set(charset(fontFiles.slice(0, 1)))
const boldFontChars = new Set(charset(fontFiles.slice(1)))
const pt = 72 / 25.4
const { createCanvas } = await import('@napi-rs/canvas')
const { default: jsQR } = await import('jsqr')
const pdfjs = await import('pdfjs-dist/legacy/build/pdf.mjs')
const renderScale = 3

async function rasterize(bytes, pageNumber) {
  const pdf = await pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 }).promise
  const page = await pdf.getPage(pageNumber)
  const viewport = page.getViewport({ scale: renderScale })
  const canvas = createCanvas(Math.ceil(viewport.width), Math.ceil(viewport.height))
  const context = canvas.getContext('2d')
  await page.render({ canvasContext: context, viewport }).promise
  const image = context.getImageData(0, 0, canvas.width, canvas.height)
  await pdf.cleanup()
  return { width: canvas.width, height: canvas.height, image }
}

function assertTextPixels(raster, art, fonts) {
  for (const line of art.texts) {
    const font = fonts[line.bold ? 1 : 0]
    const left = Math.max(0, Math.floor(line.x * pt * renderScale - 2))
    const right = Math.min(raster.width, Math.ceil((line.x + font.widthOfTextAtSize(line.value, line.size)) * pt * renderScale + 2))
    const top = Math.max(0, Math.floor((line.y - line.size * 1.5) * pt * renderScale))
    const bottom = Math.min(raster.height, Math.ceil((line.y + line.size * .35) * pt * renderScale))
    let darkPixels = 0
    for (let y = top; y < bottom; y++) {
      for (let x = left; x < right; x++) {
        const offset = (y * raster.width + x) * 4
        const [r, g, b, a] = raster.image.data.subarray(offset, offset + 4)
        if (a > 0 && r < 130 && g < 150 && b < 160) darkPixels++
      }
    }
    assert.ok(darkPixels > 0, `raster PDF has visible glyph pixels for: ${line.value}`)
  }
}

function assertQrDecodes(raster, expectedUrl) {
  const decoded = jsQR(raster.image.data, raster.width, raster.height, { inversionAttempts: 'attemptBoth' })
  assert.equal(decoded?.data, expectedUrl, 'QR decodes from the rasterized PDF page')
}

test('full Be Vietnam Pro TTF fonts cover Vietnamese and all label glyphs', () => {
  const required = 'Thủy sản Xanh ≈ · Tôm sú tươi sống KHỐI LƯỢNG TỊNH 12,5 kg Nguồn nuôi Đầm tôm Cà Mau Quét QR để xem nguồn gốc Bảo quản lạnh từ 0–4 °C'
  for (const char of required) {
    if (char === ' ') continue
    assert.ok(allFontChars.has(char.codePointAt(0)), `regular font missing ${char}`)
    assert.ok(boldFontChars.has(char.codePointAt(0)), `bold font missing ${char}`)
  }
  assert.equal(allFontChars.has('≈'.codePointAt(0)), true)
})

test('single and batch PDFs rasterize with visible Vietnamese text and scannable vector QR at every size', async () => {
  const dimensions = labels.sizes
  const documents = dimensions.map(([width, height], index) => {
    const compact = index === 0
    const labelSnapshot = compact ? { ...snapshot, source: { ...source, origin: '', distributor: '' } } : snapshot
    const labelConfig = config(width, height)
    if (compact) Object.assign(labelConfig, { showHarvest: false, showPackaging: false, expiry: '', storage: '' })
    return { template: { configuration: labelConfig, snapshot: labelSnapshot, group }, copies: 1 }
  })
  const previousFetch = globalThis.fetch
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.startsWith('file:')) return new Response(await readFile(fileURLToPath(url)))
    if (url === '/logo.png' || url.endsWith('/logo.png')) return new Response(await readFile(new URL('../public/logo.png', import.meta.url)))
    return previousFetch(input)
  }
  try {
    for (const [index, document] of documents.entries()) {
      const prepared = await print.prepareLabels([document])
      const art = prepared.art[0]
      assert.equal(art.overflow, false, `${art.width}x${art.height} mm sample should fit`)
      if (art.width === 80) {
        assert.ok(art.shapes.some(shape => 'd' in shape), '80 mm classic labels use the vector artwork')
        assert.ok(art.texts.some(line => line.value === 'Truy xuất nguồn gốc'))
        assert.ok(art.texts.every(line => line.y < art.qr.y || line.y - line.size > art.qr.y + art.qr.size ||
          line.x + prepared.fonts[line.bold ? 1 : 0].widthOfTextAtSize(line.value, line.size) <= art.qr.x),
        'label text leaves the QR and quiet zone clear')
      }
      assert.equal(art.texts.some(line => line.value.includes('≈')), false)
      assert.ok(art.texts.some(line => line.value.toLocaleUpperCase('vi').includes('KHỐI LƯỢNG TỊNH')))
      assert.ok(art.texts.some(line => line.value.includes('Tôm sú tươi sống')))
      assert.ok(art.qr.module >= 0.38, `${art.width} mm QR modules stay large enough for print`)
      const logoRight = art.logo.x + art.logo.size
      const brand = art.texts.find(line => line.value.toLocaleLowerCase('vi') === snapshot.brandName.toLocaleLowerCase('vi'))
      assert.ok(brand && logoRight < brand.x, 'logo does not overlap the brand name')

      const bytes = await print.labelPdf([document], prepared)
      const { PDFDocument } = await import('pdf-lib')
      const pdf = await PDFDocument.load(bytes)
      assert.equal(pdf.getPageCount(), 1, `${art.width} × ${art.height} single-label PDF`)
      const size = pdf.getPages()[0].getSize()
      assert.ok(Math.abs(size.width - dimensions[index][0] * pt) < 0.1)
      assert.ok(Math.abs(size.height - dimensions[index][1] * pt) < 0.1)
      const raster = await rasterize(bytes, 1)
      assertTextPixels(raster, art, prepared.fonts)
      assertQrDecodes(raster, document.template.snapshot.source.publicUrl)
      assert.ok(Buffer.from(bytes).toString('latin1').includes('/Subtype /Image'), 'PDF embeds the official logo image')
      const pdfTask = pdfjs.getDocument({ data: new Uint8Array(bytes), verbosity: 0 })
      const pdfPage = await pdfTask.promise
      const operatorList = await (await pdfPage.getPage(1)).getOperatorList()
      const paintedImages = operatorList.fnArray.filter(fn => fn === pdfjs.OPS.paintImageXObject || fn === pdfjs.OPS.paintInlineImageXObject)
      assert.equal(paintedImages.length, 1, 'the official logo is one image; the QR remains vector paths')
      await pdfTask.destroy()
    }
    const mixed = documents.map((document, index) => ({ ...document, copies: [100, 1, 3, 2][index] }))
    const compact = await print.labelPdf(mixed, await print.prepareLabels(mixed))
    const { PDFDocument } = await import('pdf-lib')
    assert.equal((await PDFDocument.load(compact)).getPageCount(), 4)
    const hundred = mixed.slice(0, 1)
    const single = await print.labelPdf(hundred, await print.prepareLabels(hundred))
    assert.equal((await PDFDocument.load(single)).getPageCount(), 1)
    const full = await print.labelPdf(hundred, await print.prepareLabels(hundred), 'all-copies')
    assert.equal((await PDFDocument.load(full)).getPageCount(), 100)
    mixed[0].copies = 2
    const batchPrepared = await print.prepareLabels(mixed)
    const matrix = QRCode.create(source.publicUrl, { errorCorrectionLevel: 'M' }).modules
    const expectedCells = []
    for (let y = 0; y < matrix.size; y++) {
      for (let x = 0; x < matrix.size; x++) {
        if (matrix.get(y, x)) expectedCells.push({ x: batchPrepared.art[0].qr.x + (x + 4) * batchPrepared.art[0].qr.module,
          y: batchPrepared.art[0].qr.y + (y + 4) * batchPrepared.art[0].qr.module })
      }
    }
    assert.deepEqual(batchPrepared.art[0].qr.cells, expectedCells, 'vector modules match the full QR encoder matrix')
    const bytes = await print.labelPdf(mixed, batchPrepared, 'all-copies')
    const pdf = await PDFDocument.load(bytes)
    const pages = pdf.getPages()
    const templateIndices = mixed.flatMap((doc, index) => Array(doc.copies).fill(index))
    assert.equal(pages.length, 8, 'full PDF preserves different counts for each template')
    const expected = templateIndices.map(index => dimensions[index])
    pages.forEach((page, index) => {
      const size = page.getSize()
      assert.ok(Math.abs(size.width - expected[index][0] * pt) < 0.1)
      assert.ok(Math.abs(size.height - expected[index][1] * pt) < 0.1)
    })
    const raw = Buffer.from(bytes).toString('latin1')
    assert.ok(raw.includes('/Subtype /Image'), 'the official logo is embedded in batch PDFs')
    for (let index = 0; index < pages.length; index++) {
      const templateIndex = templateIndices[index]
      const art = batchPrepared.art[templateIndex]
      const raster = await rasterize(bytes, index + 1)
      assertTextPixels(raster, art, batchPrepared.fonts)
      assertQrDecodes(raster, documents[templateIndex].template.snapshot.source.publicUrl)
    }
  } finally { globalThis.fetch = previousFetch }
})

test('real distributor UUID lot codes wrap and render at every supported label size', async () => {
  const realisticSnapshot = {
    ...snapshot,
    source: {
      ...source,
      lotCode: 'LO-9043DD85-E9A9-4C77-B572-58B41A3AA325',
      publicUrl: 'https://seafood.example/trace/VC-87BA4F77-1B6D-49F0-AC90-14D0B2F2F17A',
      origin: 'Cơ sở nuôi tôm E2E tại Cà Mau',
      distributor: 'Test organization DISTRIBUTOR',
    },
  }
  const previousFetch = globalThis.fetch
  globalThis.fetch = async input => {
    const url = String(input)
    if (url.startsWith('file:')) return new Response(await readFile(fileURLToPath(url)))
    if (url === '/logo.png' || url.endsWith('/logo.png')) return new Response(await readFile(new URL('../public/logo.png', import.meta.url)))
    return previousFetch(input)
  }
  try {
    for (const [width, height] of labels.sizes) {
      const configuration = config(width, height)
      if (width === 50) Object.assign(configuration, { expiry: '', storage: '', showHarvest: false, showPackaging: false })
      if (width === 100) configuration.commercialName = 'Tôm sú E2E qua trình duyệt'
      const document = { template: { configuration, snapshot: realisticSnapshot, group }, copies: 1 }
      const prepared = await print.prepareLabels([document])
      assert.equal(prepared.art[0].overflow, false, `${width} × ${height} mm supports an unbroken lot UUID and Vietnamese source details`)
      assert.ok(prepared.art[0].qr.module >= .38)
      const bytes = await print.labelPdf([document], prepared)
      const raster = await rasterize(bytes, 1)
      assertTextPixels(raster, prepared.art[0], prepared.fonts)
      assertQrDecodes(raster, realisticSnapshot.source.publicUrl)
    }
  } finally { globalThis.fetch = previousFetch }
})

test('browser print emits the same art and preserves counts for uniform and mixed queues', async () => {
  const documents = [{ template: { configuration: config(80, 100), snapshot, group }, copies: 100 }]
  const previousFetch = globalThis.fetch
  globalThis.fetch = async input => new Response(await readFile(fileURLToPath(String(input))))
  const created = []
  const makeElement = (name, ns = '') => ({
    name, ns, attrs: {}, children: [], textContent: '',
    setAttribute(key, value) { this.attrs[key] = String(value) },
    append(child) { this.children.push(child) },
    cloneNode() {
      const copy = makeElement(name, ns)
      copy.className = this.className
      copy.attrs = { ...this.attrs }
      copy.textContent = this.textContent
      copy.children = this.children.map(child => child.cloneNode())
      return copy
    },
  })
  const printDocument = {
    head: { append() {} },
    body: { append(node) { this.children.push(node) }, children: [] },
    fonts: { load: async () => [] },
    createElement: name => makeElement(name),
    createElementNS: (ns, name) => makeElement(name, ns),
  }
  const view = { addEventListener(_, listener) { this.afterPrint = listener }, focus() {}, print() { this.printed = true } }
  const frame = { title: '', style: { cssText: '' }, contentDocument: printDocument, contentWindow: view, remove() { this.removed = true } }
  const oldDocument = globalThis.document
  const oldLocation = globalThis.location
  globalThis.document = { body: { append(node) { created.push(node) } }, createElement: () => frame }
  globalThis.location = { href: 'https://seafood.example/labels' }
  try {
    const prepared = await print.prepareLabels(documents)
    await print.printLabels(documents, prepared)
    assert.equal(view.printed, true)
    assert.equal(printDocument.body.children.length, 1)
    const section = printDocument.body.children[0]
    const svg = section.children[0]
    const text = svg.children.find(child => child.name === 'text')
    assert.equal(text.textContent, prepared.art[0].texts[0].value)
    assert.ok(svg.children.some(child => child.name === 'image'), 'official brand logo image is included')
    const brandLine = prepared.art[0].texts.find(line => line.value.toLocaleLowerCase('vi') === snapshot.brandName.toLocaleLowerCase('vi'))
    const brandText = svg.children.find(child => child.name === 'text' && child.textContent === brandLine.value)
    const logo = svg.children.find(child => child.name === 'image')
    assert.equal(Number(brandText.attrs.x), brandLine.x)
    assert.equal(logo.attrs.href, 'https://seafood.example/logo.png')
    assert.equal(Number(logo.attrs.x), prepared.art[0].logo.x)
    assert.equal(Number(logo.attrs.width), prepared.art[0].logo.size)
    assert.ok(prepared.art[0].logo.x + prepared.art[0].logo.size < brandLine.x, 'printed logo leaves clear space before the brand name')
    const qr = svg.children.at(-1)
    const expectedPath = prepared.art[0].qr.cells.map(({ x, y }) => `M${x} ${y}h${prepared.art[0].qr.module}v${prepared.art[0].qr.module}h-${prepared.art[0].qr.module}z`).join(' ')
    assert.equal(qr.name, 'path')
    assert.equal(qr.attrs.d, expectedPath, 'print vector uses the same QR matrix as PDF and preview')
    view.afterPrint()
    assert.equal(frame.removed, true, 'afterprint only cleans up the frame')
    const other = { template: { configuration: config(100, 150), snapshot: {
      ...snapshot, source: { ...source, lotCode: 'LO-02', publicUrl: 'https://seafood.example/trace/lot-02' },
    }, group }, copies: 100 }
    const uniform = [documents[0], other]
    assert.equal(labels.browserPrintPlan([100, 100]).dialogCopies, 100)
    printDocument.body.children.length = 0
    await print.printLabels(uniform, await print.prepareLabels(uniform))
    assert.equal(printDocument.body.children.length, 2)
    const mixed = [{ ...documents[0], copies: 3 }, { ...other, copies: 2 }]
    assert.equal(labels.browserPrintPlan([3, 2]).dialogCopies, 1)
    printDocument.body.children.length = 0
    await print.printLabels(mixed, await print.prepareLabels(mixed))
    assert.deepEqual(printDocument.body.children.map(node => node.className), ['label0', 'label0', 'label0', 'label1', 'label1'])
  } finally {
    globalThis.fetch = previousFetch
    globalThis.document = oldDocument
    globalThis.location = oldLocation
  }
})
