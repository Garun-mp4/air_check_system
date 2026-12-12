import {
  assessSensor,
  controllerWarnings,
  type StoredTelemetry,
} from '../lib/telemetry'

const names = {
  indoor_climate: 'SCD41 · внутри',
  indoor_particles: 'SPS30 · внутри',
  outdoor_climate: 'SHT45 · снаружи',
  outdoor_particles: 'SPS30 · снаружи',
}
export default function TelemetryDiagnostics({
  telemetry,
}: {
  telemetry?: StoredTelemetry | null
}) {
  if (!telemetry) return null
  const controller = telemetry.frame.controller
  return (
    <details className="dashboard-card telemetry-diagnostics">
      <summary>Диагностика · {telemetry.frame.device_id}</summary>
      <p>
        Получено сервером:{' '}
        {new Date(telemetry.received_at).toLocaleString('ru-RU')}. Последние
        исправные значения при отказе сохранены отдельно и не считаются
        текущими.
      </p>
      <dl>
        {telemetry.frame.sensors.map((sensor) => {
          const status = assessSensor(
            sensor,
            Date.now(),
            telemetry.frame.controller.clock_synced,
          )
          return (
            <div key={sensor.sensor_id}>
              <dt>{names[sensor.sensor_id]}</dt>
              <dd>
                {status.message}
                {!status.usable && sensor.last_good_at
                  ? ` · последнее измерение ${new Date(sensor.last_good_at).toLocaleString('ru-RU')}: ${Object.entries(
                      sensor.values,
                    )
                      .map(([key, value]) => `${key} ${value ?? '—'}`)
                      .join(', ')}`
                  : ''}
                {sensor.consecutive_failures
                  ? ` · ошибок подряд: ${sensor.consecutive_failures}`
                  : ''}
              </dd>
            </div>
          )
        })}
      </dl>
      <dl>
        <div>
          <dt>Контроллер · uptime</dt>
          <dd>
            {Math.floor(controller.uptime_ms / 1000)} с ·{' '}
            {controller.firmware_version}
          </dd>
        </div>
        <div>
          <dt>Свободная память / минимум</dt>
          <dd>
            {controller.free_heap ?? '—'} /{' '}
            {controller.minimum_free_heap ?? '—'} байт
          </dd>
        </div>
        {Object.entries(controller.stack_watermarks ?? {}).map(
          ([task, bytes]) => (
            <div key={task}>
              <dt>Стек {task}: минимум свободного</dt>
              <dd>{bytes ?? '—'} байт</dd>
            </div>
          ),
        )}
      </dl>
      {telemetry.frame.controller.sd_status ? (
        <p>
          SD: {telemetry.frame.controller.sd_status} · в журнале{' '}
          {telemetry.frame.controller.sd_backlog ?? '—'} пакетов
        </p>
      ) : null}
      {telemetry.frame.edge_forecast ? (
        <p>
          Локальный кандидат ESP32 · +
          {telemetry.frame.edge_forecast.horizon_minutes} мин:{' '}
          {telemetry.frame.edge_forecast.predicted_co2 ??
            'недостаточно достоверных признаков'}{' '}
          ppm · вычисление {telemetry.frame.edge_forecast.inference_us} мкс.
          Модель {telemetry.frame.edge_forecast.model_sha256.slice(0, 12)}.
          Показание относится ко времени этого пакета.
        </p>
      ) : null}
      {controllerWarnings(telemetry.frame).map((warning) => (
        <p className="control-feedback" key={warning}>
          {warning}
        </p>
      ))}
    </details>
  )
}

const deviceIds = {
  indoor_climate: 'sensor.scd41.indoor',
  indoor_particles: 'sensor.sps30.indoor',
  outdoor_climate: 'sensor.sht45.outdoor',
  outdoor_particles: 'sensor.sps30.outdoor',
}

export function SensorHealth({
  telemetry,
}: {
  telemetry?: StoredTelemetry | null
}) {
  if (!telemetry)
    return (
      <p className="access-note">
        Нет данных о состоянии отдельных датчиков.{' '}
        <a href="/simulator?device=sensor.scd41.indoor">
          Найти датчик CO₂ в 3D →
        </a>
      </p>
    )
  const frame = telemetry.frame
  return (
    <section aria-label="Состояние датчиков" className="sensor-health">
      {frame.sensors.map((sensor) => {
        const state = assessSensor(
          sensor,
          Date.now(),
          frame.controller.clock_synced,
        )
        return (
          <div key={sensor.sensor_id}>
            <a
              className="sensor-link"
              href={'/simulator?device=' + deviceIds[sensor.sensor_id]}
            >
              {names[sensor.sensor_id]} · 3D ↗
            </a>
            <span>
              <i
                className={
                  'status-dot status-dot-' +
                  (state.usable ? 'success' : 'warning')
                }
              />{' '}
              {state.message}
            </span>
            <span>
              {state.ageMs == null ||
              state.ageMs < -5000 ||
              !frame.controller.clock_synced
                ? 'Время не подтверждено'
                : 'Измерено ' +
                  Math.max(0, Math.floor(state.ageMs / 1000)) +
                  ' с назад'}
            </span>
          </div>
        )
      })}
    </section>
  )
}
