import { describe, it, expect } from 'vitest'
import {
  balance,
  minutesToTarget,
  parseProfile,
  reference,
  roomForecast,
  type RoomReading,
} from './room'
import { runBatch, trialStats, type StudyInput, type Trial } from './studies'

const reading: RoomReading = {
  profileId: 'r',
  name: 'test',
  deviceId: 'd',
  people: 2,
  actualPeople: 2,
  cameraPeople: null,
  cameraStatus: 'offline',
  cameraAt: null,
  confidence: null,
  source: 'simulation',
  volumeM3: 48,
  flowM3h: 0,
  generationLph: 18,
  outdoorCo2: 420,
  speed: 1,
  windowPercent: 0,
  cameraConfidence: null,
  at: '2026-12-01T00:00:00Z',
}
describe('room balance', () => {
  it('distinguishes manual effective volume from geometry and rejects impossible profiles', () => {
    expect(parseProfile(reference, false)?.volumeM3).toBe(48)
    expect(parseProfile({ ...reference, volumeOverride: null, volumeM3: 3 }, false)?.volumeM3).toBe(
      80.64,
    )
    expect(parseProfile(reference, true)).toBeNull()
    for (const patch of [
      { typical: 9 },
      { length: 2 },
      { filter: 101 },
      { volumeOverride: 0 },
      { manual: 0.5 },
      { exhaust: NaN },
    ]) {
      expect(parseProfile({ ...reference, ...patch }, false)).toBeNull()
    }
  })
  it('uses litres/hour, respects the zero-flow limit, and solves threshold time', () => {
    expect(balance(500, 60, reading)).toBe(1250)
    expect(balance(500, 60, { ...reading, flowM3h: 1e-10 })).toBeCloseTo(1250)
    expect(balance(500, 60, { ...reading, volumeM3: 96 })).toBe(875)
    const vent = { ...reading, flowM3h: 48 }
    expect(minutesToTarget(500, balance(500, 15, vent)!, vent)).toBeCloseTo(15)
    expect(minutesToTarget(500, 1200, vent)).toBeNull()
    expect(balance(500, 15, { ...reading, people: null })).toBeNull()
    expect(balance(500, 15, { ...reading, people: 0 })).toBe(500)
  })
  it('does not trust transient vision, unconfirmed airflow or accelerated time for early commands', () => {
    for (const patch of [{ source: 'camera', confidence: 0.4 }, { speed: 60 }, { flowM3h: null }]) {
      expect(roomForecast({ indoor: { co2: 700 }, room: { ...reading, ...patch } })).toBeNull()
    }
  })
})
const config: StudyInput = {
  study: 1,
  initial: 650,
  limit: 1000,
  minutes: 120,
  people: 3,
  counts: [0, 1, 2],
  volumes: [24, 48, 96],
}
it('isolates factors and gives paired reproducible controller runs', () => {
  const batch = runBatch(config, reference)!
  expect(batch.series[0].peak).toBeGreaterThan(batch.series[2].peak)
  const n = runBatch({ ...config, study: 2 }, reference)!
  expect(n.series[0].peak).toBeLessThan(n.series[2].peak)
  const c = runBatch({ ...config, study: 6 }, reference)!
  expect(c.series).toHaveLength(4)
  expect(c.series[3].above).toBeLessThan(c.series[0].above)
  expect(c).toEqual(runBatch({ ...config, study: 6 }, reference))
  expect(runBatch({ ...config, counts: [1, NaN] }, reference)).toBeNull()
})
it('reports missing detections separately from zero and errors', () => {
  expect(
    trialStats([
      { count: null, actual: 2 },
      { count: 0, actual: 2 },
      { count: 1, actual: 1 },
    ] as Trial[]),
  ).toEqual({ total: 3, valid: 2, mae: 1, exact: 1 })
})
