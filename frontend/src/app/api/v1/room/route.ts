import { errorResponse, ApiError } from '../../../../server/api'
import {
  accessErrorResponse,
  assertSameOrigin,
  requireOperator,
  readAccess,
} from '../../../../server/access'
import { getAuthPool } from '../../../../server/auth'
import { roomProfiles, saveProfile, cameraReading, roomKey } from '../../../../server/room'
import { parseProfile, type RoomReading } from '../../../../lib/room'

export const dynamic = 'force-dynamic'
export async function GET(request: Request) {
  try {
    const profiles = await roomProfiles()
    const profile = profiles[0]
    const [device, source] = roomKey()
    const [camera, latest, access] = await Promise.all([
      cameraReading(profile),
      getAuthPool().query<{ room: RoomReading }>(
        `SELECT room FROM measurements WHERE data_source=$1 AND NOT historical_only AND room IS NOT NULL AND room->>'profileId'=$2
      AND room->>'deviceId'=$3 AND "timestamp">now()-interval '90 seconds' ORDER BY "timestamp" DESC LIMIT 1`,
        [source, profile.id, device],
      ),
      readAccess(request),
    ])
    const r = latest.rows[0]?.room
    const people =
      profile.mode === 'camera'
        ? camera.cameraPeople
        : source === 'real' && profile.mode === 'manual'
          ? profile.manual
          : (r?.actualPeople ?? null)
    return Response.json(
      {
        profile,
        source,
        profiles: access.role === 'guest' ? [profile] : profiles,
        current: {
          ...r,
          ...camera,
          people,
          confidence: profile.mode === 'camera' ? camera.cameraConfidence : null,
          source: people === null ? 'unknown' : profile.mode,
        },
      },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (e) {
    return accessErrorResponse(e) ?? errorResponse(e)
  }
}
export async function PUT(request: Request) {
  try {
    assertSameOrigin(request)
    await requireOperator(request)
    const p = parseProfile(await request.json().catch(() => null), roomKey()[1] === 'real')
    if (!p)
      throw new ApiError('invalid_profile', 'Проверьте размеры, число людей и параметры камеры', 400)
    if (!(await saveProfile(p)))
      throw new ApiError('recording', 'Сначала завершите запись эксперимента', 409)
    return Response.json(p)
  } catch (e) {
    return accessErrorResponse(e) ?? errorResponse(e)
  }
}
