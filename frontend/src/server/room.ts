import type { TelemetryFrame } from '../lib/telemetry'
import { reference, type RoomProfile, type RoomReading } from '../lib/room'
import { getAuthPool } from './auth'
import { activeDataSource } from './runtime-mode'
import { getConfig } from './config'

export const roomKey = () => [getConfig().deviceId, activeDataSource()]
export async function roomProfiles() {
  const rows = await getAuthPool().query<{ profile: RoomProfile; active: boolean }>(
    'SELECT profile,active FROM room_settings WHERE device_id=$1 AND source=$2 ORDER BY active DESC,changed_at DESC',
    roomKey(),
  )
  const profiles = rows.rows.map((row) => row.profile)
  if (!profiles.some((p) => p.id === reference.id))
    profiles.push({ ...reference, mode: activeDataSource() === 'real' ? 'camera' : 'simulation' })
  return profiles
}

export async function saveProfile(p: RoomProfile) {
  const client = await getAuthPool().connect()
  const key = roomKey()
  try {
    await client.query('BEGIN')
    await client.query('SELECT pg_advisory_xact_lock(hashtext($1))', ['experiment:' + key[0]])
    const run = await client.query(
      'SELECT 1 FROM experiment_runs WHERE device_id=$1 AND source=$2 AND stopped_at IS NULL AND deadline>now()',
      key,
    )
    if (run.rowCount) {
      await client.query('ROLLBACK')
      return false
    }
    await client.query(
      'UPDATE room_settings SET active=false WHERE device_id=$1 AND source=$2 AND active',
      key,
    )
    await client.query(
      `INSERT INTO room_settings(device_id,source,profile_id,profile,active) VALUES ($1,$2,$3,$4,true)
      ON CONFLICT(device_id,source,profile_id) DO UPDATE SET profile=$4,active=true,changed_at=clock_timestamp()`,
      [...key, p.id, p],
    )
    await client.query('COMMIT')
    return true
  } catch (e) {
    await client.query('ROLLBACK')
    throw e
  } finally {
    client.release()
  }
}

export type Detection = {
  count: number | null
  confidence: number | null
  status: string
  model: string
  inference_ms: number
}
export async function cameraReading(profile: RoomProfile, at = Date.now()) {
  const { rows } = await getAuthPool().query<{ result: Detection; captured_at: Date }>(
    'SELECT result,captured_at FROM room_camera WHERE device_id=$1 AND captured_at<=to_timestamp($2/1000.0)',
    [roomKey()[0], at],
  )
  const row = rows[0]
  const fresh = row && at - row.captured_at.getTime() <= Math.max(10000, profile.interval * 3)
  const d = row?.result
  const cameraStatus = !fresh
    ? 'offline'
    : d.status !== 'ok'
      ? d.status
      : d.count === null || d.count > profile.maximum
        ? 'uncertain'
        : 'ready'
  return {
    cameraStatus,
    cameraPeople: cameraStatus === 'ready' ? d.count : null,
    cameraAt: row?.captured_at.toISOString() ?? null,
    cameraConfidence: fresh ? d.confidence : null,
    model: d?.model,
    inferenceMs: d?.inference_ms,
  }
}

export function simulationSample(input: unknown) {
  if (!input || typeof input !== 'object') return null
  const v = input as Record<string, number> & { id: string }
  if (
    ![v.people, v.flow, v.volume, v.generation, v.outdoor, v.speed].every(Number.isFinite) ||
    !Number.isInteger(v.people) ||
    v.people < 0 ||
    v.people > 50 ||
    v.volume < 5 ||
    v.volume > 3000 ||
    v.flow < 0 ||
    v.flow > 30000 ||
    v.generation < 0 ||
    v.generation > 120 ||
    v.outdoor < 0 ||
    v.outdoor > 5000 ||
    v.speed < 1 ||
    v.speed > 60
  )
    return null
  return v
}
export async function projectRoom(
  frame: TelemetryFrame,
  p: RoomProfile,
  input: unknown,
): Promise<RoomReading | undefined> {
  if (!frame.sampled_at) return
  const at = Date.parse(frame.sampled_at)
  if (Math.abs(Date.now() - at) > 30000) return
  const sim = frame.data_source === 'simulator' ? simulationSample(input) : null
  if (frame.data_source === 'simulator' && (!sim || sim.id !== p.id)) return
  const camera = await cameraReading(p, at)
  // Pair only *completed* simulator trials. Hardware in another room is not a label for a render.
  const trial = sim
    ? (
        await getAuthPool().query(
          `SELECT id, report->'count' AS detected FROM room_studies
    WHERE device_id=$1 AND source='simulator' AND profile_id=$2 AND report->>'origin'='virtual'
      AND recorded_at BETWEEN to_timestamp($3/1000.0)-interval '10 seconds' AND to_timestamp($3/1000.0)
    ORDER BY id DESC LIMIT 1`,
          [frame.device_id, p.id, at],
        )
      ).rows[0]
    : undefined
  const { intake, exhaust, window } = frame.actuators
  const measured =
    frame.controller.outputs_commissioned &&
    intake.status === 'measured' &&
    exhaust.status === 'measured' &&
    intake.rpm !== null &&
    exhaust.rpm !== null &&
    window.position_percent !== null
  const flowM3h =
    sim?.flow ??
    (measured
      ? p.infiltration * p.volumeM3 +
        Math.max((intake.rpm ?? 0) > 0 ? p.intake : 0, (exhaust.rpm ?? 0) > 0 ? p.exhaust : 0) +
        (p.windowFlow * (window.position_percent ?? 0)) / 100
      : null)
  const actualPeople = sim?.people ?? (p.mode === 'manual' ? p.manual : null)
  const people = p.mode === 'camera' ? camera.cameraPeople : actualPeople
  return {
    ...camera,
    ...(sim ? { virtualPeople: trial?.detected ?? null, virtualTrial: trial?.id } : {}),
    profileId: p.id,
    deviceId: frame.device_id,
    name: p.name,
    at: frame.sampled_at,
    actualPeople,
    people,
    source: people === null ? 'unknown' : p.mode,
    confidence: p.mode === 'camera' ? camera.cameraConfidence : null,
    volumeM3: sim?.volume ?? p.volumeM3,
    outdoorCo2: sim?.outdoor ?? p.outdoorCo2,
    generationLph: sim?.generation ?? p.generationLph,
    speed: sim?.speed ?? 1,
    windowPercent: window.position_percent,
    flowM3h,
  }
}

export async function recordStudy(profile: RoomProfile, report: object) {
  await getAuthPool().query(
    'INSERT INTO room_studies(device_id,source,profile_id,report) VALUES ($1,$2,$3,$4)',
    [...roomKey(), profile.id, { ...report, profile }],
  )
}
