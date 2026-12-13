export interface RoomProfile {
  id: string
  name: string
  kind: string
  length: number
  width: number
  height: number
  volumeOverride: number | null
  volumeM3: number
  typical: number
  maximum: number
  manual: number
  mode: 'simulation' | 'manual' | 'camera'
  generationLph: number
  outdoorCo2: number
  infiltration: number
  intake: number
  exhaust: number
  windowFlow: number
  filter: number
  interval: number
  resolution: number
  quality: number
}

export const reference: RoomProfile = {
  id: 'reference',
  name: 'Стенд R02',
  kind: 'Макет',
  length: 6,
  width: 4.2,
  height: 3.2,
  volumeOverride: 48,
  volumeM3: 48,
  typical: 1,
  maximum: 8,
  manual: 1,
  mode: 'simulation',
  generationLph: 18,
  outdoorCo2: 420,
  infiltration: 0.3,
  intake: 60,
  exhaust: 60,
  windowFlow: 180,
  filter: 82,
  interval: 1000,
  resolution: 640,
  quality: 14,
}
export const templates = [
  ['Небольшая комната', 3, 3, 2.6, 1, 3],
  ['Спальня', 4, 3.5, 2.7, 2, 4],
  ['Кабинет', 5, 4, 2.8, 3, 8],
  ['Аудитория', 9, 7, 3.2, 20, 30],
  ['Офис', 8, 5, 3, 8, 15],
  ['CAD R02', 6, 4.2, 3.2, 1, 8],
] as const
export const bounds = {
  length: [3, 20],
  width: [2.4, 20],
  height: [2.4, 6],
  typical: [0, 50],
  maximum: [1, 50],
  manual: [0, 50],
  generationLph: [5, 90],
  outdoorCo2: [300, 2000],
  infiltration: [0, 5],
  intake: [0, 2000],
  exhaust: [0, 2000],
  windowFlow: [0, 2000],
  filter: [0, 100],
  interval: [500, 5000],
  resolution: [320, 800],
  quality: [8, 35],
} as const
export function parseProfile(value: unknown, real: boolean): RoomProfile | null {
  if (!value || typeof value !== 'object') return null
  const p = value as RoomProfile
  if (
    typeof p.id !== 'string' ||
    !/^[a-z0-9-]{1,48}$/.test(p.id) ||
    ![p.name, p.kind].every((v) => typeof v === 'string' && v.trim().length && v.length <= 60) ||
    !['manual', 'camera', ...(real ? [] : ['simulation'])].includes(p.mode)
  )
    return null
  for (const key of Object.keys(bounds) as (keyof typeof bounds)[]) {
    const [min, max] = bounds[key]
    if (!Number.isFinite(p[key]) || p[key] < min || p[key] > max) return null
  }
  if (
    ![p.typical, p.maximum, p.manual, p.interval, p.quality].every(Number.isInteger) ||
    ![320, 640, 800].includes(p.resolution) ||
    p.typical > p.maximum ||
    p.manual > p.maximum
  )
    return null
  const volume = p.volumeOverride === null ? p.length * p.width * p.height : p.volumeOverride
  if (!Number.isFinite(volume) || volume < 5 || volume > 3000) return null
  return {
    ...Object.fromEntries(Object.keys(reference).map((k) => [k, p[k as keyof RoomProfile]])),
    volumeM3: Math.round(volume * 100) / 100,
  } as RoomProfile
}

export interface RoomReading {
  profileId: string
  deviceId: string
  name: string
  people: number | null
  actualPeople: number | null
  cameraPeople: number | null
  virtualPeople?: number | null
  virtualTrial?: string
  cameraStatus: string
  cameraAt: string | null
  confidence: number | null
  source: string
  volumeM3: number
  flowM3h: number | null
  generationLph: number
  outdoorCo2: number
  speed: number
  windowPercent: number | null
  cameraConfidence: number | null
  model?: string
  inferenceMs?: number
  at: string
}
export function balance(
  co2: number,
  minutes: number,
  r: Pick<RoomReading, 'people' | 'generationLph' | 'volumeM3' | 'outdoorCo2' | 'flowM3h'>,
) {
  if (r.people === null || r.flowM3h === null) return null
  const rate = r.flowM3h / r.volumeM3
  const change = (r.people * r.generationLph * 1000) / r.volumeM3 + rate * (r.outdoorCo2 - co2)
  return co2 + change * (rate === 0 ? minutes / 60 : -Math.expm1((-rate * minutes) / 60) / rate)
}
export function minutesToTarget(co2: number, target: number, r: RoomReading) {
  if (r.people === null || r.flowM3h === null) return null
  if (target === co2) return 0
  const rate = r.flowM3h / r.volumeM3
  const change = (r.people * r.generationLph * 1000) / r.volumeM3 + rate * (r.outdoorCo2 - co2)
  const t = (target - co2) / change
  if (!Number.isFinite(t) || t < 0 || t * rate >= 1) return null
  return 60 * (rate === 0 ? t : -Math.log1p(-t * rate) / rate)
}
export function roomForecast(m: { room?: RoomReading; indoor: { co2: number } }, minutes = 15) {
  const r = m.room
  if (!r || r.speed !== 1 || r.people === null || (r.source === 'camera' && (r.confidence ?? 0) < 0.6))
    return null
  return balance(m.indoor.co2, minutes, r)
}
export function riskReason(r: RoomReading, ppm: number) {
  return (
    'По балансу воздуха через 15 мин ожидается ' +
    Math.round(ppm) +
    ' ppm. В помещении ' +
    r.people +
    ' чел., объём ' +
    r.volumeM3 +
    ' м³, расход ' +
    Math.round(r.flowM3h ?? 0) +
    ' м³/ч.'
  )
}
