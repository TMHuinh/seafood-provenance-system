import type { PondAction, PondGrant } from './model'

export function updatePondGrants(
  grants: PondGrant[],
  pondId: string,
  action: PondAction,
  enabled: boolean,
): PondGrant[] {
  const existing = grants.find(item => item.pondId === pondId)
  if (!enabled && action === 'READ') return grants.filter(item => item.pondId !== pondId)
  if (!existing) {
    if (!enabled) return grants
    const actions: PondAction[] = action === 'READ' ? ['READ'] : ['READ', action]
    return [...grants, { pondId, actions }]
  }
  const actions = enabled
    ? [...new Set([...existing.actions, action])]
    : existing.actions.filter(item => item !== action)
  return grants.map(item => item.pondId === pondId ? { ...item, actions } : item)
}

export function staffSearch(value: string) {
  return value.trim().toLocaleLowerCase('vi').normalize('NFD').replace(/\p{M}/gu, '').replaceAll('đ', 'd')
}
