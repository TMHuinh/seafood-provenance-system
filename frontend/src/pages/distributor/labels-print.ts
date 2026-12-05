import { PDFDocument, rgb, type PDFFont } from 'pdf-lib'
import fontkit from '@pdf-lib/fontkit'
import regularFont from '../../assets/fonts/BeVietnamPro-Regular.ttf?url'
import boldFont from '../../assets/fonts/BeVietnamPro-Bold.ttf?url'
import { brandLogoUrl, browserPrintPlan, labelArt, labelColors, type LabelArt, type LabelDocument } from './labels'

const pt = 72 / 25.4
const fontUrls = [regularFont, boldFont]
let fontData: Promise<ArrayBuffer[]> | undefined
function loadFonts() {
  fontData ??= Promise.all(fontUrls.map(async url => {
    const response = await fetch(url)
    if (!response.ok) throw new Error('Không tải được phông chữ nhãn.')
    return response.arrayBuffer()
  })).catch(error => { fontData = undefined; throw error })
  return fontData
}

function fontRuns(text: string, fonts: PDFFont[], supported: Set<number>[], bold = false) {
  const runs: { font: PDFFont; text: string }[] = []
  for (const char of text) {
    const codePoint = char.codePointAt(0)!
    const preferred = bold ? 1 : 0
    const index = supported[preferred]?.has(codePoint) ? preferred : supported.findIndex(chars => chars.has(codePoint))
    const font = fonts[index]
    if (!font) throw new Error('Một ký tự trên nhãn chưa được phông chữ hỗ trợ: ' + char)
    const last = runs.at(-1)
    if (last?.font === font) last.text += char
    else runs.push({ font, text: char })
  }
  return runs
}

const pdfColor = (hex: string) => rgb(...([1, 3, 5].map(i => parseInt(hex.slice(i, i + 2), 16) / 255) as [number, number, number]))
const qrPath = ({ qr }: LabelArt) => qr.cells.map(({ x, y }) =>
  `M${x} ${y}h${qr.module}v${qr.module}h-${qr.module}z`).join(' ')
async function logoBytes() {
  const response = await fetch(brandLogoUrl)
  if (!response.ok) throw new Error('Không tải được logo thương hiệu.')
  return new Uint8Array(await response.arrayBuffer())
}

export async function prepareLabels(documents: LabelDocument[]) {
  const fontsData = await loadFonts()
  const source = await PDFDocument.create()
  source.registerFontkit(fontkit)
  // Full TTF files avoid missing/empty glyph mappings seen with the split WOFF2 subsets.
  const fonts = await Promise.all(fontsData.map(data => source.embedFont(data, { subset: false })))
  const supported = fonts.map(font => new Set(font.getCharacterSet()))
  const art = documents.map(({ template }) => {
    const output = labelArt(template.configuration, template.snapshot, template.group, (text, mm, bold) =>
      fontRuns(text, fonts, supported, bold).reduce((sum, run) => sum + run.font.widthOfTextAtSize(run.text, mm), 0))
    if (output.overflow) throw new Error(`Nội dung hoặc mã QR vượt vùng in (${template.configuration.width} × ${template.configuration.height} mm). Hãy rút gọn nội dung hoặc chọn khổ lớn hơn.`)
    return output
  })
  return { source, supported, fonts, art }
}

export async function labelPdf(documents: LabelDocument[], prepared: Awaited<ReturnType<typeof prepareLabels>>, mode: 'templates' | 'all-copies' = 'templates') {
  const { source, fonts, supported, art } = prepared
  source.setTitle('Nhãn sản phẩm Thủy sản Xanh')
  source.setCreator('Thủy sản Xanh')
  const logo = await source.embedPng(await logoBytes())
  for (const design of art) {
    const page = source.addPage([design.width * pt, design.height * pt])
    if (design.classic) page.drawRectangle({ x: 0, y: (design.height - 1.3) * pt, width: design.width * pt, height: 1.3 * pt, color: pdfColor('#08766b') })
    for (const shape of design.shapes) {
      if ('d' in shape) page.drawSvgPath(shape.d, {
        x: shape.x * pt, y: (design.height - shape.y) * pt, scale: shape.scale * pt, color: pdfColor(shape.fill),
      })
      else page.drawRectangle({ x: shape.x * pt, y: (design.height - shape.y - shape.height) * pt,
        width: shape.width * pt, height: shape.height * pt, color: pdfColor(shape.fill) })
    }
    page.drawImage(logo, { x: design.logo.x * pt, y: (design.height - design.logo.y - design.logo.size) * pt,
      width: design.logo.size * pt, height: design.logo.size * pt })
    for (const line of design.texts) {
      let x = line.x * pt
      const size = line.size * pt
      for (const run of fontRuns(line.value, fonts, supported, line.bold)) {
        page.drawText(run.text, { x, y: (design.height - line.y) * pt, size, font: run.font, color: pdfColor(labelColors[line.ink]) })
        x += run.font.widthOfTextAtSize(run.text, size)
      }
    }
    const { qr } = design
    page.drawRectangle({ x: qr.x * pt, y: (design.height - qr.y - qr.size) * pt,
      width: qr.size * pt, height: qr.size * pt, color: rgb(1, 1, 1) })
    page.drawSvgPath(qrPath(design), { x: 0, y: design.height * pt, scale: pt, color: rgb(.04, .04, .04) })
  }
  if (mode === 'templates' || documents.every(doc => doc.copies === 1)) return source.save()
  const result = await PDFDocument.create()
  result.setTitle('Nhãn sản phẩm Thủy sản Xanh')
  const embedded = await result.embedPdf(await source.save(), documents.map((_, index) => index))
  documents.forEach((doc, index) => {
    const design = embedded[index]!
    for (let copy = 0; copy < doc.copies; copy++) {
      result.addPage([design.width, design.height]).drawPage(design)
    }
  })
  return result.save()
}

