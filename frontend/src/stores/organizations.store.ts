import { defineStore } from 'pinia'
import { api } from '../api/client'
import { selectMembership, organizationCapabilities } from '../pages/organizations/access'
import { errorText, type Membership, type Workspace } from '../pages/organizations/model'
import { captureStoreRequest } from './request-guard'

interface OrganizationsState {
  data: Workspace | null
  selectedId: string
  requestVersion: number
  loading: boolean
  error: string
}

export const useOrganizationsStore = defineStore('organizations', {
  state: (): OrganizationsState => ({
    data: null, selectedId: '', requestVersion: 0, loading: false, error: '',
  }),
  getters: {
    memberships: state => state.data?.memberships ?? [],
    current: (state): Membership | undefined => selectMembership(state.data?.memberships ?? [], state.selectedId),
    activeId(): string { return this.current?.organizationId ?? '' },
    abilities(): ReturnType<typeof organizationCapabilities> { return organizationCapabilities(this.current) },
  },
  actions: {
    select(id: string) {
      if (this.memberships.some(item => item.organizationId === id)) this.selectedId = id
    },
    async load() {
      this.requestVersion++
      const current = captureStoreRequest(this)
      this.loading = true
      this.error = ''
      try {
        const data = await api.get<Workspace>('/organizations/workspace')
        if (current()) this.data = data
      } catch (cause) {
        if (current()) this.error = errorText(cause)
      } finally {
        if (current()) this.loading = false
      }
    },
  },
})
