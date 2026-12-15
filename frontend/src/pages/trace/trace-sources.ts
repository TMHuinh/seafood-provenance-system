import type { PublicTrace } from '../../types/trace'

export type TraceReference = {
  section: 'origin' | 'lot-title' | 'journal' | 'journey' | 'packaging-title' | 'verification'
  label: string
  text: string
  sourceKeys?: string[]
  sectionSummary?: true
  target?: 'harvest-receipt'
}

export function traceSourceId(key: string | undefined) {
  return key ? `source-${key}` : undefined
}

export function traceReceiptId(key: string | undefined) {
  return key ? `harvest-receipt-${key}` : undefined
}

export function traceSourceAnchor(source: TraceReference) {
  if (source.section === 'lot-title' || source.section === 'verification') return 'harvest'
  if (source.target === 'harvest-receipt') return traceReceiptId(source.sourceKeys?.[0]) ?? 'harvest'
  return source.section
}

export function traceSourceTarget(
  trace: PublicTrace,
  source: TraceReference,
): { id: string; log?: PublicTrace['logs'][number] } | undefined {
  const { section, sourceKeys } = source
  if (section === 'origin' || section === 'lot-title' || section === 'verification') return { id: traceSourceAnchor(source) }
  if (source.sectionSummary) {
    const keys = Object.values(trace.summaryKeys?.[source.label] ?? {})
    if (sourceKeys?.every(key => keys.includes(key))) {
      return { id: section === 'journal' ? 'care' : section }
    }
    return
  }
  if (!sourceKeys?.length) return

  if (section === 'journal') {
    const log = trace.logs.find(item =>
      sourceKeys.every(key => item.sourceKey === key || item.history?.versions.some(version => version.sourceKey === key)),
    )
    const id = traceSourceId(sourceKeys[0])
    if (log && id) return { id, log }
  } else if (section === 'journey') {
    const trip = trace.transports.find(item =>
      sourceKeys.every(key => item.sourceKey === key || item.events.some(event => event.sourceKey === key)),
    )
    if (source.target === 'harvest-receipt') {
      const id = traceReceiptId(trip?.sourceKey)
      if (id && sourceKeys.every(key => key === trip?.sourceKey)) return { id }
      return
    }
    const id = traceSourceId(sourceKeys[0])
    if (trip && id) return { id }
  } else {
    const item = trace.packaging?.find(row => sourceKeys.every(key => row.sourceKey === key))
    const id = traceSourceId(item?.sourceKey)
    if (id) return { id }
  }
}
