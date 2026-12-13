import {
  assertSameOrigin,
  requireOperator,
  requireSignedIn,
  accessErrorResponse,
} from '../../../../../server/access'
import { getAuthPool } from '../../../../../server/auth'
import { errorResponse, ApiError } from '../../../../../server/api'
import { roomKey, roomProfiles, recordStudy } from '../../../../../server/room'
import { runBatch } from '../../../../../lib/studies'

export async function GET(request: Request) {
  try {
    await requireSignedIn(request)
    const result = await getAuthPool().query(
      `SELECT id,recorded_at,report FROM room_studies
      WHERE device_id=$1 AND source=$2 ORDER BY id DESC LIMIT 100`,
      roomKey(),
    )
    return Response.json(result.rows, { headers: { 'Cache-Control': 'no-store' } })
  } catch (e) {
    return accessErrorResponse(e) ?? errorResponse(e)
  }
}
export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    await requireOperator(request)
    const p = (await roomProfiles())[0]
    const report = runBatch((await request.json().catch(() => null)) ?? {}, p)
    if (!report)
      throw new ApiError('invalid', 'Проверьте параметры. Нужно от 2 до 8 значений серии.', 400)
    await recordStudy(p, report)
    return Response.json(report)
  } catch (e) {
    return accessErrorResponse(e) ?? errorResponse(e)
  }
}
