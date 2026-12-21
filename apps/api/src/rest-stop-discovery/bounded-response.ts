// Limit decoded response bytes, including compressed upstream responses.
export const MAX_OVERPASS_RESPONSE_BYTES = 4 * 1024 * 1024
export class BoundedResponseError extends Error {
  constructor(readonly code: 'too-large' | 'missing-body' | 'invalid-encoding', message: string) {
    super(message)
    this.name = 'BoundedResponseError'
  }
}
export async function readBoundedResponse(response: Response, limit = MAX_OVERPASS_RESPONSE_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > limit) {
    void response.body?.cancel().catch(() => undefined)
    throw new BoundedResponseError('too-large', 'Overpass response exceeds size limit.')
  }
  if (!response.body) throw new BoundedResponseError('missing-body', 'Overpass response body is missing.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new BoundedResponseError('too-large', 'Overpass response exceeds size limit.')
      try { text += decoder.decode(value, { stream: true }) }
      catch { throw new BoundedResponseError('invalid-encoding', 'Overpass response is not valid UTF-8.') }
    }
    try { return text + decoder.decode() }
    catch { throw new BoundedResponseError('invalid-encoding', 'Overpass response is not valid UTF-8.') }
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    throw error
  } finally { reader.releaseLock() }
}
