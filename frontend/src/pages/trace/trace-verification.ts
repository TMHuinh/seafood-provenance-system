import type { PublicTrace, PublicTraceResponse } from '../../types/trace'

export async function refreshVerification(
  read: () => Promise<PublicTraceResponse>,
  accept: (response: PublicTraceResponse) => void,
  signal: AbortSignal,
  delays = [900, 1500, 2400, 3500, 4300],
  visible = () => true,
) {
  const deadline = Date.now() + 20_000
  let retryAfter = 0
  for (const delay of delays) {
    const wait = Math.max(retryAfter, delay + Math.random() * delay * 0.2)
    if (signal.aborted || Date.now() + wait >= deadline) return
    await new Promise<void>(resolve => {
      function finish() {
        clearTimeout(timer)
        signal.removeEventListener('abort', finish)
        resolve()
      }
      const timer = setTimeout(finish, wait)
      signal.addEventListener('abort', finish, { once: true })
    })
    if (signal.aborted || !visible()) return
    try {
      const response = await read()
      if (signal.aborted) return
      accept(response)
      if (response.status !== 'ACTIVE' || !response.trace.verificationPending) return
      retryAfter = 0
    } catch (error) {
      const failure = error as { status?: number; retryAfter?: number }
      if (failure.status === 404) throw error
      retryAfter = failure.retryAfter ?? 0
    }
  }
}

export function finishVerification(trace: PublicTrace): PublicTrace {
  // Only replace pending verification fields in the last public JSON snapshot.
  return JSON.parse(JSON.stringify(trace, (key, value: unknown) => {
    if (key === 'verificationPending') return undefined
    if (['status', 'verificationStatus', 'changeVerificationStatus'].includes(key) && value === 'VERIFYING') return 'UNAVAILABLE'
    if (key === 'reason' && value === 'VERIFICATION_IN_PROGRESS') return 'VERIFICATION_REFRESH_FAILED'
    return value
  })) as PublicTrace
}
