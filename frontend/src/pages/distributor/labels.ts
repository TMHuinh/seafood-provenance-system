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
export interface LabelDocument { configuration: LabelConfig; snapshot: LabelSnapshot; group: LabelGroup; copies: number }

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
  const size = Math.min(35, width * .5, height * .32, count * .49)
  const module = size / count
  const qrX = (width - size) / 2
  const qrY = height - size - 5.2
  const cells = []
  for (let y = 0; y < qr.size; y++) {
    for (let x = 0; x < qr.size; x++) if (qr.get(y, x)) cells.push({ x: qrX + (x + 4) * module, y: qrY + (y + 4) * module })
  }
  const texts: LabelText[] = []
  const shapes: LabelShape[] = []
  const pad = Math.max(3, Math.min(6, width * .055))
  const usable = width - pad * 2
  let overflow = snapshot.templateVersion !== 1 || !Number.isFinite(width) || !Number.isFinite(height) || module < .38 || size < 20
  function row(value: string, fontSize: number, y: number, ink: LabelText['ink'] = 'ink', bold = false, maxWidth = usable, startX = pad) {
    if (!value) return y
    let line = ''
    const lines: string[] = []
    for (const word of value.normalize('NFC').split(/\s+/)) {
      if (measure(word, fontSize) > maxWidth) overflow = true
      const candidate = line ? line + ' ' + word : word
      if (line && measure(candidate, fontSize) > maxWidth) { lines.push(line); line = word }
      else line = candidate
    }
    if (line) lines.push(line)
    lines.forEach((text, index) => texts.push({ value: text, x: startX, y: y + index * fontSize * 1.18, size: fontSize, ink, bold }))
    return y + lines.length * fontSize * 1.18
  }
  const species = SPECIES_LABELS[source.species] || source.species
  const logoSize = Math.min(6.5, width * .13, height * .095)
  const logo = { x: pad, y: 3.1, size: logoSize }
  const brandX = pad + logoSize + 1.8
  row(snapshot.brandName, Math.min(2.8, width * .052), 5.7, 'brand', true, width - brandX - pad, brandX)

  let y = 14
  const productSize = Math.min(6.1, Math.max(4.2, width * .075))
  y = row(config.commercialName || species || 'Thủy sản', productSize, y, 'brand', true) ?? y
  if (y > 26) overflow = true

  const badgeY = Math.max(20, y + 1)
  const badgeHeight = Math.min(8.2, height * .12)
  shapes.push({ x: pad, y: badgeY, width: usable, height: badgeHeight, fill: config.template === 'classic' ? '#e8f4f1' : '#f2f5f4' })
  row('KHỐI LƯỢNG TỊNH', Math.min(1.75, width * .035), badgeY + badgeHeight * .64, 'muted', true, usable * .55)
  const weightText = kg.format(group.netKg) + ' kg'
  const weightSize = Math.min(3.5, width * .07)
  const weightWidth = measure(weightText, weightSize)
  texts.push({ value: weightText, x: width - pad - weightWidth - 2, y: badgeY + badgeHeight * .7, size: weightSize, ink: 'brand', bold: true })

  y = badgeY + badgeHeight + 2.2
  const detailSize = Math.max(1.8, Math.min(2.25, width * .038))
  const details = [
    'Lô ' + source.lotCode,
    source.origin && 'Nguồn nuôi ' + source.origin,
    source.distributor && 'Phân phối ' + source.distributor,
    [config.showHarvest && source.harvestDate && 'Thu hoạch ' + date(source.harvestDate),
      config.showPackaging && source.packagedDate && 'Đóng gói ' + date(source.packagedDate)].filter(Boolean).join(' · '),
    config.expiry && 'Hạn sử dụng ' + date(config.expiry),
    config.storage && 'Bảo quản ' + config.storage,
  ].filter((value): value is string => Boolean(value))
  for (const detail of details) y = row(detail, detailSize, y, 'ink') ?? y
  if (y > qrY - 1.4) overflow = true
  const caption = Math.min(2.25, width * .043)
  const captionWidth = measure(snapshot.scanText, caption)
  if (captionWidth > usable) overflow = true
  texts.push({ value: snapshot.scanText, x: (width - captionWidth) / 2, y: height - 2.1, size: caption, ink: 'muted' })
  return { width, height, logo, shapes, qr: { x: qrX, y: qrY, module, cells, size }, texts, overflow, classic: config.template === 'classic' }
}

export const labelColors = { ink: '#18343a', muted: '#496168', brand: '#075e57' }
