'use client'
import React, { useCallback, useEffect, useState } from 'react'
type Metrics = { mae: number; rmse: number }
type Training = {
  horizon_minutes?: number
  baseline?: Metrics
  beats_baseline?: boolean
  source: string
  train_rows: number
  test_rows: number
  data_from: string
  data_to: string
  models: Record<string, Metrics>
  selected_model: string
}
type ModelStatus = {
  previous_version?: string
  configured_horizon_minutes?: number
  model: {
    status: string
    model?: string
    model_version?: string
    trained_at?: string
    training?: Training
  }
  history?: {
    id: string
    source: string
    status: string
    algorithm?:string
    rmse?:number
    baseline_rmse?:number
    finished_at: string
    horizon_minutes: number
  }[]
  job: {
    report?: Training
    id: string
    status: string
    error?: string
    source: string
  } | null
  rollback_available: boolean
  quality: {
    retention_hours: number
    timeline?: {
      target_time: string
      forecast: number
      actual: number
      source: string
      model_version: string
      horizon: number
    }[]
    archive?: {
      day: string
      source: string
      model_version: string
      horizon: number
      matches: number
      mae: number | null
    }[]
    groups: Array<
      Metrics & {
        source: string
        model_version: string
        matches: number
        total: number
        horizon: number
        pairs: number
        baseline_mae: number
        baseline_rmse: number
        paired_mae: number
        paired_rmse: number
        hits: number
        misses: number
        classified: number
      }
    >
  }
}
export default function ModelPanel({
  canTrain = false,
}: {
  canTrain?: boolean
}) {
  const [data, setData] = useState<ModelStatus | null>(null),
    [error, setError] = useState(''),
    [source, setSource] = useState('real'),
    [busy, setBusy] = useState(false)
  const [readiness, setReadiness] = useState<{
    ready: boolean
    span_hours: number
    training_rows: number
    rejected: number
    reasons: string[]
    next_steps: string[]
  } | null>(null)
  const refresh = useCallback(async () => {
    try {
      const r = await fetch('/api/v1/model', { cache: 'no-store' })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error?.message)
      setData(j.data)
      setError('')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка ML')
    }
  }, [])
  useEffect(() => {
    void refresh()
    const timer = setInterval(() => void refresh(), 5000)
    return () => clearInterval(timer)
  }, [refresh])
  async function action(action: string) {
    setBusy(true)
    try {
      const r = await fetch('/api/v1/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, source, id: data?.job?.id }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error?.message)
      if (action === 'readiness') setReadiness(j.data)
      await refresh()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Ошибка ML')
    } finally {
      setBusy(false)
    }
  }
  const working =
    busy || data?.job?.status === 'queued' || data?.job?.status === 'running'
  const training = data?.model.training
  const labels: Record<string, string> = {
    review: 'Ожидает подтверждения владельца',
    queued: 'В очереди',
    running: 'Обучение',
    succeeded: 'Обучение завершено',
    failed: 'Ошибка обучения',
  }
  const sources: Record<string, string> = {
    real: 'Реальные измерения',
    simulator: 'Синтетические данные симулятора',
    unknown: 'Старые данные: источник неизвестен',
  }
  return (
    <section
      className="card outdoor-policy extension-panel"
      aria-label="Управление ML-моделью"
    >
      <h3>ML-модель</h3>
      {error ? (
        <p role="alert" className="control-feedback">
          {error}
        </p>
      ) : null}
      {!data && !error ? <p role="status">Загрузка модели…</p> : null}
      {data ? (
        <>
          <p>
            Состояние: {data.model.status === 'ready' ? 'Готова' : 'Не обучена'}{' '}
            · Версия: {data.model.model_version ?? '—'}
            {data.model.model && <> · Алгоритм {data.model.model}</>}
            {data.previous_version && <> · Для отката {data.previous_version}</>}
          </p>
          <p>
            Обучена:{' '}
            {data.model.trained_at
              ? new Date(data.model.trained_at).toLocaleString('ru-RU')
              : '—'}
          </p>
          {training ? (
            <>
              <p>
                {sources[training.source]} · {training.train_rows} обучающих /{' '}
                {training.test_rows} проверочных строк
              </p>
              <p>
                {training.data_from} — {training.data_to}
              </p>
              <p>
                Метрики обучения: MAE{' '}
                {training.models[training.selected_model].mae.toFixed(1)} ppm ·
                RMSE {training.models[training.selected_model].rmse.toFixed(1)}{' '}
                ppm
              </p>
            </>
          ) : null}
          <p role="status">
            Последнее обучение:{' '}
            <span>
              {busy
                ? 'Отправляем запрос…'
                : data.job
                  ? labels[data.job.status]
                  : 'Обучение не запускалось'}
            </span>
          </p>
          <p>Горизонт прогноза: {data.configured_horizon_minutes ?? 15} мин.</p>
          {training?.baseline ? (
            <p>
              Baseline «текущее CO₂»: RMSE {training.baseline.rmse.toFixed(1)}{' '}
              ppm.{' '}
              {training.beats_baseline
                ? 'Модель улучшает RMSE минимум на 5%.'
                : 'Улучшение не подтверждено.'}
            </p>
          ) : null}
          {data.job?.error ? <p role="alert">{data.job.error}</p> : null}
          <p>
            Качество эксплуатации за доступные {data.quality.retention_hours} ч;
            соответствие цели ±60 секунд:
          </p>
          {data.quality.groups.length ? (
            data.quality.groups.map((g) => {
              const points =
                data.quality.timeline?.filter(
                  (p) =>
                    p.source === g.source &&
                    p.model_version === g.model_version &&
                    p.horizon === g.horizon,
                ) ?? []
              const gain =
                g.baseline_rmse > 0
                  ? 100 * (1 - g.paired_rmse / g.baseline_rmse)
                  : null
              return (
                <article
                  className="quality-group"
                  key={g.source + g.model_version + g.horizon}
                >
                  <strong>
                    {sources[g.source]} · {g.model_version} · +{g.horizon} мин
                  </strong>
                  <p>
                    {g.matches} из {g.total} сопоставлений (
                    {Math.round((100 * g.matches) / g.total)}%). Пропущено{' '}
                    {g.total - g.matches}.
                  </p>
                  {g.matches > 0 && (
                    <p>
                      MAE {g.mae.toFixed(1)} ppm · RMSE {g.rmse.toFixed(1)} ppm
                    </p>
                  )}
                  {g.pairs > 0 && (
                    <p>
                      На {g.pairs} общих парах MAE / RMSE модели{' '}
                      {g.paired_mae.toFixed(1)} / {g.paired_rmse.toFixed(1)}{' '}
                      ppm, без изменения CO₂ {g.baseline_mae.toFixed(1)} /{' '}
                      {g.baseline_rmse.toFixed(1)} ppm.
                      {gain !== null && (
                        <>
                          {' '}
                          RMSE{' '}
                          {gain > 0
                            ? 'ниже на ' + gain.toFixed(1) + '%'
                            : gain < 0
                              ? 'выше на ' + (-gain).toFixed(1) + '%'
                              : 'совпадает с базовым'}
                          .{' '}
                          {gain <= 0 &&
                            'Проверьте выборку перед повторным обучением.'}
                        </>
                      )}
                    </p>
                  )}
                  {g.classified > 0 && (
                    <p>
                      При известном пороге ({g.classified} точек) предсказано
                      превышений {g.hits}, пропущено {g.misses}.
                    </p>
                  )}
                  {points.length > 1 && <QualityPlot points={points} />}
                </article>
              )
            })
          ) : (
            <p>Подходящих фактических измерений пока нет.</p>
          )}
        </>
      ) : null}
      {data?.job?.status === 'review' && (
        <article className="quality-group">
          <h4>Кандидат · {sources[data.job.source ?? 'unknown']}</h4>
          {data.job.report && (
            <p>
              {data.job.report.selected_model} · RMSE{' '}
              {data.job.report.models[
                data.job.report.selected_model
              ].rmse.toFixed(1)}{' '}
              ppm · базовое значение {data.job.report.baseline?.rmse.toFixed(1)}{' '}
              ppm
            </p>
          )}
          <p>
            Действующая версия сохранится до подтверждения. Новое обучение
            заменит кандидата.
          </p>
          {canTrain && (
            <button
              type="button"
              className="button-primary"
              disabled={working}
              onClick={() => void action('activate')}
            >
              Активировать кандидата
            </button>
          )}
        </article>
      )}
      <details>
        <summary>Журнал обучения и архив ошибок</summary>
        {data?.history?.map((job) => (
          <p key={job.id}>
            {new Date(job.finished_at).toLocaleString('ru-RU')} ·{' '}
            {sources[job.source]} · {job.horizon_minutes} мин ·{' '}
            {labels[job.status]} · {job.id.slice(0, 8)}
            {job.rmse!=null && <> · {job.algorithm} · RMSE {job.rmse.toFixed(1)} ppm
              {job.baseline_rmse!=null && <> · базовый {job.baseline_rmse.toFixed(1)} ppm</>}</>}
          </p>
        ))}
        {data?.quality.archive?.map((row, i) => (
          <p key={i}>
            {row.day} UTC · {row.source} · {row.model_version} · +{row.horizon}{' '}
            мин · {row.matches} точек · MAE {row.mae?.toFixed(1) ?? '—'} ppm
          </p>
        ))}
      </details>
      <label>
        Данные для обучения{' '}
        <select
          value={source}
          onChange={(e) => setSource(e.target.value)}
          disabled={working || !canTrain}
        >
          {Object.entries(sources).map(([key, label]) => (
            <option key={key} value={key}>
              {key === 'simulator'
                ? 'Симулятор (синтетические)'
                : key === 'unknown'
                  ? 'Источник неизвестен'
                  : label}
            </option>
          ))}
        </select>
      </label>
      <div className="settings-form-actions">
        <button
          className="button-secondary"
          disabled={working || !canTrain || !data}
          onClick={() => void action('readiness')}
        >
          Проверить данные
        </button>
        <button
          className="button-primary"
          disabled={working || !canTrain || !data}
          onClick={() => void action('train')}
        >
          Обучить модель
        </button>
        <button
          className="button-secondary"
          disabled={working || !canTrain || !data?.rollback_available}
          onClick={() => void action('rollback')}
        >
          Вернуть предыдущую модель
        </button>
      </div>
      {readiness ? (
        <div role="status">
          <p>
            {readiness.ready
              ? 'Данные допускают обучение кандидата.'
              : 'Данные пока не готовы.'}{' '}
            {readiness.span_hours} ч · {readiness.training_rows} строк ·
            отклонено {readiness.rejected}.
          </p>
          {readiness.reasons.concat(readiness.next_steps).map((reason) => (
            <p key={reason}>{reason}</p>
          ))}
        </div>
      ) : null}
      {!canTrain ? (
        <p>Запуск обучения и возврат версии доступны владельцу.</p>
      ) : null}
    </section>
  )
}

