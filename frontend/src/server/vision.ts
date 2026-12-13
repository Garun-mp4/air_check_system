import { ApiError } from './api'
import type { Detection } from './room'

let busy = false
export async function detect(request: Request, path: '/frame' | '/test'): Promise<Detection> {
  if (busy) throw new ApiError('busy', 'Предыдущий кадр ещё обрабатывается', 429)
  if (request.headers.get('content-type') !== 'image/jpeg' || !request.body)
    throw new ApiError('type', 'Ожидается JPEG', 415)
  busy = true
  const reader = request.body.getReader()
  let timedOut = false
  const timer = setTimeout(() => {
    timedOut = true
    void reader.cancel().catch(() => undefined)
  }, 5000)
  try {
    const chunks: Uint8Array[] = []
    let size = 0
    while (true) {
      const next = await reader.read()
      if (next.done) break
      size += next.value.length
      if (size > 512 * 1024) {
        await reader.cancel()
        throw new ApiError('size', 'Лимит изображения 512 КБ', 413)
      }
      chunks.push(next.value)
    }
    clearTimeout(timer)
    if (timedOut) throw new ApiError('timeout', 'Передача кадра прервана', 408)
    const result = await fetch((process.env.VISION_URL ?? 'http://vision:8000') + path, {
      method: 'POST',
      headers: { 'Content-Type': 'image/jpeg' },
      body: new Uint8Array(Buffer.concat(chunks)),
      signal: AbortSignal.timeout(path === '/test' ? 15000 : 4500),
    })
    if (!result.ok) throw new ApiError('invalid_frame', 'Не удалось обработать кадр', result.status)
    const d: Detection = await result.json()
    if (
      (d.count !== null && (!Number.isInteger(d.count) || d.count < 0)) ||
      typeof d.status !== 'string' ||
      (d.confidence !== null && !(d.confidence >= 0 && d.confidence <= 1))
    )
      throw new Error()
    return d
  } catch (e) {
    if (e instanceof ApiError) throw e
    throw new ApiError('offline', 'Сервис камеры недоступен', 503)
  } finally {
    clearTimeout(timer)
    busy = false
  }
}
