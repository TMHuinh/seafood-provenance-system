import { defineStore } from 'pinia'

import { api, setToken, getToken, captureSession, StaleRequestError, ApiError } from '../api/client'
import { useOrganizationsStore } from './organizations.store'
import { useBatchesStore } from './batches.store'
import { useFarmsStore } from './farms.store'
import { usePondsStore } from './ponds.store'
import { usePondBatchesStore } from './pond-batches.store'
import { useFarmingLogsStore } from './farming-logs.store'
import type { AuthResponse, UserProfile } from '../types'
import { clearStaffActivation } from '../pages/organizations/staff-activation'

let authAttempt = 0

export interface RegisterPayload {
  fullName: string
  email: string
  password: string
  phone?: string
  role?: 'FARMER' | 'TRANSPORTER' | 'DISTRIBUTOR'
  organizationName?: string
  organizationType?: string
  organizationAddress?: string
  walletAddress?: string
}

interface AuthState {
  token: string | null
  user: UserProfile | null
  loading: boolean
}

export const useAuthStore = defineStore('auth', {
  state: (): AuthState => ({
    token: getToken(),
    user: null,
    loading: false,
  }),

  getters: {
    isAuthenticated: (state) => Boolean(state.token),
    fullName: (state) => state.user?.full_name ?? 'Khách',
    roleLabel: (state) => state.user?.role ?? null,
    organizationName: (state) => state.user?.organization?.name ?? null,
  },

  actions: {
    async login(email: string, password: string): Promise<AuthResponse> {
      this.clearSession()
      const current = captureSession()
      const attempt = ++authAttempt
      this.loading = true
      try {
        const result = await api.post<AuthResponse>('/auth/login', { email, password }, false)
        if (!current()) throw new StaleRequestError()
        this.token = result.accessToken
        setToken(result.accessToken)
        this.user = result.user
        return result
      } finally {
        if (attempt === authAttempt) this.loading = false
      }
    },

    async register(payload: RegisterPayload): Promise<AuthResponse> {
      this.clearSession()
      const current = captureSession()
      const attempt = ++authAttempt
      this.loading = true
      try {
        const result = await api.post<AuthResponse>('/auth/register', payload, false)
        if (!current()) throw new StaleRequestError()
        if (!result.requiresConfirmation && result.accessToken) {
          this.token = result.accessToken
          setToken(result.accessToken)
          this.user = result.user
        }
        return result
      } finally {
        if (attempt === authAttempt) this.loading = false
      }
    },

    async setupStaff(payload: { token: string; tokenHash?: string; accessToken?: string; password?: string }): Promise<boolean> {
      const current = captureSession()
      const result = await api.post<AuthResponse | { requiresSetup: true }>('/auth/staff-setup', payload, false)
      if (!current()) throw new StaleRequestError()
      if ('requiresSetup' in result) return true
      if (!result.accessToken) throw new ApiError('Không thể tạo phiên đăng nhập. Vui lòng đăng nhập lại.', 401)
      this.clearSession()
      this.token = result.accessToken
      setToken(result.accessToken)
      this.user = result.user ?? null
      return false
    },

    async fetchMe(): Promise<void> {
      if (!this.token) return
      const current = captureSession()
      const token = this.token
      try {
        const result = await api.get<{ success: boolean; user: UserProfile }>('/auth/me')
        if (current()) this.user = result.user
      } catch (error) {
        if (error instanceof ApiError && (error.status === 401 || error.code === 'ACCOUNT_DISABLED') && !getToken() && this.token === token) this.clearSession()
      }
    },

    async updateProfile(changes: { fullName?: string; phone?: string | null }): Promise<void> {
      const current = captureSession()
      const result = await api.patch<{ user: UserProfile }>('/auth/me', changes)
      if (!current()) throw new StaleRequestError()
      this.user = result.user
    },

    async logout(): Promise<void> {
      const current = captureSession()
      clearStaffActivation()
      try {
        if (this.token) {
          await api.post<void>('/auth/logout', undefined, true)
        }
      } finally {
        if (current()) this.clearSession()
      }
    },

    clearSession(): void {
      authAttempt++
      this.token = null
      this.user = null
      setToken(null)
      this.loading = false
      useOrganizationsStore().$reset()
      this.resetDomainState()
    },

    syncSession(): void {
      authAttempt++
      this.token = getToken()
      this.user = null
      this.loading = false
      setToken(this.token)
      useOrganizationsStore().$reset()
      this.resetDomainState()
    },

    resetDomainState(): void {
      useBatchesStore().clear()
      for (const store of [useFarmsStore(), usePondsStore(), usePondBatchesStore(), useFarmingLogsStore()]) {
        const version = store.requestVersion + 1
        store.$reset()
        store.requestVersion = version
      }
    },
  },
})