export function downloadPdf(bytes: Uint8Array) {
  const url = URL.createObjectURL(new Blob([new Uint8Array(bytes)], { type: 'application/pdf' }))
  const link = document.createElement('a')
  link.href = url; link.download = 'nhan-thuy-san-xanh.pdf'; link.click()
  setTimeout(() => URL.revokeObjectURL(url), 30000)
}

export async function printLabels(documents: LabelDocument[], prepared: Awaited<ReturnType<typeof prepareLabels>>) {
  const { art } = prepared
  const { pagesPerTemplate } = browserPrintPlan(documents.map(item => item.copies))
  const frame = document.createElement('iframe')
  frame.title = 'Bản in nhãn sản phẩm'
  frame.style.cssText = 'position:fixed;width:1px;height:1px;border:0;left:-9999px;bottom:0'
  document.body.append(frame)
  const doc = frame.contentDocument
  const view = frame.contentWindow
  if (!doc || !view) { frame.remove(); throw new Error('Không mở được bản in.') }
  const style = doc.createElement('style')
  const face = fontUrls.map((url, index) => `@font-face{font-family:Label${index};font-weight:${index === 1 ? 700 : 400};src:url("${new URL(url, location.href).href}") format("truetype")}`).join('')
  style.textContent = face + 'html,body{margin:0;padding:0}svg{display:block}text{font-family:Label0,sans-serif}text[font-weight="700"]{font-family:Label1,sans-serif;font-weight:700}section{break-after:page}section:last-child{break-after:auto}'
    + art.map((design, index) => `@page label${index}{size:${design.width}mm ${design.height}mm;margin:0}.label${index}{page:label${index};width:${design.width}mm;height:${design.height}mm;overflow:hidden}`).join('')
  doc.head.append(style)
  const ns = 'http://www.w3.org/2000/svg'
  function element(name: string, attrs: Record<string, string | number>) {
    const el = doc!.createElementNS(ns, name)
    for (const [key, value] of Object.entries(attrs)) el.setAttribute(key, String(value))
    return el
  }
  art.forEach((design, index) => {
    const section = doc.createElement('section')
    section.className = 'label' + index
    const svg = element('svg', { width: '100%', height: '100%', viewBox: `0 0 ${design.width} ${design.height}` })
    if (design.classic) svg.append(element('rect', { x: 0, y: 0, width: '100%', height: 1.3, fill: '#08766b' }))
    for (const shape of design.shapes) {
      svg.append('d' in shape
        ? element('path', { d: shape.d, fill: shape.fill, transform: `translate(${shape.x} ${shape.y}) scale(${shape.scale})` })
        : element('rect', { x: shape.x, y: shape.y, width: shape.width, height: shape.height, fill: shape.fill }))
    }
    svg.append(element('image', { href: new URL(brandLogoUrl, location.href).href,
      x: design.logo.x, y: design.logo.y, width: design.logo.size, height: design.logo.size, preserveAspectRatio: 'xMidYMid meet' }))
    for (const line of design.texts) {
      const text = element('text', { x: line.x, y: line.y, 'font-size': line.size,
        'font-weight': line.bold ? 700 : 400, fill: labelColors[line.ink] })
      text.textContent = line.value
      svg.append(text)
    }
    const { qr } = design
    svg.append(element('rect', { x: qr.x, y: qr.y, width: qr.size, height: qr.size, fill: '#fff' }))
    svg.append(element('path', { d: qrPath(design), fill: '#111', 'shape-rendering': 'crispEdges' }))
    section.append(svg)
    for (let copy = 1; copy < pagesPerTemplate[index]!; copy++) doc.body.append(section.cloneNode(true))
    doc.body.append(section)
  })
  try {
    await Promise.all(fontUrls.map((_, index) => doc.fonts.load(`${index === 1 ? '700' : '400'} 12px Label${index}`)))
    view.addEventListener('afterprint', () => frame.remove(), { once: true })
    view.focus()
    view.print()
  } catch (error) { frame.remove(); throw error }
}
