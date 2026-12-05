import QRCode from 'qrcode'
import type { Species } from '../../types'
import { SPECIES_LABELS } from '../../types'
import { date, kg } from './workspace'

export interface LabelSource {
  traceCode: string; publicUrl: string; lotCode: string; transportCode: string
  species: Species; origin: string; distributor: string; harvestDate: string | null
  packagedDate: string | null; totalKg: number; specification: string
}
export interface LabelConfig {
  commercialName: string; netKg: number; expiry: string; storage: string
  template: 'classic' | 'minimal'; width: number; height: number; showHarvest: boolean; showPackaging: boolean
}
export interface LabelGroup { name: 'STANDARD' | 'REMAINDER'; netKg: number; suggested: number }
export interface LabelSnapshot { source: LabelSource; templateVersion: number; brandName: string; scanText: string; groups: LabelGroup[] }
export interface LabelVersion { id: string; version: number; configuration: LabelConfig; snapshot: LabelSnapshot; created_at: string; actor?: string }
export interface LabelTemplate { configuration: LabelConfig; snapshot: LabelSnapshot; group: LabelGroup }
export interface LabelDocument { template: LabelTemplate; copies: number }

export function browserPrintPlan(copies: readonly number[]) {
  const first = copies[0] ?? 1
  const dialogCopies = copies.every(count => count === first) ? first : 1
  const pagesPerTemplate = dialogCopies > 1 ? copies.map(() => 1) : [...copies]
  return { dialogCopies, pagesPerTemplate, pages: pagesPerTemplate.reduce((sum, count) => sum + count, 0) }
}

export const sizes = [[50, 70], [60, 80], [80, 100], [100, 150]] as const
export const groupName = { STANDARD: 'Bao tiêu chuẩn', REMAINDER: 'Bao khối lượng dư' }
const printedDate = new Intl.DateTimeFormat('vi-VN', {
  day: '2-digit', month: '2-digit', year: 'numeric', timeZone: 'Asia/Ho_Chi_Minh',
})

export function fromSpecification(specification: string) {
  const matches = [...specification.matchAll(/(?<![\d.,])(\d+(?:[,.]\d{1,3})?)\s*(kg|g)\b/gi)]
  if (matches.length !== 1 || /[–—-]|\d\s*[x×]/i.test(specification)) return 0
  const [_, number, unit] = matches[0]!
  const weight = Number(number?.replace(',', '.')) / (unit?.toLowerCase() === 'g' ? 1000 : 1)
  return Math.round(weight * 1000) / 1000 === weight ? weight : 0
}

export function groups(total: number, perPackage: number): LabelGroup[] {
  const grams = Math.round(total * 1000)
  const unit = Math.round(perPackage * 1000)
  if (!unit || unit < 0 || unit > grams) return []
  const remainder = grams % unit
  return [
    { name: 'STANDARD', netKg: perPackage, suggested: Math.floor(grams / unit) },
    ...(remainder ? [{ name: 'REMAINDER' as const, netKg: remainder / 1000, suggested: 1 }] : []),
  ]
}

export function defaults(source: LabelSource): LabelConfig {
  return { commercialName: '', netKg: fromSpecification(source.specification), expiry: '', storage: '',
    template: 'classic', width: 60, height: 80, showHarvest: true, showPackaging: true }
}

export interface LabelText { value: string; x: number; y: number; size: number; ink: keyof typeof labelColors; bold?: boolean }
export type LabelShape = { x: number; y: number; fill: string } & (
  { width: number; height: number } | { d: string; scale: number }
)
export const brandLogoUrl = '/logo.png'
export interface LabelArt {
  width: number; height: number; logo: { x: number; y: number; size: number }; shapes: LabelShape[]
  texts: LabelText[]; qr: { x: number; y: number; module: number; cells: { x: number; y: number }[]; size: number }
  overflow: boolean; classic: boolean
}
type Measure = (s: string, mm: number, bold?: boolean) => number
export function labelArt(config: LabelConfig, snapshot: LabelSnapshot, group: LabelGroup, measure: Measure): LabelArt {
  const art = makeLabelArt(config, snapshot, group, measure, config.template === 'classic')
  // ponytail: retain the compact artwork for dense labels until a print-safe layout can reflow every design.
  return art.overflow && config.template === 'classic' ? makeLabelArt(config, snapshot, group, measure, false) : art
}

