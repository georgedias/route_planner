/** Transport for the ERP Ride with GPS integration; credentials remain in cookies. */
export function createRwgpsClient(base: string, unauthorized: () => void, transport: typeof fetch = fetch) {
  return async function request<T>(path: string, init: RequestInit = {}): Promise<T> {
    const headers = new Headers(init.headers)
    headers.set('accept', 'application/json')
    const response = await transport(`${base}/integrations/ridewithgps${path}`, {
      ...init, credentials: 'include', headers,
      signal: init.signal ?? AbortSignal.timeout(path.startsWith('/routes?') ? 165000 : 20000),
    })
    if (response.status === 401) unauthorized()
    const payload: unknown = await response.json().catch(() => null)
    const object = payload !== null && typeof payload === 'object' && !Array.isArray(payload)
    if (!response.ok) {
      const message = object ? (payload as Record<string, unknown>).message : undefined
      throw new Error((typeof message === 'string' ? message : Array.isArray(message) ? message.filter(x => typeof x === 'string').join(', ') : '') || `Ride with GPS request failed (${response.status}).`)
    }
    if (!object) throw new Error('Invalid Ride with GPS API response.')
    return payload as T
  }
}
