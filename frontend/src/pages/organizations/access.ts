import type { Membership } from './model'

export function selectMembership<T extends Pick<Membership, 'organizationId'>>(memberships: T[], organizationId: string) {
  return memberships.find(member => member.organizationId === organizationId) ?? memberships[0]
}

export function organizationCapabilities(member?: Membership) {
  const owner = member?.role === 'OWNER'
  const ponds = member?.ponds ?? []
  const actions = new Set(ponds.flatMap(pond => pond.actions))
  return {
    facilities: owner,
    production: owner || actions.has('READ'),
    staff: owner,
    harvest: owner || ponds.some(pond => pond.actions.some(action => action.startsWith('HARVEST_'))),
    transport: owner || actions.has('TRANSPORT_CREATE'),
  }
}

export function organizationQuery(path: string, organizationId: string) {
  if (!organizationId) return path
  const [route = '', query] = path.split('?')
  const params = new URLSearchParams(query)
  params.set('organizationId', organizationId)
  return `${route}?${params}`
}