function makeLabelArt(config: LabelConfig, snapshot: LabelSnapshot, group: LabelGroup, measure: Measure, branded: boolean): LabelArt {
  const { width, height } = config
  const { source } = snapshot
  const qr = QRCode.create(source.publicUrl, { errorCorrectionLevel: 'M' }).modules
  const count = qr.size + 8
  const compactQrSize = Math.min(45, width * .45, height * .32)
  const size = branded
    ? Math.min(compactQrSize, Math.max(count * .38, Math.min(45, width * .385, height * .31)))
    : compactQrSize
  const module = size / count
  const sideQr = width >= 50 && height >= 70
  const pad = Math.max(3.2, Math.min(6, width * .055))
  const usable = width - pad * 2
  const qrX = sideQr ? width - pad - size : (width - size) / 2
  const qrY = branded ? height * .47 : height - size - (sideQr ? 8 : 5.4)
  const cells = []
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) cells.push({ x: qrX + (x + 4) * module, y: qrY + (y + 4) * module })
  }
  const texts: LabelText[] = []
  const shapes: LabelShape[] = []
  let overflow = snapshot.templateVersion !== 1 || !Number.isFinite(width) || !Number.isFinite(height) || module < .38
  function row(value: string, fontSize: number, y: number, ink: LabelText['ink'] = 'ink', bold = false, maxWidth = usable, startX = pad, center = false) {
    if (!value) return y
    let line = ''
    const lines: string[] = []
    const words = value.normalize('NFC').split(/\s+/)
    for (const [wordIndex, word] of words.entries()) {
      // Lot identifiers and organization names can contain an unbroken UUID or URL segment.
      // Wrap those at measured glyph boundaries so real distributor data stays printable.
      let parts = [word]
      if (measure(word, fontSize, bold) > maxWidth) {
        parts = word.match(/[^-_.]+[-_.]?/gu) || []
        parts = parts.flatMap(value => {
          if (measure(value, fontSize, bold) <= maxWidth) return [value]
          const chunks: string[] = []
          let chunk = ''
          for (const char of Array.from(value)) {
            if (chunk && measure(chunk + char, fontSize, bold) > maxWidth) { chunks.push(chunk); chunk = char }
            else chunk += char
          }
          if (chunk) chunks.push(chunk)
          return chunks
        })
        if (parts.some(value => measure(value, fontSize, bold) > maxWidth)) overflow = true
      }
      for (const [partIndex, part] of parts.entries()) {
        const separator = wordIndex > 0 && partIndex === 0 ? ' ' : ''
        const candidate = line ? line + separator + part : part
        if (line && measure(candidate, fontSize, bold) > maxWidth) { lines.push(line); line = part }
        else line = candidate
      }
    }
    if (line) lines.push(line)
    lines.forEach((text, index) => texts.push({ value: text, x: center ? (width - measure(text, fontSize, bold)) / 2 : startX,
      y: y + index * fontSize * 1.18, size: fontSize, ink, bold }))
    return y + lines.length * fontSize * 1.18
  }
  const species = SPECIES_LABELS[source.species] || source.species
  const logoSize = branded ? Math.min(11, width * .135, height * .115) : Math.min(8.5, width * .14, height * .095)
  const logo = { x: branded ? width * .087 : pad, y: 2.5, size: logoSize }
  const brandX = logo.x + logoSize + 1.8
  if (branded) shapes.push(...brandArtwork(width, height))
  else if (config.template === 'classic') {
    shapes.push({ x: 0, y: 0, width, height: 12.4, fill: '#f0f8f7' })
    shapes.push({ x: 0, y: 12.4, width, height: .7, fill: '#0d9488' })
  }
  const brand = branded ? snapshot.brandName.toLocaleUpperCase('vi') : snapshot.brandName
  const brandEnd = row(brand, Math.min(branded ? 3.8 : 3.2, width * .052), branded ? 7.3 : 6.2,
    branded ? 'white' : 'brand', true, width - brandX - pad, brandX)
  if (branded) {
    const subTitle = row('Truy xuất nguồn gốc', Math.min(2.65, width * .044), Math.max(brandEnd, 11.1), 'light', false, width - brandX - pad, brandX)
    if (subTitle > height * .235) overflow = true
  }

  const productSize = Math.min(branded ? 7.1 : 6.6, Math.max(4.1, width * .086))
  const title = config.commercialName || species || 'Thủy sản'
  const productEnd = row(branded && !config.commercialName ? title.toLocaleUpperCase('vi') : title,
    productSize, branded ? height * .285 : 19, 'ink', true, usable, pad, branded)
  const badgeY = branded ? Math.max(height * .316, productEnd - productSize * .9 + 1.2) : Math.max(25, productEnd + 1.4)
  const badgeHeight = branded ? Math.min(14, height * .115) : 12
  if (badgeY + badgeHeight > qrY - 1) overflow = true
  if (branded) {
    const r = Math.min(2.6, badgeHeight / 3)
    shapes.push({ x: pad, y: badgeY, scale: 1, fill: '#dcf2ef',
      d: `M${r} 0H${usable - r}Q${usable} 0 ${usable} ${r}V${badgeHeight - r}Q${usable} ${badgeHeight} ${usable - r} ${badgeHeight}H${r}Q0 ${badgeHeight} 0 ${badgeHeight - r}V${r}Q0 0 ${r} 0Z` })
  } else {
    shapes.push({ x: pad, y: badgeY, width: usable, height: badgeHeight, fill: config.template === 'classic' ? '#e8f5f2' : '#f2f5f4' })
  }
  const weightText = kg.format(group.netKg) + ' kg'
  const weightSize = branded ? Math.min(7.35, width * .09, (usable * .43) / measure(weightText, 1, true)) : Math.min(4.4, Math.max(3.7, width * .074))
  const weightWidth = measure(weightText, weightSize, true)
  row(branded ? 'Khối lượng tịnh' : 'KHỐI LƯỢNG TỊNH', Math.min(branded ? 3.25 : 2.6, width * .038), badgeY + (branded ? badgeHeight * .65 : 4),
    branded ? 'ink' : 'muted', true, usable * .54, pad + (branded ? 3 : 1.2))
  texts.push({ value: weightText, x: width - pad - weightWidth - (branded ? 3 : 1.2),
    y: badgeY + (branded ? badgeHeight * .73 : 9.4), size: weightSize, ink: 'brand', bold: true })

  const detailsY = badgeY + badgeHeight + (branded ? height * .053 : 2.2)
  const detailSize = Math.max(2, Math.min(branded ? 3.25 : 3.2, width * (branded ? .037 : .034)))
  const detailWidth = sideQr ? Math.max(18, qrX - pad - (branded ? 1.4 : 3)) : usable
  const formatDate = (value: string) => branded && Number.isFinite(Date.parse(value)) ? printedDate.format(new Date(value)) : date(value)
  const details: { value: string; ink: LabelText['ink']; bold: boolean }[] = [
    { value: 'Mã lô: ' + source.lotCode, ink: branded ? 'ink' : 'brand', bold: true },
    ...(source.origin ? [{ value: 'Nguồn nuôi: ' + source.origin, ink: 'ink' as const, bold: false }] : []),
    ...(source.distributor ? [{ value: 'Phân phối: ' + source.distributor, ink: 'ink' as const, bold: false }] : []),
    ...(config.showHarvest && source.harvestDate ? [{ value: 'Thu hoạch: ' + formatDate(source.harvestDate), ink: 'ink' as const, bold: false }] : []),
    ...(config.showPackaging && source.packagedDate ? [{ value: 'Đóng gói: ' + formatDate(source.packagedDate), ink: 'ink' as const, bold: false }] : []),
    ...(config.expiry ? [{ value: 'Hạn sử dụng: ' + formatDate(config.expiry), ink: 'brand' as const, bold: true }] : []),
    ...(config.storage ? [{ value: 'Bảo quản: ' + config.storage, ink: 'ink' as const, bold: false }] : []),
  ]
  function placeDetails(size: number, gap = 0) {
    return details.reduce((y, detail) => row(detail.value, size, y, detail.ink, detail.bold, detailWidth, pad) + gap, detailsY)
  }
  const detailStart = texts.length
  let y = placeDetails(detailSize, branded ? Math.min(1.7, height * .016) : 0)
  if (branded) {
    const caption = Math.min(3.1, width * .043)
    const captionY = height * .845
    const detailEnd = captionY - caption * .45
    if (y > detailEnd) {
      texts.length = detailStart
      y = placeDetails(detailSize)
    }
    if (y > detailEnd && detailSize > 2) {
      texts.length = detailStart
      y = placeDetails(Math.max(2, detailSize * .88))
    }
    const defaultScanText = snapshot.scanText === 'Quét QR để xem nguồn gốc'
    const end = row(defaultScanText ? 'Quét QR để xem' : snapshot.scanText, caption, captionY, 'ink', false, width * .51, pad, true)
    if (defaultScanText) row('nguồn gốc sản phẩm', caption, end + .3, 'ink', false, width * .51, pad, true)
    if (y > detailEnd || qrY + size > captionY - caption || end > height * .932) overflow = true
    return { width, height, logo, shapes, qr: { x: qrX, y: qrY, module, cells, size }, texts, overflow, classic: false }
  }
  if (!sideQr && y > qrY - 1.4) overflow = true
  if (sideQr && y > height - 4) overflow = true
  const caption = Math.min(2.4, width * .044)
  const captionWidth = measure(snapshot.scanText, caption)
  if (captionWidth > usable) overflow = true
  texts.push({ value: snapshot.scanText, x: sideQr && captionWidth <= size ? qrX + (size - captionWidth) / 2 : (width - captionWidth) / 2, y: height - 2.1, size: caption, ink: 'muted' })
  return { width, height, logo, shapes, qr: { x: qrX, y: qrY, module, cells, size }, texts, overflow, classic: config.template === 'classic' }
}

