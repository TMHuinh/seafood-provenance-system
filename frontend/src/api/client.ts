const BASE_API_URL: string = import.meta.env.VITE_API_URL ?? 'http://localhost:3000'
export const TOKEN_KEY = 'seafood_provenance_token'
let sessionVersion = 0

export class StaleRequestError extends Error {
  constructor() {
    super('Phiên làm việc hoặc dữ liệu đã thay đổi. Vui lòng thử lại.')
    this.name = 'StaleRequestError'
  }
}

export function captureSession(): () => boolean {
  const version = sessionVersion
  const token = getToken()
  return () => version === sessionVersion && token === getToken()
}

export class ApiError extends Error {
  status: number
  code?: string
  retryAfter?: number

  constructor(message: string, status: number, code?: string) {
    super(message)
    this.name = 'ApiError'
    this.status = status
    this.code = code
  }
}

export function getToken(): string | null {
  return localStorage.getItem(TOKEN_KEY)
}

export function setToken(token: string | null): void {
  sessionVersion++
  if (token) {
    localStorage.setItem(TOKEN_KEY, token)
  } else {
    localStorage.removeItem(TOKEN_KEY)
  }
}

export const AUTH_UNAUTHORIZED_EVENT = 'auth:unauthorized'
export const PRODUCTION_SCOPE_DENIED_EVENT = 'production:scope-denied'

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE'
  body?: unknown
  auth?: boolean
  headers?: Record<string, string>
  signal?: AbortSignal
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, auth = true } = options
  const sessionCurrent = captureSession()

  const headers: Record<string, string> = { ...options.headers }
  const multipart = typeof FormData !== 'undefined' && body instanceof FormData
  if (!multipart) headers['Content-Type'] = 'application/json'

  if (auth) {
    const token = getToken()
    if (!token) {
      throw new ApiError('Vui lòng đăng nhập để tiếp tục', 401)
    }
    headers.Authorization = `Bearer ${token}`
  }

  let response: Response
  try {
    const urlPath = path.startsWith('/') ? path : `/${path}`
    response = await fetch(`${BASE_API_URL}/api${urlPath}`, {
      method,
      headers,
      signal: options.signal,
      body: body === undefined ? undefined : multipart ? body as FormData : JSON.stringify(body),
    })
  } catch {
    if (auth && !sessionCurrent()) throw new StaleRequestError()
    throw new ApiError('Không thể kết nối tới máy chủ. Vui lòng thử lại', 0)
  }

  const data = await response.json().catch(() => null)
  if (auth && !sessionCurrent()) throw new StaleRequestError()

  if (!response.ok) {
    if (auth && (response.status === 401 || (response.status === 403 && data?.code === 'ACCOUNT_DISABLED'))) {
      setToken(null)
      window.dispatchEvent(new Event(AUTH_UNAUTHORIZED_EVENT))
    }
    if (auth && (response.status === 403 || response.status === 404)
      && /^\/(?:farms|batches|farming-logs|lots|transports)(?:[/?]|$)/.test(path)) {
      window.dispatchEvent(new Event(PRODUCTION_SCOPE_DENIED_EVENT))
    }
    const error = new ApiError(
      data?.message ?? `Yêu cầu thất bại (mã ${response.status})`,
      response.status,
      data?.code,
    )
    const seconds = Number(response.headers.get('Retry-After'))
    if (seconds > 0) error.retryAfter = seconds * 1000
    throw error
  }

  return data as T
}

export const api = {
  get: <T>(path: string, auth = true, signal?: AbortSignal) => request<T>(path, { method: 'GET', auth, signal }),
  post: <T>(path: string, body?: unknown, auth = true, headers?: Record<string, string>) =>
    request<T>(path, { method: 'POST', body, auth, headers }),
  upload: <T>(path: string, body: FormData, auth = true) =>
    request<T>(path, { method: 'POST', body, auth }),
  patch: <T>(path: string, body?: unknown, auth = true) =>
    request<T>(path, { method: 'PATCH', body, auth }),
  put: <T>(path: string, body?: unknown, auth = true) =>
    request<T>(path, { method: 'PUT', body, auth }),
  delete: <T>(path: string, auth = true) => request<T>(path, { method: 'DELETE', auth }),
}
