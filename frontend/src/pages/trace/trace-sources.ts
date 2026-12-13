import type { PublicTrace } from '../../types/trace'

export type TraceReference = {
  section: 'origin' | 'lot-title' | 'journal' | 'journey' | 'packaging-title' | 'verification'
  label: string
  text: string
  sourceKeys?: string[]
  sectionSummary?: true
}

export function traceSourceId(key: string | undefined) {
  return key ? `source-${key}` : undefined
}

export function traceSourceTarget(
  trace: PublicTrace,
  source: TraceReference,
): { id: string; log?: PublicTrace['logs'][number] } | undefined {
  const { section, sourceKeys } = source
  if (section === 'origin' || section === 'lot-title' || section === 'verification') return { id: section }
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
    const id = traceSourceId(sourceKeys[0])
    if (trip && id) return { id }
  } else {
    const item = trace.packaging?.find(row => sourceKeys.every(key => row.sourceKey === key))
    const id = traceSourceId(item?.sourceKey)
    if (id) return { id }
  }
}
