import {roomProfiles} from '../../../../server/room'
import { randomUUID } from 'node:crypto'
import { getAuthPool } from '../../../../server/auth'
import { getConfig } from '../../../../server/config'
import {
  ApiError,
  errorResponse,
  getAirQualityService,
} from '../../../../server/api'
import {
  accessErrorResponse,
  assertSameOrigin,
  requireOperator,
  requireSignedIn,
} from '../../../../server/access'
import { activeDataSource } from '../../../../server/runtime-mode'
import { fetchSimulator } from '../../../../server/simulator'
import {
  scenarios,
  policies,
  csv,
  type RecordedEvent,
} from '../../../../lib/experiments'

export const dynamic = 'force-dynamic'
const fields = `id,name,goal,device_id,source,config,started_at,coalesce(stopped_at,deadline) as ended_at,
  stopped_at is null and deadline>clock_timestamp() as active`
const invalid = () =>
  new ApiError('invalid_request', 'Проверьте параметры опыта', 400)
const checkId = (id: unknown) => {
  if (
    typeof id !== 'string' ||
    !/^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/.test(id)
  )
    throw invalid()
  return id
}

export async function GET(request: Request) {
  try {
    await requireSignedIn(request)
    const pool = getAuthPool()
    const { deviceId } = getConfig()
    const query = new URL(request.url).searchParams
    const id = query.get('id')
    if (!id) {
      const runs = await pool.query(
        `select ${fields} from experiment_runs where device_id=$1 order by started_at desc limit 100`,
        [deviceId],
      )
      return Response.json({ runs: runs.rows, source: activeDataSource() })
    }
    const result = await pool.query(
      `select ${fields} from experiment_runs where id=$1 and device_id=$2`,
      [checkId(id), deviceId],
    )
    if (!result.rowCount) throw new ApiError('not_found', 'Опыт не найден', 404)
    const events = await pool.query<RecordedEvent>(
      'select id,at,kind,details from experiment_events where run_id=$1 order by at,id',
      [id],
    )
    const run=result.rows[0]
    if(!run.active) events.rows.push({id:'stop',at:run.ended_at,kind:'stop',details:{message:'Запись завершена'}})
    if (query.get('format') === 'csv')
      return new Response(csv(events.rows), {
        headers: {
          'Content-Type': 'text/csv; charset=utf-8',
          'Content-Disposition':
            'attachment; filename="aircheck-' + id + '.csv"',
          'Cache-Control': 'no-store',
        },
      })
    return Response.json(
      { run: result.rows[0], events: events.rows },
      { headers: { 'Cache-Control': 'no-store' } },
    )
  } catch (error) {
    return accessErrorResponse(error) ?? errorResponse(error)
  }
}

async function dispatch(action: string, payload: object) {
  const response = await fetchSimulator('/v1/actions', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ action, payload }),
  })
  const body = await response.json()
  if (!response.ok)
    throw new ApiError(
      'simulation_error',
      body.detail ?? 'Симулятор не принял условия',
      409,
    )
  return body.data
}

