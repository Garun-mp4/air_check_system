import type { Measurement } from './types'

export const FEATURE_NAMES = [
  'current_co2',
  'indoor_temperature',
  'indoor_humidity',
  'indoor_pm25',
  'outdoor_temperature',
  'outdoor_humidity',
  'outdoor_pm25',
  'window_open',
  'co2_change_5min',
  'co2_change_10min',
  'hour',
] as const

export const PREDICTION_HORIZON_MS = 15 * 60 * 1000
export const MAX_LOOKBACK_GAP_MS = 2 * 60 * 1000

export type FeatureName = (typeof FEATURE_NAMES)[number]

type ForecastContext = {
  room?: Measurement['room']
  weekday?: number
  people_change_5min?: number | null
  ventilation_on?: boolean | null
  lookback_minutes?: number
}

export type FeatureVector = ForecastContext & {
  [Key in FeatureName]: number
}

export class FeatureError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'FeatureError'
  }
}

export class InsufficientHistoryError extends FeatureError {
  constructor(message = 'Недостаточно истории для построения признаков') {
    super(message)
    this.name = 'InsufficientHistoryError'
  }
}

export interface MlPredictionPayload extends ForecastContext {
  data_source?: 'real' | 'simulator' | 'unknown'
  schema_version?: 1
  horizon_minutes?: 15 | 20
  co2: number
  temperature: number
  humidity: number
  indoor_pm25: number
  outdoor_temperature: number
  outdoor_humidity: number
  outdoor_pm25: number
  window_open: boolean
  co2_change_5min: number
  co2_change_10min: number
  hour: number
}

function sortMeasurements(measurements: Measurement[]): Measurement[] {
  return [...measurements].sort(
    (left, right) =>
      left.timestamp.getTime() - right.timestamp.getTime() ||
      left.id - right.id,
  )
}

function measurementAtOrBefore(
  records: Measurement[],
  targetTime: number,
): Measurement | null {
  for (let index = records.length - 1; index >= 0; index -= 1) {
    const recordTime = records[index].timestamp.getTime()
    if (recordTime > targetTime) {
      continue
    }
    if (targetTime - recordTime > MAX_LOOKBACK_GAP_MS) {
      return null
    }
    return records[index]
  }
  return null
}

export function buildFeatureVector(
  measurements: Measurement[],
  current: Measurement,
): FeatureVector {
  if (current.outdoorSampledAt) {
    const age = current.timestamp.getTime() - current.outdoorSampledAt.getTime()
    if (age < -5000 || age > 15000)
      throw new InsufficientHistoryError(
        'Наружные измерения недостоверны или устарели; прогноз не построен',
      )
  }
  const records = sortMeasurements(
    measurements.some((record) => record.id === current.id)
      ? measurements
      : [...measurements, current],
  )
  const currentIndex = records.findIndex((record) => record.id === current.id)
  const history = records.slice(0, currentIndex + 1)
  const currentTime = current.timestamp.getTime()
  const previousFive = measurementAtOrBefore(
    history,
    currentTime - 5 * 60 * 1000,
  )
  const previousTen = measurementAtOrBefore(
    history,
    currentTime - 10 * 60 * 1000,
  )

  if (!previousFive || !previousTen) {
    throw new InsufficientHistoryError()
  }

  if (
    current.room &&
    history.some(
      (record) =>
        record.timestamp >= previousTen.timestamp &&
        (record.room?.profileId !== current.room?.profileId ||
          record.room?.volumeM3 !== current.room?.volumeM3 ||
          record.room?.speed !== current.room?.speed),
    )
  )
    throw new InsufficientHistoryError(
      'Для прогноза нужны 10 минут истории без смены профиля и скорости',
    )

  return {
    ...(current.room
      ? {
          room: current.room,
          weekday: (current.timestamp.getUTCDay() + 6) % 7,
          people_change_5min:
            current.room.people != null && previousFive.room?.people != null
              ? current.room.people - previousFive.room.people
              : null,
          ventilation_on: current.ventilationOn ?? null,
          lookback_minutes:
            (currentTime - previousTen.timestamp.getTime()) / 60000,
        }
      : {}),
    current_co2: current.indoor.co2,
    indoor_temperature: current.indoor.temperature,
    indoor_humidity: current.indoor.humidity,
    indoor_pm25: current.indoor.pm25,
    outdoor_temperature: current.outdoor.temperature,
    outdoor_humidity: current.outdoor.humidity,
    outdoor_pm25: current.outdoor.pm25,
    window_open: current.windowOpen ? 1 : 0,
    co2_change_5min: current.indoor.co2 - previousFive.indoor.co2,
    co2_change_10min: current.indoor.co2 - previousTen.indoor.co2,
    hour: current.timestamp.getUTCHours(),
  }
}

export function toMlPredictionPayload(
  features: FeatureVector,
): MlPredictionPayload {
  return {
    ...(features.room
      ? {
          room: features.room,
          weekday: features.weekday,
          people_change_5min: features.people_change_5min,
          ventilation_on: features.ventilation_on,
          lookback_minutes: features.lookback_minutes,
        }
      : {}),
    co2: features.current_co2,
    temperature: features.indoor_temperature,
    humidity: features.indoor_humidity,
    indoor_pm25: features.indoor_pm25,
    outdoor_temperature: features.outdoor_temperature,
    outdoor_humidity: features.outdoor_humidity,
    outdoor_pm25: features.outdoor_pm25,
    window_open: features.window_open === 1,
    co2_change_5min: features.co2_change_5min,
    co2_change_10min: features.co2_change_10min,
    hour: features.hour,
  }
}