function brandArtwork(w: number, h: number): LabelShape[] {
  const path = (d: string, fill: string, x = 0, y = 0, scale = 1): LabelShape => ({ d, fill, x, y, scale })
  const seaLife = Math.min(w, h * .86) / 80
  return [
    path(`M0 0H${w}V${h * .174}C${w * .69} ${h * .107} ${w * .40} ${h * .253} 0 ${h * .170}Z`, '#00777e'),
    path(`M0 ${h * .144}C${w * .38} ${h * .244} ${w * .71} ${h * .085} ${w} ${h * .148}V${h * .184}C${w * .66} ${h * .096} ${w * .43} ${h * .255} 0 ${h * .172}Z`, '#39c4c3'),
    path(`M${w * .35} ${h * .183}C${w * .62} ${h * .144} ${w * .81} ${h * .082} ${w} ${h * .127}V${h * .144}C${w * .78} ${h * .09} ${w * .61} ${h * .166} ${w * .35} ${h * .183}Z`, '#f6fffe'),
    path(`M0 ${h * .901}C${w * .36} ${h * .99} ${w * .66} ${h * .993} ${w} ${h * .91}V${h}H0Z`, '#41c9c5'),
    path(`M0 ${h * .959}C${w * .2} ${h * .996} ${w * .25} ${h * .906} ${w * .51} ${h * .97}C${w * .72} ${h * 1.016} ${w * .87} ${h * .93} ${w} ${h * .95}V${h}H0Z`, '#13a9ad'),
    path(`M${w * .30} ${h}C${w * .63} ${h * .99} ${w * .82} ${h * .946} ${w} ${h * .962}V${h}Z`, '#007880'),
    path('M2 9C0 2 8 1 14 3C17 2 12 0 7 0C14 -1 19 2 15 5C12 7 7 5 6 8C6 10 10 9 12 8C11 13 5 11 4 10L1 12L0 9Z M7 7C10 7 14 7 15 5C14 8 11 8 7 7Z M5 9C9 10 10 12 9 14C9 12 7 11 5 9Z', '#73d9d2', w * .074, h * .833, seaLife),
    path('M3 5C4 2 9 2 10 5C13 5 13 3 11 1C16 2 14 6 11 7C12 8 14 7 15 7L14 9L11 9L14 11L13 12L10 10C8 12 5 12 4 10L1 12L0 11L3 9L0 9L0 7L3 7C0 6 -1 3 3 1C1 3 1 5 3 5Z', '#00a29e', w * .786, h * .831, seaLife * .83),
  ]
}

export const labelColors = { ink: '#142b37', muted: '#526874', brand: '#08766f', white: '#ffffff', light: '#e6f8f7' }