export async function POST(request: Request) {
  try {
    assertSameOrigin(request)
    await requireOperator(request)
    const body = await request.json().catch(() => null)
    const { deviceId, mlForecastHorizonMinutes } = getConfig()
    const source = activeDataSource()
    const pool = getAuthPool()
    if (body?.action === 'stop') {
      const id = checkId(body.id)
      const current = await pool.query(
        'select source from experiment_runs where device_id=$1 and id=$2 and stopped_at is null',
        [deviceId, id],
      )
      if (current.rows[0]?.source === 'simulator' && source === 'simulator')
        await dispatch('experiment_stop', { id })
      await pool.query(
        'update experiment_runs set stopped_at=least(deadline,clock_timestamp()) where id=$1 and device_id=$2 and stopped_at is null',
        [id, deviceId],
      )
      return Response.json({ id })
    }
    if (
      body?.action !== 'start' ||
      typeof body.name !== 'string' ||
      !body.name.trim() ||
      body.name.length > 100 ||
      typeof body.goal !== 'string' ||
      body.goal.length > 500 ||
      !Number.isInteger(body.seconds) ||
      body.seconds < 30 ||
      body.seconds > 7200
    )
      throw invalid()
    const { seconds, scenario, policy, co2, volume, speed } = body
    const simulation = source === 'simulator'
    if (
      simulation &&
      (typeof scenario !== 'string' ||
        !Object.hasOwn(scenarios, scenario) ||
        typeof policy !== 'string' ||
        !Object.hasOwn(policies, policy) ||
        !Number.isInteger(co2) ||
        co2 < 400 ||
        co2 > 5000 ||
        !Number.isFinite(volume) || volume<5 || volume>3000 ||
        ![1, 2, 5, 10, 30, 60].includes(speed))
    )
      throw invalid()
    if (
      !simulation &&
      [scenario, policy, co2, volume, speed].some((v) => v !== undefined)
    )
      throw invalid()
    const settings = await getAirQualityService().nodeSettings()
    if (simulation && policy !== 'observe' && !settings.automationEnabled)
      throw new ApiError(
        'automation_disabled',
        'Включите автоматику в настройках или выберите наблюдение.',
        409,
      )
    const id = randomUUID()
    const client = await pool.connect()
    let started = false
    try {
      await client.query('BEGIN')
      await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', [
        'experiment:' + deviceId,
      ])
      await client.query(
        'update experiment_runs set stopped_at=deadline where stopped_at is null and deadline<=clock_timestamp() and device_id=$1',
        [deviceId],
      )
      if (
        (
          await client.query(
            'select 1 from experiment_runs where stopped_at is null and device_id=$1',
            [deviceId],
          )
        ).rowCount
      )
        throw new ApiError('busy', 'Сначала завершите текущую запись', 409)
      const model = await client.query(
        'select model_version from predictions where data_source=$1 order by created_at desc limit 1',
        [source],
      )
      const config = {
        seconds,
        room:(await roomProfiles())[0],
        critical: settings.co2CriticalThreshold,
        normal: settings.co2NormalThreshold,
        horizon: mlForecastHorizonMinutes,
        model: model.rows[0]?.model_version,
        automation: settings.automationEnabled,
        autoWindow: settings.autoWindowEnabled,
        minimumVentilationMinutes: settings.autoVentilationMinimumMinutes,
        outdoor: settings.outdoorPolicy,
        ...(simulation ? { scenario, policy, co2, volume, speed } : {}),
      }
      if (simulation) {
        const response = await dispatch('experiment_start', {
          id,
          seconds,
          co2,
          volume,
          speed,
          scenario: scenario === 'partial' ? 'normal_room' : scenario,
          partial: scenario === 'partial',
        })
        started = true
        Object.assign(config, {
          run_id: response.run_id,
          conditions: response.conditions,
        })
      }
      await client.query(
        `insert into experiment_runs(id,name,goal,source,device_id,config,deadline,profile_id)
        values($1,$2,$3,$4,$5,$6,clock_timestamp()+$7*interval '1 second',(select id from room_profiles where volume_m3=$8))`,
        [
          id,
          body.name.trim(),
          body.goal.trim(),
          source,
          deviceId,
          config,
          seconds,
          simulation ? volume : null,
        ],
      )
      await client.query(
        "insert into experiment_events(run_id,kind,details) values ($1,'start',$2)",
        [id, { message: body.name, source, ...config }],
      )
      await client.query('COMMIT')
      return Response.json({ id }, { status: 201 })
    } catch (error) {
      await client.query('ROLLBACK')
      if (started) await dispatch('experiment_stop', { id })
      throw error
    } finally {
      client.release()
    }
  } catch (error) {
    return accessErrorResponse(error) ?? errorResponse(error)
  }
}
