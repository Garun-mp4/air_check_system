import { ApiError } from './api'
import { getConfig } from './config'
import { getAuthPool } from './auth'
export async function modelRequest(path: string, payload?: unknown) {
  const token = process.env.ML_MANAGEMENT_TOKEN?.trim()
  if (!token || token.length < 32)
    throw new ApiError(
      'model_management_unconfigured',
      'Настройте ML_MANAGEMENT_TOKEN в backend и ML-сервисе',
      503,
    )
  let response: Response
  try {
    response = await fetch(getConfig().mlServiceUrl + '/management/' + path, {
      method: payload === undefined ? 'GET' : 'POST',
      cache: 'no-store',
      signal: AbortSignal.timeout(10_000),
      headers: {
        Authorization: 'Bearer ' + token,
        'Content-Type': 'application/json',
      },
      ...(payload === undefined ? {} : { body: JSON.stringify(payload) }),
    })
    const result = await response.json()
    if (!response.ok)
      throw new ApiError(
        result.error?.code ?? 'model_error',
        result.error?.message ?? 'Ошибка управления моделью',
        response.status,
      )
    return result
  } catch (error) {
    if (error instanceof ApiError) throw error
    throw new ApiError('ml_unavailable', 'ML-сервис недоступен', 503)
  }
}
export async function operationalQuality() {
  const pool = getAuthPool()
  const hours = getConfig().dataRetentionHours
  const result = await pool.query(
    `WITH samples AS (
    SELECT *, CASE WHEN actual_at<=now() THEN actual END AS observed
    FROM forecast_results WHERE target_time BETWEEN now()-$1*interval '1 hour' AND now()
  )
  SELECT source,model_version,horizon,count(*)::int AS total,count(observed)::int AS matches,
    avg(abs(forecast-observed)) AS mae, sqrt(avg((forecast-observed)^2)) AS rmse,
    count(observed-baseline)::int AS pairs,
    avg(abs(baseline-observed)) AS baseline_mae, sqrt(avg((baseline-observed)^2)) AS baseline_rmse,
    sqrt(avg((forecast-observed)^2) FILTER(WHERE baseline IS NOT NULL)) AS paired_rmse,
    avg(abs(forecast-observed)) FILTER(WHERE baseline IS NOT NULL) AS paired_mae,
    count(*) FILTER(WHERE observed>=critical AND forecast>=critical)::int AS hits,
    count(*) FILTER(WHERE observed>=critical AND forecast<critical)::int AS misses,
    count(*) FILTER(WHERE observed IS NOT NULL AND critical IS NOT NULL)::int AS classified
  FROM samples GROUP BY source,model_version,horizon ORDER BY max(target_time) DESC`,
    [hours],
  )
  const timeline = await pool.query(
    `SELECT source,model_version,horizon,target_time,forecast,actual
    FROM forecast_results WHERE actual_at<=now() AND target_time BETWEEN now()-$1*interval '1 hour' AND now()
    ORDER BY target_time DESC LIMIT 300`,
    [hours],
  )
  const archive =
    await pool.query(`SELECT day::text,source,model_version,horizon,matches,
    absolute_error/nullif(matches,0) AS mae FROM forecast_daily ORDER BY day DESC LIMIT 30`)
  return {
    tolerance_seconds: 60,
    retention_hours: hours,
    groups: result.rows,
    timeline: timeline.rows.reverse(),
    archive: archive.rows,
  }
}
