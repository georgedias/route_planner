// Limit decoded response bytes, including compressed upstream responses.
export const MAX_OVERPASS_RESPONSE_BYTES = 4 * 1024 * 1024
export async function readBoundedResponse(response: Response, limit = MAX_OVERPASS_RESPONSE_BYTES): Promise<string> {
  const declared = Number(response.headers.get('content-length'))
  if (declared > limit) {
    void response.body?.cancel().catch(() => undefined)
    throw new Error('Overpass response exceeds size limit.')
  }
  if (!response.body) throw new Error('Overpass response body is missing.')
  const reader = response.body.getReader()
  const decoder = new TextDecoder('utf-8', { fatal: true })
  let size = 0
  let text = ''
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      size += value.byteLength
      if (size > limit) throw new Error('Overpass response exceeds size limit.')
      text += decoder.decode(value, { stream: true })
    }
    return text + decoder.decode()
  } catch (error) {
    void reader.cancel().catch(() => undefined)
    throw error
  } finally { reader.releaseLock() }
}
