// @vitest-environment node
import { it, expect, vi, afterEach, beforeEach } from 'vitest'
import { reference } from '../lib/room'
import { projectRoom } from './room'
import { frameFixture } from './test-fixtures/telemetry'
const query = vi.hoisted(() => vi.fn())
vi.mock('./auth', () => ({ getAuthPool: () => ({ query }) }))
const frame = frameFixture()
const at = Date.parse(frame.sampled_at!)
const p = { ...reference, mode: 'camera' as const }
beforeEach(() => {
  vi.useFakeTimers()
  vi.setSystemTime(at)
  query.mockReset()
})
afterEach(() => vi.useRealTimers())
function observed(count: number, age: number, status = 'ok') {
  query.mockResolvedValueOnce({
    rows: [{ captured_at: new Date(at - age), result: { count, confidence: 0.85, status } }],
  })
}
it('distinguishes confirmed empty from missing, stale, out of range and obscured images', async () => {
  observed(0, 100)
  expect(await projectRoom(frame, p, null)).toMatchObject({
    people: 0,
    source: 'camera',
    actualPeople: null,
  })
  observed(0, 15001)
  observed(18, 100)
  observed(0, 100, 'obscured')
  query.mockResolvedValueOnce({ rows: [] })
  for (let i = 0; i < 4; i++)
    expect(await projectRoom(frame, p, null)).toMatchObject({ people: null, source: 'unknown' })
})
it('uses paired flow once and keeps manual labels independent', async () => {
  const f = frameFixture()
  f.actuators.intake.rpm = f.actuators.exhaust.rpm = 1200
  observed(1, 100)
  const r = await projectRoom(f, { ...p, mode: 'manual', manual: 2 }, null)
  expect(r?.flowM3h).toBeCloseTo(74.4)
  expect(r).toMatchObject({ people: 2, actualPeople: 2, cameraPeople: 1 })
  f.actuators.intake.rpm = null
  observed(1, 100)
  expect((await projectRoom(f, p, null))?.flowM3h).toBeNull()
})
it('separates simulator truth, virtual detector and hardware count', async () => {
  const f = { ...frame, data_source: 'simulator' as const }
  observed(3, 100)
  query.mockResolvedValueOnce({ rows: [{ id: '45', detected: 1 }] })
  const sim = {
    id: 'reference',
    people: 2,
    flow: 15,
    volume: 50,
    speed: 1,
    generation: 18,
    outdoor: 420,
  }
  expect(await projectRoom(f, reference, sim)).toMatchObject({
    people: 2,
    actualPeople: 2,
    cameraPeople: 3,
    virtualPeople: 1,
    virtualTrial: '45',
  })
  expect(await projectRoom(f, reference, { ...sim, id: 'other' })).toBeUndefined()
  expect(await projectRoom(f, reference, { ...sim, volume: -1 })).toBeUndefined()
})
