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

export interface LabelText { value: string; x: number; y: number; size: number; ink: 'ink' | 'muted' | 'brand'; bold?: boolean }
export interface LabelShape { x: number; y: number; width: number; height: number; fill: string }
export const brandLogoUrl = '/logo.png'
export interface LabelArt {
  width: number; height: number; logo: { x: number; y: number; size: number }; shapes: LabelShape[]
  texts: LabelText[]; qr: { x: number; y: number; module: number; cells: { x: number; y: number }[]; size: number }
  overflow: boolean; classic: boolean
}
export function labelArt(config: LabelConfig, snapshot: LabelSnapshot, group: LabelGroup, measure: (s: string, mm: number, bold?: boolean) => number): LabelArt {
  const { width, height } = config
  const { source } = snapshot
  const qr = QRCode.create(source.publicUrl, { errorCorrectionLevel: 'M' }).modules
  const count = qr.size + 8
  const size = Math.min(45, width * .45, height * .32)
  const module = size / count
  const sideQr = width >= 50 && height >= 70
  const pad = Math.max(3.2, Math.min(6, width * .055))
  const usable = width - pad * 2
  const qrX = sideQr ? width - pad - size : (width - size) / 2
  const qrY = height - size - (sideQr ? 8 : 5.4)
  const cells = []
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) cells.push({ x: qrX + (x + 4) * module, y: qrY + (y + 4) * module })
  }
  const texts: LabelText[] = []
  const shapes: LabelShape[] = []
  let overflow = snapshot.templateVersion !== 1 || !Number.isFinite(width) || !Number.isFinite(height) || module < .38
  function row(value: string, fontSize: number, y: number, ink: LabelText['ink'] = 'ink', bold = false, maxWidth = usable, startX = pad) {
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
    lines.forEach((text, index) => texts.push({ value: text, x: startX, y: y + index * fontSize * 1.18, size: fontSize, ink, bold }))
    return y + lines.length * fontSize * 1.18
  }
  const species = SPECIES_LABELS[source.species] || source.species
  const logoSize = Math.min(8.5, width * .14, height * .095)
  const logo = { x: pad, y: 2.5, size: logoSize }
  const brandX = pad + logoSize + 1.8
  if (config.template === 'classic') {
    shapes.push({ x: 0, y: 0, width, height: 12.4, fill: '#f0f8f7' })
    shapes.push({ x: 0, y: 12.4, width, height: .7, fill: '#0d9488' })
  }
  row(snapshot.brandName, Math.min(3.2, width * .052), 6.2, 'brand', true, width - brandX - pad, brandX)

  const productSize = Math.min(6.6, Math.max(4.1, width * .082))
  const productEnd = row(config.commercialName || species || 'Thủy sản', productSize, 19, 'ink', true)
  const badgeY = Math.max(25, productEnd + 1.4)
  const badgeHeight = 12
  if (badgeY + badgeHeight > qrY - 1) overflow = true
  shapes.push({ x: pad, y: badgeY, width: usable, height: badgeHeight, fill: config.template === 'classic' ? '#e8f5f2' : '#f2f5f4' })
  row('KHỐI LƯỢNG TỊNH', Math.min(2.6, width * .036), badgeY + 4, 'muted', true, usable * .58, pad + 1.2)
  const weightText = kg.format(group.netKg) + ' kg'
  const weightSize = Math.min(4.4, Math.max(3.7, width * .074))
  const weightWidth = measure(weightText, weightSize, true)
  texts.push({ value: weightText, x: width - pad - weightWidth - 1.2, y: badgeY + 9.4, size: weightSize, ink: 'brand', bold: true })

  let y = badgeY + badgeHeight + 2.2
  const detailSize = Math.max(2, Math.min(3.2, width * .034))
  const detailWidth = sideQr ? Math.max(18, qrX - pad - 3) : usable
  const details: { value: string; ink: LabelText['ink']; bold: boolean }[] = [
    { value: 'Mã lô: ' + source.lotCode, ink: 'brand', bold: true },
    ...(source.origin ? [{ value: 'Nguồn nuôi: ' + source.origin, ink: 'ink' as const, bold: false }] : []),
    ...(source.distributor ? [{ value: 'Phân phối: ' + source.distributor, ink: 'ink' as const, bold: false }] : []),
    ...(config.showHarvest && source.harvestDate ? [{ value: 'Thu hoạch: ' + date(source.harvestDate), ink: 'ink' as const, bold: false }] : []),
    ...(config.showPackaging && source.packagedDate ? [{ value: 'Đóng gói: ' + date(source.packagedDate), ink: 'ink' as const, bold: false }] : []),
    ...(config.expiry ? [{ value: 'Hạn sử dụng: ' + date(config.expiry), ink: 'brand' as const, bold: true }] : []),
    ...(config.storage ? [{ value: 'Bảo quản: ' + config.storage, ink: 'ink' as const, bold: false }] : []),
  ]
  for (const detail of details) y = row(detail.value, detailSize, y, detail.ink, detail.bold, detailWidth, pad) ?? y
  if (!sideQr && y > qrY - 1.4) overflow = true
  if (sideQr && y > height - 4) overflow = true
  const caption = Math.min(2.4, width * .044)
  const captionWidth = measure(snapshot.scanText, caption)
  if (captionWidth > usable) overflow = true
  texts.push({ value: snapshot.scanText, x: sideQr && captionWidth <= size ? qrX + (size - captionWidth) / 2 : (width - captionWidth) / 2, y: height - 2.1, size: caption, ink: 'muted' })
  return { width, height, logo, shapes, qr: { x: qrX, y: qrY, module, cells, size }, texts, overflow, classic: config.template === 'classic' }
}

export const labelColors = { ink: '#17313c', muted: '#526874', brand: '#08766f' }
