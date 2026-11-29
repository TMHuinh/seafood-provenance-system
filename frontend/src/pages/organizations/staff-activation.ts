export const STAFF_ACTIVATION_PATH = '/xac-nhan-noi-lam-viec'
export const STAFF_ACTIVATION_ROUTE = 'staff-activation'

const storageKey = 'staff-activation'

interface ActivationCredential {
  token: string
  authTokenHash: string | null
  accessToken?: string
}

export function parseStaffActivation(hash: string, staffToken?: unknown): ActivationCredential | null {
  const params = new URLSearchParams(hash.startsWith('#') ? hash.slice(1) : '')
  if (staffToken !== undefined) {
    if (typeof staffToken !== 'string' || !/^[A-Za-z0-9_-]{43}$/.test(staffToken)) return null
    const token = params.get('access_token')
    const type = params.get('type')
    return token && ['magiclink', 'signup', 'email'].some(event => type === event)
      ? { token: staffToken, authTokenHash: null, accessToken: token }
      : { token: staffToken, authTokenHash: null }
  }
  const token = params.get('token')
  if (!token || !/^[A-Za-z0-9_-]{43}$/.test(token)) return null
  return { token, authTokenHash: params.get('authTokenHash') || null }
}

export function saveStaffActivation(value: ActivationCredential) {
  sessionStorage.setItem(storageKey, JSON.stringify(value))
}

export function clearStaffActivation() {
  sessionStorage.removeItem(storageKey)
}

export function readStaffActivation(): ActivationCredential | null {
  const stored = sessionStorage.getItem(storageKey)
  if (!stored) return null
  try {
    return JSON.parse(stored) as ActivationCredential
  } catch {
    clearStaffActivation()
    return null
  }
}
