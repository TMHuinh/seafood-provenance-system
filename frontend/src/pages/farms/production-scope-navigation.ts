export type ProductionSection = 'ponds' | 'batches' | 'logs' | 'harvest' | 'transport'

export function chooseScope(items: { id: string }[], preferred: string): string {
  if (preferred) return items.some(item => item.id === preferred) ? preferred : ''
  return items.length === 1 ? items[0]!.id : ''
}

export function queryScope(query: Record<string, unknown>, stage: 'farm' | 'pond' | 'batch'): string {
  const direct = query[stage]
  const alias = query[`${stage}Id`]
  return typeof direct === 'string' ? direct : typeof alias === 'string' ? alias : ''
}

export function changedScope(next: string[], previous?: string[]): number {
  return previous ? next.findIndex((value, index) => value !== previous[index]) : 0
}

export function scopeDestination(section: ProductionSection, farmId: string, pondId: string, batchId: string, query: Record<string, unknown>, createLog = false) {
  if (!farmId || (section !== 'ponds' && !pondId) || (['logs', 'harvest', 'transport'].includes(section) && !batchId)) return null
  if (section === 'ponds') return { name: 'ponds', params: { farmId }, query }
  const params = { farmId, pondId }
  if (section === 'logs') return { name: 'farming-logs', params: { ...params, batchId }, query: { ...query, ...(createLog ? { create: 'log' } : {}) } }
  return { name: 'pond-batches', params, query: { ...query, ...(['harvest', 'transport'].includes(section) ? { harvest: batchId } : {}), ...(section === 'transport' ? { view: 'lots' } : {}) } }
}
