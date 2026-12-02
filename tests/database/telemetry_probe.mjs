import assert from 'node:assert/strict'
import { createRequire } from 'node:module'
import { PostgresTelemetryStore, TelemetryConflictError } from '../../frontend/src/server/telemetry-store.ts'
import { PostgresRepository } from '../../frontend/src/server/repository.ts'
import { frameFixture } from '../../frontend/src/server/test-fixtures/telemetry.ts'
const require = createRequire(new URL('../../frontend/package.json', import.meta.url))
const { Pool } = require('pg')
const pool = new Pool({ connectionString: process.env.DATABASE_URL })
const store = new PostgresTelemetryStore(pool)
const repository = new PostgresRepository(process.env.DATABASE_URL)

try {
  await pool.query('TRUNCATE device_telemetry_heads,device_telemetry,device_telemetry_boots RESTART IDENTITY CASCADE')
  const frame = frameFixture()
  const writes = await Promise.all(Array.from({ length: 10 }, () => store.save(frame)))
  assert.equal(writes.filter(write => !write.duplicate).length, 1)
  assert.equal(new Set(writes.map(write => write.record.id)).size, 1)
  assert.equal(new Set(writes.map(write => write.record.received_at)).size, 1)
  const conflict = frameFixture(); conflict.sensors[0].values.co2 = 3000
  await assert.rejects(store.save(conflict), TelemetryConflictError)
  // The conflicting insert rolled back; the previous head is intact.
  assert.equal((await store.latest(frame.device_id, 'real')).frame.sensors[0].values.co2, 900)
  const late = frameFixture(); late.sequence = 3; late.sampled_at = '2026-10-15T11:50:00Z'
  assert.equal((await store.save(late)).current, false)
  const reboot = frameFixture(); reboot.boot_id = 'boot-00000002'; reboot.sequence = 0; reboot.sampled_at = '2026-10-15T12:00:10Z'
  assert.equal((await store.save(reboot)).current, true)
  const replay = frameFixture(); replay.sequence = 100; replay.sampled_at = '2026-10-15T12:00:20Z'
  assert.equal((await store.save(replay)).current, false)
  const virtual = frameFixture(); virtual.data_source = 'simulator'; virtual.sensors[0].values.co2 = 7000
  await store.save(virtual)
  assert.equal((await store.latest(frame.device_id, 'real')).frame.boot_id, reboot.boot_id)
  assert.equal((await store.latest(frame.device_id, 'simulator')).frame.sensors[0].values.co2, 7000)
  assert.equal(await store.prune(new Date(Date.now() + 60000)), 3)
  assert.equal((await store.latest(frame.device_id, 'real')).frame.boot_id, reboot.boot_id)
  // Retired boot identity survives raw-data pruning.
  replay.sequence = 101
  assert.equal((await store.save(replay)).current, false)
  await pool.query("DELETE FROM predictions WHERE ingest_key LIKE 'db-telemetry-%'")
  await pool.query("DELETE FROM recommendations WHERE ingest_key LIKE 'db-telemetry-%'")
  await pool.query("DELETE FROM measurements WHERE ingest_key LIKE 'db-telemetry-%'")
  const input = { ingestKey: 'db-telemetry-measurement', dataSource: 'real', timestamp: new Date(Date.now() - 2000), outdoorSampledAt: new Date(Date.now() - 8000), indoor: { co2: 900, temperature: 23, humidity: 45, pm25: 8 }, outdoor: { temperature: 15, humidity: 50, pm25: 12 }, windowOpen: false }
  const measurements = await Promise.all(Array.from({ length: 10 }, () => repository.createMeasurement(input)))
  assert.equal(new Set(measurements.map(row => row.id)).size, 1)
  assert.equal(measurements[0].outdoorSampledAt.toISOString(), input.outdoorSampledAt.toISOString())
  await assert.rejects(repository.createMeasurement({ ...input, indoor: { ...input.indoor, co2: 3000 } }), /другим содержимым/)
  await assert.rejects(repository.createMeasurement({ ...input, ingestKey: 'db-telemetry-future', timestamp: new Date(Date.now() + 6000) }), /будущем/)
  const forecast = { ingestKey: 'db-telemetry-prediction', measurementId: measurements[0].id, sourceTimestamp: input.timestamp, targetTime: new Date(Date.now() + 900000), predictedCo2: 1000, modelName: 'test', modelVersion: 'test', dataSource: 'real' }
  const forecasts = await Promise.all(Array.from({ length: 5 }, () => repository.createPrediction(forecast)))
  assert.equal(new Set(forecasts.map(row => row.id)).size, 1)
  await repository.setPredictionOutcome(measurements[0].id, 'unavailable', 'late concurrent failure', 'test')
  assert.equal((await pool.query('SELECT prediction_status FROM measurements WHERE id=$1', [measurements[0].id])).rows[0].prediction_status, 'ready')
  const draft = { ingestKey: 'db-telemetry-recommendation', measurementId: measurements[0].id, type: 'normal', message: 'without forecast', durationMinutes: null, reason: 'test', forecastUsed: false }
  const initial = await repository.createRecommendation(draft)
  const improved = await repository.createRecommendation({ ...draft, type: 'forecast_warning', message: 'with forecast', forecastUsed: true })
  assert.equal(improved.id, initial.id)
  const downgrade = await repository.createRecommendation(draft)
  assert.equal(downgrade.message, 'with forecast')
  const deviceId = 'db-telemetry-controller'
  await pool.query('DELETE FROM actuator_commands WHERE device_id=$1', [deviceId])
  await pool.query('DELETE FROM actuator_states WHERE device_id=$1', [deviceId])
  await repository.reportControlState({ deviceId, timestamp: new Date(), reported: { exhaustOn: true, intakeOn: true, windowOpen: true }, appliedCommandIds: [] })
  const [command] = await repository.queueControlCommands([{ deviceId, target: 'window', desiredState: false, source: 'manual', reason: 'test', batchId: 'db-telemetry-batch' }])
  const unknown = await repository.reportControlState({ deviceId, timestamp: new Date(Date.now() + 1000), knownTargets: [], reported: { exhaustOn: false, intakeOn: false, windowOpen: false }, appliedCommandIds: [command.id] })
  assert.equal(unknown.reported.windowOpen, true)
  assert.deepEqual(unknown.knownTargets, [])
  assert.equal((await repository.listPendingControlCommands(deviceId, 20)).length, 1)
  await repository.reportControlState({ deviceId, timestamp: new Date(Date.now() + 2000), knownTargets: ['window'], reported: { exhaustOn: false, intakeOn: false, windowOpen: false }, appliedCommandIds: [command.id] })
  assert.equal((await repository.listPendingControlCommands(deviceId, 20)).length, 0)
  await assert.rejects(repository.reportControlState({ deviceId, timestamp: new Date(Date.now() + 6000), reported: { exhaustOn: false, intakeOn: false, windowOpen: false }, appliedCommandIds: [] }), /будущем/)
  // Reproduce an old poisoned record without accepting a new future heartbeat.
  await pool.query("UPDATE actuator_states SET last_reported_at=clock_timestamp()+interval '1 year',window_open_since=clock_timestamp()+interval '1 year',ventilation_started_at=clock_timestamp()+interval '1 year' WHERE device_id=$1", [deviceId])
  const recovered = await repository.reportControlState({ deviceId, timestamp: new Date(), reported: { exhaustOn: true, intakeOn: true, windowOpen: true }, appliedCommandIds: [] })
  assert.ok(recovered.lastReportedAt.getTime() <= Date.now() + 5000)
  assert.ok(recovered.windowOpenSince.getTime() <= Date.now() + 5000)
  assert.ok(recovered.ventilationStartedAt.getTime() <= Date.now() + 5000)
  await repository.activateMode(deviceId, 'simulator')
  const [virtualCommand] = await repository.queueControlCommands([{ deviceId, target: 'intake', desiredState: true, source: 'manual', reason: 'test', batchId: 'db-telemetry-mode' }])
  await pool.query("INSERT INTO notification_events (event_key,device_id,kind,message,delivery_status,next_attempt_at) VALUES ('db-telemetry-mode-event',$1,'co2_high','test-only virtual alert','pending',clock_timestamp()) ON CONFLICT (event_key) DO UPDATE SET delivery_status='pending'", [deviceId])
  await repository.activateMode(deviceId, 'real')
  assert.equal((await repository.getControlBatch(deviceId, virtualCommand.id))[0].status, 'cancelled')
  assert.deepEqual((await repository.getControlState(deviceId)).knownTargets, [])
  assert.deepEqual((await repository.getControlState(deviceId)).recentCommands, [])
  assert.equal(await repository.getLatestControlCommand(deviceId, 'intake'), null)
  assert.equal((await pool.query("SELECT delivery_status FROM notification_events WHERE event_key='db-telemetry-mode-event'")).rows[0].delivery_status, 'disabled')
  assert.equal((await repository.listMeasurements({ dataSource: 'real', limit: 100 })).some(row => row.id === measurements[0].id), true)
  const [physicalCommand] = await repository.queueControlCommands([{ deviceId, target: 'window', desiredState: false, source: 'manual', reason: 'test', batchId: 'db-telemetry-real' }])
  await Promise.all(Array.from({ length: 5 }, () => repository.activateMode(deviceId, 'real')))
  assert.equal((await repository.getControlBatch(deviceId, physicalCommand.id))[0].status, 'pending')
  const unsynced = frameFixture(); unsynced.boot_id='boot-00000003'; unsynced.sampled_at=null; unsynced.controller.clock_synced=false
  assert.equal((await store.save(unsynced)).current,true)
  const archived=frameFixture(); archived.boot_id='boot-archive-unknown'; archived.sequence=1000
  assert.equal((await store.save(archived,'archive')).current,false)
  assert.equal((await store.latest(frame.device_id,'real')).frame.boot_id,unsynced.boot_id)
  const beforeArchive=await repository.getLatestMeasurement('real')
  const historyOnly=await repository.createMeasurement({timestamp:new Date(Date.now()+1000),dataSource:'real',historicalOnly:true,ingestKey:'db-historical-only',indoor:{co2:9000,temperature:23,humidity:45,pm25:5},outdoor:{temperature:18,humidity:50,pm25:8},windowOpen:false})
  assert.equal((await repository.getLatestMeasurement('real'))?.id,beforeArchive?.id)
  assert.equal((await repository.listMeasurements({dataSource:'real',limit:100})).some(row=>row.id===historyOnly.id),true)
  // Replay ten minutes of queued five-second samples while live telemetry resumes.
  const queueStart = Date.parse('2026-10-15T12:10:00Z')
  const queuedCount = 120
  const queueDevice = 'db-telemetry-backfill'
  const queueFrame = sequence => ({
    ...frameFixture(),
    device_id: queueDevice,
    sequence,
    sampled_at: new Date(queueStart + sequence * 5000).toISOString(),
  })
  const live = queueFrame(queuedCount)
  await store.save(live)
  for (let next = queuedCount; next > 0; next -= 10) {
    // Deliver newest archive frames first, twice each, as after a lost response.
    const frames = Array.from({ length: 10 }, (_, offset) => queueFrame(next - 1 - offset))
    const writes = await Promise.all(frames.flatMap(frame => [store.save(frame, 'archive'), store.save(frame, 'archive')]))
    assert.equal(writes.filter(write => !write.duplicate).length, frames.length)
    assert.ok(writes.every(write => write.current === false))
    if (next === queuedCount / 2) {
      assert.equal((await store.save(queueFrame(queuedCount + 1))).current, true)
    }
  }

  const latest = await store.latest(queueDevice, 'real')
  assert.equal(latest.frame.sequence, queuedCount + 1)
  const history = await store.history(queueDevice, 'real', new Date(queueStart), new Date(latest.frame.sampled_at), queuedCount + 3)
  assert.deepEqual(history.map(record => record.frame.sequence), Array.from({ length: queuedCount + 2 }, (_, sequence) => sequence))
  assert.equal(history.filter(record => record.delivery_kind === 'archive').length, queuedCount)
  console.log('telemetry: passed (concurrency, retry, conflict rollback, late history, reboot, isolation, pruning, archive burst)')
} finally { await repository.close(); await pool.end() }