function QualityPlot({
  points,
}: {
  points: NonNullable<ModelStatus['quality']['timeline']>
}) {
  const values = points.flatMap((p) => [p.forecast, p.actual])
  const low = Math.min(...values)
  const high = Math.max(...values)
  const start = Date.parse(points[0].target_time)
  const end = Date.parse(points[points.length - 1].target_time)
  const path = (key: 'forecast' | 'actual') =>
    points
      .map((p) =>
        [
          (480 * (Date.parse(p.target_time) - start)) /
            Math.max(1, end - start),
          94 - (88 * (p[key] - low)) / Math.max(1, high - low),
        ].join(','),
      )
      .join(' ')
  return (
    <figure>
      <figcaption>
        {Math.round(low)}–{Math.round(high)} ppm · прогноз синим, измерение
        чёрным
      </figcaption>
      <svg
        viewBox="0 0 480 100"
        role="img"
        aria-label="Прогноз и фактический CO₂"
        width="100%"
      >
        {(['forecast', 'actual'] as const).map((key) => (
          <polyline
            key={key}
            points={path(key)}
            fill="none"
            stroke={key === 'forecast' ? '#2256b6' : '#111'}
            strokeWidth="2"
          />
        ))}
      </svg>
      <small>
        {new Date(start).toLocaleString('ru-RU')} —{' '}
        {new Date(end).toLocaleString('ru-RU')}
      </small>
      <details>
        <summary>Ошибка по времени</summary>
        {points.map((p, i) => (
          <p key={i}>
            {new Date(p.target_time).toLocaleString('ru-RU')} ·{' '}
            {p.forecast.toFixed(1)} / {p.actual.toFixed(1)} · |Δ|{' '}
            {Math.abs(p.actual - p.forecast).toFixed(1)} ppm
          </p>
        ))}
      </details>
    </figure>
  )
}
