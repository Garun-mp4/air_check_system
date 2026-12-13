export const scenarios = {
  normal_room: 'Обычные условия',
  co2_buildup: 'Рост CO₂',
  high_occupancy: 'Много людей',
  clean_outdoor_air: 'Чистый наружный воздух',
  polluted_outdoor_air: 'Загрязнение снаружи',
  cold_weather: 'Холодная погода',
  high_indoor_pm25: 'Повышенный PM2.5',
  sensor_failure: 'Отказ датчика',
  backend_offline: 'Потеря и восстановление связи',
  partial: 'Работает только вытяжка',
}
export const policies = {
  observe: 'Без автоматических команд',
  threshold: 'Только по порогам',
  forecast: 'Пороги и доступный прогноз',
}
export type ExperimentConfig = {
  scenario: keyof typeof scenarios
  policy: keyof typeof policies
  seconds: number
  speed: number
  co2: number
  volume: number
}
export type Run = {
  id: string
  name: string
  goal: string
  source: 'real' | 'simulator'
  device_id: string
  started_at: string
  ended_at: string
  active: boolean
  config: Partial<ExperimentConfig> & {
    model?: string
    normal: number
    critical: number
    horizon: number
    run_id?: string
    conditions?: object
  }
}
export type RecordedEvent = {
  id: string
  at: string
  kind: string
  details: {
    id?: number
    time?: string
    target?: string
    co2?: number
    pm25?: number
    temperature?: number
    humidity?: number
    window?: boolean
    fans?: boolean | null
    limit?: number
    message?: string
    reason?: string
    status?: string
    desired?: boolean
    version?: string
    created?: string
    ack?: string
    people?: number|null
    volumeM3?: number
    sequence?: number
    actuators?: {
      window: {position_percent: number|null;position_quality:string}
      intake: {status:string;rpm:number|null}
      exhaust: {status:string;rpm:number|null}
    }
    sensors?: { sensor_id: string; status: string }[]
  }
}
export const eventNames: Record<string, string> = {
  room:'Помещение',
  measurement: 'Измерение',
  advice: 'Рекомендация',
  command: 'Команда',
  forecast: 'Прогноз',
  telemetry: 'Пакет',
  start: 'Начало',
  stop: 'Завершение',
}
export function eventDescription({ kind, details: d }: RecordedEvent) {
  switch (kind) {
    case 'room': return (d.people??'—')+' чел. · '+d.volumeM3+' м³'
    case 'measurement':
      return (
        (d.limit != null && d.co2 != null && d.co2 >= d.limit
          ? 'Достигнут порог · '
          : '') +
        d.co2 +
        ' ppm · ' +
        d.temperature +
        ' °C · PM2.5 ' +
        d.pm25 +
        ' мкг/м³ · ' +
        (d.window == null
          ? 'нет данных об окне'
          : d.window
            ? 'окно открыто'
            : 'окно закрыто')
      )
    case 'forecast':
      return d.co2 + ' ppm · ' + d.version + ' · цель ' + d.target
    case 'command':
      return '#' + d.id + ' ' + d.target + ' · ' + d.status + ' · ' + d.reason
    case 'advice':
      return d.message + ' · ' + d.reason
    case 'telemetry': {
      const equipment=d.actuators
      const rpm=(fan:{status:string;rpm:number|null})=>fan.status==='measured' && fan.rpm!=null ? fan.rpm+' об/мин' : 'нет подтверждения'
      const window=equipment?.window
      const position=window?.position_quality==='measured' && window.position_percent!=null ? window.position_percent+'%' : 'нет подтверждения'
      return (
        '№' +
        d.sequence +
        ' · ' +
        (d.sensors ?? []).map((s) => s.sensor_id + ' ' + s.status).join(', ') +
        (equipment ? ' · окно '+position+' · приток '+rpm(equipment.intake)+' · вытяжка '+rpm(equipment.exhaust) : '')
      )
    }
    default:
      return d.message ?? ''
  }
}
export function summarize(events: RecordedEvent[], critical: number) {
  const samples = events.filter(
    (e) => e.kind === 'measurement' && e.details.co2 != null,
  )
  let above = 0,
    fans = 0,
    fanCoverage = 0,
    covered = 0,
    peak: number | null = null,
    first: number | undefined,
    recovery: number | undefined
  let reaction: number | undefined
  let interrupted = false
  for (const [i, e] of samples.entries()) {
    const t = Date.parse(e.at),
      value = e.details.co2!
    peak = Math.max(peak ?? value, value)
    const gap =
      i + 1 < samples.length ? (Date.parse(samples[i + 1].at) - t) / 1000 : 0
    const dt = gap >= 0 && gap <= 65 ? gap : 0
    if(i>0 && first!==undefined && t-Date.parse(samples[i-1].at)>65000) interrupted=true
    covered += dt
    if (e.details.fans != null) fanCoverage += dt
    if (e.details.fans) fans += dt
    if (value >= (e.details.limit ?? critical)) {
      first ??= t
      above += dt
    } else if (first !== undefined && !interrupted) recovery ??= (t - first) / 1000
  }
  const commands = events.filter(
    (e) => e.kind === 'command' && e.details.status === 'applied',
  )
  if (first !== undefined) {
    const beginning = first
    const match = commands.find(
      (e) =>
        e.details.desired &&
        e.details.ack &&
        e.details.created &&
        Date.parse(e.details.created) >= beginning,
    )
    if (match) reaction = (Date.parse(match.details.ack!) - beginning) / 1000
  }
  const delays = commands.flatMap((e) =>
    e.details.ack && e.details.created
      ? [(Date.parse(e.details.ack) - Date.parse(e.details.created)) / 1000]
      : [],
  )
  return {
    peak,
    above,
    fans,
    fanCoverage,
    covered,
    recovery,
    reaction,
    count: samples.length,
    ack: delays.length ? delays.reduce((a, b) => a + b) / delays.length : null,
  }
}
export function csv(events: RecordedEvent[]) {
  const quote = (v: unknown) => {
    const s = String(v ?? '')
    return (
      '"' + (/^\s*[=+@-]/.test(s) ? "'" : '') + s.replaceAll('"', '""') + '"'
    )
  }
  return (
    '\uFEFF' +
    [
      ['UTC', 'Событие', 'CO2 ppm', 'Текст', 'Данные JSON'],
      ...events.map((e) => [
        new Date(e.at).toISOString(),
        eventNames[e.kind],
        e.details.co2,
        eventDescription(e),
        JSON.stringify(e.details),
      ]),
    ]
      .map((row) => row.map(quote).join(';'))
      .join('\r\n')
  )
}
