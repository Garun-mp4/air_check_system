'use client'
import React, { useCallback, useEffect, useState } from 'react'
import {
  algorithm,
  ModelStudy,
  QualityPlot,
  type Metrics,
  type Training,
} from './ModelStudy'
import styles from './ModelStudy.module.css'

const candidates = [
  'persistence', 'linear_regression', 'trend', 'physics', 'ridge',
  'hybrid', 'knn', 'hist_gradient', 'extra_trees', 'random_forest',
]
const stages = [
  ['prepare', 'Подготовка выборки'],
  ['validation', 'Сравнение на временных интервалах'],
  ['test', 'Проверка на отложенных данных'],
  ['ablations', 'Оценка вклада численности и объёма'],
  ['check', 'Проверка кандидата'],
]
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
    has_study?: boolean
    algorithm?: string
    rmse?: number
    baseline_rmse?: number
    finished_at: string
    horizon_minutes: number
  }[]
  job: {
    stage?: string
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
  const [methods, setMethods] = useState(candidates)
  const stage = stages.findIndex(([key]) => key === data?.job?.stage)
  const [archive, setArchive] = useState<Training | null>(null)
  async function loadStudy(id: string) {
    setBusy(true)
    try {
      const response = await fetch('/api/v1/model?study=' + id, {
        cache: 'no-store',
      })
      const json = await response.json()
      if (!response.ok) throw new Error(json.error?.message)
      setArchive(json.data)
      document.getElementById('ml-research')?.scrollIntoView()
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Отчёт недоступен')
    } finally {
      setBusy(false)
    }
  }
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
    const timer = setInterval(() => void refresh(), ['queued', 'running'].includes(data?.job?.status ?? '') ? 1000 : 5000)
    return () => clearInterval(timer)
  }, [refresh, data?.job?.status])
  async function action(action: string) {
    setBusy(true)
    try {
      const r = await fetch('/api/v1/model', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ action, source, id: data?.job?.id, methods }),
      })
      const j = await r.json()
      if (!r.ok) throw new Error(j.error?.message)
      if (action === 'train') setArchive(null)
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
  const study = archive ?? data?.job?.report ?? training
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
            {data.previous_version && (
              <> · Для отката {data.previous_version}</>
            )}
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
                Метрики на тесте · MAE{' '}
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
          {data.job?.status === 'running' && stage >= 0 && (
            <p role="status">Этап {stage + 1} из {stages.length} · {stages[stage][1]}</p>
          )}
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
      <label>
        Данные для обучения{' '}
        <select
          value={source}
          onChange={(e) => {setReadiness(null); setSource(e.target.value)}}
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
      <details className={styles.methods}>
        <summary>Алгоритмы для обучения · {methods.length} из {candidates.length}</summary>
        <p>Текущее значение нужно для сравнения, линейная модель — для экспорта на контроллер.
          Баланс и гибрид доступны при наличии параметров помещения в обучающей части.</p>
        <div>
          {candidates.map((name) => (
            <label key={name}>
              <input
                type="checkbox"
                disabled={!canTrain || working || name === 'persistence' || name === 'linear_regression'}
                checked={methods.includes(name)}
                onChange={(event) => {
                  const checked = event.currentTarget.checked
                  setMethods((list) => checked ? [...list, name] : list.filter((m) => m !== name))
                }}
              />
              {algorithm[name]}
            </label>
          ))}
        </div>
      </details>
      {source === 'real' && data && data.quality.retention_hours <= 24 && (
        <p role="status">Для обучения на реальных данных нужны полные 24 часа между первым и последним измерениями. Увеличьте DATA_RETENTION_HOURS до 48 или более и накопите историю.</p>
      )}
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
      <div id="ml-research" style={{minWidth:0}}>
        {archive && (
          <button
            type="button"
            className="button-secondary"
            onClick={() => setArchive(null)}
          >
            Закрыть архивный отчёт
          </button>
        )}
        {study?.ranking ? (
          <ModelStudy report={study} source={sources[study.source]} />
        ) : (
          <p>
            Для сравнения алгоритмов, влияния камеры и объёма запустите обучение
            на выбранном источнике. Результаты можно выгрузить до активации.
          </p>
        )}
      </div>
      <details>
        <summary>Журнал обучения и архив ошибок</summary>
        {data?.history?.map((job) => (
          <p key={job.id}>
            {new Date(job.finished_at).toLocaleString('ru-RU')} ·{' '}
            {sources[job.source]} · {job.horizon_minutes} мин ·{' '}
            {labels[job.status]} · {job.id.slice(0, 8)}
            {job.rmse != null && (
              <>
                {' '}
                · {job.algorithm} · RMSE {job.rmse.toFixed(1)} ppm
                {job.baseline_rmse != null && (
                  <> · базовый {job.baseline_rmse.toFixed(1)} ppm</>
                )}
              </>
            )}
            {job.has_study && (
              <>
                {' '}
                <button
                  type="button"
                  className="button-secondary"
                  disabled={busy}
                  onClick={() => void loadStudy(job.id)}
                >
                  Открыть отчёт
                </button>
              </>
            )}
          </p>
        ))}
        {data?.quality.archive?.map((row, i) => (
          <p key={i}>
            {row.day} UTC · {row.source} · {row.model_version} · +{row.horizon}{' '}
            мин · {row.matches} точек · MAE {row.mae?.toFixed(1) ?? '—'} ppm
          </p>
        ))}
      </details>
    </section>
  )
}
