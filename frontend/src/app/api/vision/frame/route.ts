import { timingSafeEqual } from 'node:crypto'
import { ApiError, errorResponse } from '../../../../server/api'
import { getAuthPool } from '../../../../server/auth'
import { roomProfiles, roomKey } from '../../../../server/room'
import { detect } from '../../../../server/vision'

export async function POST(request: Request) {
  try {
    const secret = Buffer.from(process.env.CAMERA_TOKEN ?? '')
    const token = Buffer.from(request.headers.get('x-camera-token') ?? '')
    if (secret.length < 32 || secret.length !== token.length || !timingSafeEqual(secret, token))
      throw new ApiError('unauthorized', 'Камера не подключена', 401)
    const timestamp = Number(request.headers.get('x-captured-at')) * 1000
    const age = Date.now() - timestamp
    if (!Number.isFinite(age) || age > 7000 || age < -2000)
      throw new ApiError('expired', 'Проверьте часы камеры', 422)
    const profile = (await roomProfiles())[0]
    const device = roomKey()[0]
    const pool = getAuthPool()
    const prior = await pool.query('SELECT captured_at FROM room_camera WHERE device_id=$1', [device])
    if (prior.rows[0] && timestamp <= prior.rows[0].captured_at.getTime())
      throw new ApiError('late', 'Устаревший кадр', 409)
    const result = await detect(request, '/frame')
    if (Date.now() - timestamp > 10000) throw new ApiError('late', 'Устаревший кадр', 409)
    await pool.query(
      `INSERT INTO room_camera VALUES ($1,$2,$3) ON CONFLICT(device_id) DO UPDATE
      SET captured_at=$2,result=$3 WHERE room_camera.captured_at<$2`,
      [device, new Date(timestamp), result],
    )
    return Response.json(result, {
      headers: {
        'X-Camera-Width': String(profile.resolution),
        'X-Camera-Interval-Ms': String(profile.interval),
        'X-Camera-Quality': String(profile.quality),
      },
    })
  } catch (e) {
    return errorResponse(e)
  }
}
