import { balance, type RoomProfile } from './room'

export type StudyInput = {
  study: 1 | 2 | 6
  initial: number
  minutes: number
  limit: number
  people: number
  volumes: number[]
  counts: number[]
}
export type Series = {
  label: string
  volume: number
  people: number
  values: number[]
  peak: number
  above: number
  runtime: number
  switches: number
}
export type Batch = StudyInput & {
  origin: 'calculation'
  version: string
  series: Series[]
  profile: RoomProfile
}
export type Trial = {
  study: 8
  origin: 'virtual' | 'file'
  actual: number
  count: number | null
  model: string
  inference_ms: number
  status: string
  light: string
  overlap: string
  angle: string
  confidence: number | null
  profile: RoomProfile
}
export type StudyRow = { id: string; recorded_at: string; report: Batch | Trial }

export function runBatch(input: StudyInput, profile: RoomProfile): Batch | null {
  const { study, initial, minutes, limit, people, volumes, counts } = input
  if (
    ![1, 2, 6].includes(study) ||
    ![initial, minutes, limit, people].every(Number.isInteger) ||
    minutes < 15 ||
    minutes > 480 ||
    initial < 300 ||
    initial > 5000 ||
    limit < 500 ||
    limit > 3000 ||
    people < 0 ||
    people > 50 ||
    !Array.isArray(volumes) ||
    !Array.isArray(counts) ||
    [volumes, counts].some((a) => a.length < 2 || a.length > 8) ||
    !volumes.every((v) => Number.isFinite(v) && v >= 5 && v <= 3000) ||
    !counts.every((n) => Number.isInteger(n) && n >= 0 && n <= 50)
  )
    return null
  const series: Series[] = []
  function run(
    volume: number,
    n: number,
    label: string,
    policy: 'off' | 'threshold' | 'trend' | 'balance' = 'off',
  ) {
    let co2 = initial,
      on = false,
      switched = -5,
      above = 0,
      runtime = 0,
      switches = 0
    const values = [co2]
    const base = volume * profile.infiltration
    const fan = Math.max(profile.intake, profile.exhaust)
    const advance = (flowM3h: number, t: number) =>
      balance(co2, t, { ...profile, volumeM3: volume, people: n, flowM3h })!
    for (let i = 0; i < minutes; i++) {
      const trend = i >= 5 ? co2 + 3 * (co2 - values[i - 5]) : co2
      const forecast = policy === 'trend' ? trend : policy === 'balance' ? advance(base, 15) : co2
      if (policy !== 'off' && i - switched >= 5) {
        const next: boolean = on
          ? co2 >= limit - 150 || forecast >= limit
          : co2 >= limit || forecast >= limit
        if (on !== next) {
          switched = i
          on = next
          switches++
        }
      }
      if (on) runtime++
      co2 = advance(base + (on ? fan : 0), 1)
      if (co2 >= limit) above++
      values.push(Math.round(co2 * 100) / 100)
    }
    series.push({
      label,
      volume,
      people: n,
      values,
      peak: Math.max(...values),
      above,
      runtime,
      switches,
    })
  }
  if (study === 1) volumes.forEach((v) => run(v, people, v + ' м³'))
  if (study === 2) counts.forEach((n) => run(profile.volumeM3, n, n + ' чел.'))
  if (study === 6) {
    run(profile.volumeM3, people, 'Без команд')
    run(profile.volumeM3, people, 'Порог', 'threshold')
    run(profile.volumeM3, people, 'Тренд за 5 мин', 'trend')
    run(profile.volumeM3, people, 'Баланс N/V', 'balance')
  }
  return {
    study,
    initial,
    minutes,
    limit,
    people,
    volumes,
    counts,
    profile,
    version: 'mass-balance-1',
    origin: 'calculation',
    series,
  }
}
export function trialStats(trials: Trial[]) {
  const errors = trials.flatMap((t) => (t.count === null ? [] : [Math.abs(t.count - t.actual)]))
  return {
    valid: errors.length,
    total: trials.length,
    mae: errors.length ? errors.reduce((a, b) => a + b, 0) / errors.length : null,
    exact: errors.filter((e) => e === 0).length,
  }
}
