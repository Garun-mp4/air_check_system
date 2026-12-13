import { ApiError, errorResponse } from '../../../../../server/api'
import { accessErrorResponse, assertSameOrigin, requireOperator } from '../../../../../server/access'
import { roomProfiles, recordStudy } from '../../../../../server/room'
import { detect } from '../../../../../server/vision'

export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    await requireOperator(request)
    const q = new URL(request.url).searchParams
    const actual = Number(q.get('actual'))
    if (!q.get('actual') || !Number.isInteger(actual) || actual < 0 || actual > 50)
      throw new ApiError('label', 'Укажите эталонное число людей', 400)
    const profile = (await roomProfiles())[0]
    if (
      q.get('origin') !== 'file' &&
      (process.env.AIRCHECK_MODE === 'real' || (q.has('profile') && q.get('profile') !== profile.id))
    )
      throw new ApiError('profile', 'Обновите сцену для текущего профиля', 409)
    const result = await detect(request, '/test')
    const conditions = Object.fromEntries(
      ['light', 'angle', 'overlap'].map((key) => [key, q.get(key)?.slice(0, 80) ?? '—']),
    )
    await recordStudy(profile, {
      study: 8,
      origin: q.get('origin') === 'file' ? 'file' : 'virtual',
      actual,
      ...conditions,
      ...result,
    })
    return Response.json(result)
  } catch (e) {
    return accessErrorResponse(e) ?? errorResponse(e)
  }
}
