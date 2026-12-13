import React, { useRef, useState } from 'react'
import styles from './ModelStudy.module.css'

export type Metrics = {
  mae: number
  rmse: number
  r2?: number | null
  p95?: number
  gain_pct?: number | null
  train_rmse?: number
  fit_ms?: number
  predict_ms?: number
  model_bytes?: number
  samples?: number
  paired?: number
  missed?: number
  extra?: number
  crossing_mae_min?: number | null
  train_rows?: number
}
export type Training = {
  horizon_minutes?: number
  model_version?: string
  baseline?: Metrics
  beats_baseline?: boolean
  source: string
  train_rows: number
  test_rows: number
  data_from: string
  data_to: string
  models: Record<string, Metrics>
  selected_model: string
  ranking?: string[]
  validation?: Record<
    string,
    { mean: number | null; deviation: number | null; folds: number[] }
  >
  ablations?: Record<string, Metrics>
  histogram?: { from_ppm: number; count: number }[]
  timeline?: PlotPoint[]
  volumes_m3?: number[]
  speeds?: number[]
  physical_test?: number
  crossing_ppm?: number
  purged_rows?: number
  initial_co2?: number
}

export const algorithm: Record<string, string> = {
  persistence: 'Текущее CO₂',
  trend: 'Тренд',
  physics: 'Баланс',
  linear_regression: 'Линейная',
  ridge: 'Ridge',
  random_forest: 'Случайный лес',
  extra_trees: 'Extra Trees',
  hist_gradient: 'Гист. бустинг',
  knn: 'Соседи',
  hybrid: 'Баланс + Ridge',
  without_people: 'Без людей в признаках',
  known_people: 'Заданное число',
  camera_people: 'Оценка камеры',
  without_volume: 'Без объёма',
  with_volume: 'С объёмом',
  unseen_without_volume: 'Новый объём · без V',
  unseen_with_volume: 'Новый объём · с V',
}
const number = (v?: number | null, digits = 1) =>
  v == null ? '—' : v.toFixed(digits)
const date = (d: string) => new Date(d).toLocaleString('ru-RU')

export function studyCsv(t: Training) {
  const keys = [
    'mae',
    'rmse',
    'r2',
    'p95',
    'train_rmse',
    'gain_pct',
    'fit_ms',
    'predict_ms',
    'model_bytes',
    'crossing_mae_min',
    'paired',
    'missed',
    'extra',
    'samples',
  ] as const
  const lines = [
    [
      'source',
      'version',
      'horizon_min',
      'from',
      'to',
      'experiment',
      'method',
      'selected',
      'train_rows',
      'cv_rmse',
      'cv_sd',
      ...keys,
    ],
  ]
  function add(name: string, result: Metrics, series: string) {
    const v = t.validation?.[name]
    lines.push([
      t.source,
      t.model_version ?? '',
      String(t.horizon_minutes),
      t.data_from,
      t.data_to,
      series,
      name,
      String(name === t.selected_model),
      String(result.train_rows ?? t.train_rows),
      String(v?.mean ?? ''),
      String(v?.deviation ?? ''),
      ...keys.map((k) => String(result[k] ?? '')),
    ])
  }
  t.ranking?.forEach((name) => add(name, t.models[name], '3 / 7'))
  Object.entries(t.ablations ?? {}).forEach(([name, result]) =>
    add(name, result, name.endsWith('people') ? '4' : '5'),
  )
  return (
    '\uFEFF' +
    lines
      .map((row) =>
        row
          .map(
            (cell) =>
              '"' + cell.replace(/^[=+@]/, "'$&").replaceAll('"', '""') + '"',
          )
          .join(';'),
      )
      .join('\r\n')
  )
}

function download(t: Training, format: 'json' | 'csv') {
  const text = format === 'csv' ? studyCsv(t) : JSON.stringify(t, null, 2)
  const link = document.createElement('a')
  link.download = 'AirCheck-' + (t.model_version ?? 'study') + '.' + format
  link.href = URL.createObjectURL(
    new Blob([text], {
      type: format === 'csv' ? 'text/csv;charset=utf-8' : 'application/json',
    }),
  )
  link.click()
  setTimeout(() => URL.revokeObjectURL(link.href), 1000)
}

function printStudy(element: HTMLElement) {
  const page = window.open('', '_blank')
  if (!page) return false
  page.opener = null
  page.document.title = 'AirCheck · Исследование моделей'
  const css = page.document.createElement('style')
  css.textContent = Array.from(document.styleSheets)
    .flatMap((sheet) => {
      try {
        return Array.from(sheet.cssRules, (rule) => rule.cssText)
      } catch {
        return []
      }
    })
    .join('\n')
  page.document.head.append(css)
  const copy = element.cloneNode(true) as HTMLElement
  copy.querySelectorAll('figure details').forEach((item) => item.remove())
  copy.querySelectorAll('details').forEach((item) => {
    item.open = true
  })
  copy.querySelectorAll('button').forEach((item) => item.remove())
  page.document.body.append(copy)
  page.addEventListener('afterprint', () => page.close(), { once: true })
  page.print()
  return true
}

export function ModelStudy({
  report: t,
  source,
}: {
  report: Training
  source: string
}) {
  const study = useRef<HTMLElement>(null)
  const [blocked, setBlocked] = useState(false)
  const winner = t.selected_model
  const v = t.validation?.[winner]
  const bins = t.histogram ?? []
  const arms = Object.entries(t.ablations ?? {})
  const m = t.models[winner]
  return (
    <section
      ref={study}
      className={styles.study}
      aria-label="Сравнение моделей"
    >
      <h4>Исследования 3 и 7 · Прогноз CO₂</h4>
      <p>
        {source} · +{t.horizon_minutes} мин · {date(t.data_from)} —{' '}
        {date(t.data_to)} · версия {t.model_version}
      </p>
      <p>
        Начальное CO₂ {number(t.initial_co2)} ppm. Обучение — {t.train_rows},
        тест — {t.test_rows} строк. Исключено на границе — {t.purged_rows}.{' '}
        {t.speeds?.some((s) => s > 1) && (
          <>
            Скорость симуляции ×{t.speeds.join(', ×')}. Горизонт задан по часам
            сервера.
          </>
        )}
      </p>
      <div className={styles.result}>
        <strong>
          {algorithm[winner]} · RMSE на тесте {number(m.rmse)} ppm
        </strong>
        {v?.folds.length ? (
          <p>
            Валидация по времени, этапов — {v.folds.length}. Средняя RMSE{' '}
            {number(v.mean)} ± {number(v.deviation)} ppm. К средней добавляем
            10% стандартного отклонения. В пределах 1% от минимума выбираем
            более простой метод.
          </p>
        ) : (
          <p>
            Для независимой валидации мало истории. Оставлен базовый прогноз,
            победитель не определён.
          </p>
        )}
      </div>
      <p>
        Тестовые ошибки в ppm. Рейтинг определён до открытия тестовой выборки.
      </p>
      <div
        className={styles.scroller}
        tabIndex={0}
        role="region"
        aria-label="Рейтинг алгоритмов"
      >
        <table>
          <thead>
            <tr>
              <th>Метод</th>
              <th>Валид. RMSE</th>
              <th>RMSE</th>
              <th>MAE</th>
              <th>R²</th>
              <th>P95</th>
              <th>Выигрыш, %</th>
            </tr>
          </thead>
          <tbody>
            {t.ranking?.map((name) => {
              const r = t.models[name]
              return (
                <tr
                  key={name}
                  aria-current={name === winner ? true : undefined}
                >
                  <th scope="row">{algorithm[name]}</th>
                  <td>{number(t.validation?.[name].mean)}</td>
                  <td>{number(r.rmse)}</td>
                  <td>{number(r.mae)}</td>
                  <td>{number(r.r2, 2)}</td>
                  <td>{number(r.p95)}</td>
                  <td>{number(r.gain_pct)}</td>
                </tr>
              )
            })}
          </tbody>
        </table>
      </div>
      <p>
        Баланс рассчитан для {t.physical_test} из {t.test_rows} тестовых строк.
        {t.models.physics
          ? ' При пропуске расхода или числа людей основой служит тренд.'
          : ' В обучении нет полных физических параметров. Баланс и гибрид исключены.'}
      </p>
      <details>
        <summary>Затраты, переобучение и порог {t.crossing_ppm} ppm</summary>
        <p>
          Сопоставляем подъёмы выше порога в пределах 30 мин. Ошибка времени —
          средняя абсолютная на парах. Время прогноза усреднено по пакету.
        </p>
        <div
          className={styles.scroller}
          tabIndex={0}
          role="region"
          aria-label="Ресурсы и превышения"
        >
          <table>
            <thead>
              <tr>
                <th>Метод</th>
                <th>RMSE обуч.</th>
                <th>Обуч., мс</th>
                <th>Прогноз, мс</th>
                <th>КиБ</th>
                <th>Пар</th>
                <th>Пропуск</th>
                <th>Ложные</th>
                <th>Мин</th>
              </tr>
            </thead>
            <tbody>
              {t.ranking?.map((name) => {
                const r = t.models[name]
                return (
                  <tr key={name}>
                    <th scope="row">{algorithm[name]}</th>
                    <td>{number(r.train_rmse)}</td>
                    <td>{number(r.fit_ms)}</td>
                    <td>{number(r.predict_ms, 4)}</td>
                    <td>{number((r.model_bytes ?? 0) / 1024)}</td>
                    <td>{r.paired}</td>
                    <td>{r.missed}</td>
                    <td>{r.extra}</td>
                    <td>{number(r.crossing_mae_min)}</td>
                  </tr>
                )
              })}
            </tbody>
          </table>
        </div>
      </details>
      {t.timeline && t.timeline.length > 1 && (
        <QualityPlot points={t.timeline} />
      )}
      <h5>Распределение абсолютной ошибки, ppm</h5>
      <div className={styles.bars}>
        {bins.map((b, i) => (
          <div key={b.from_ppm}>
            {b.from_ppm}
            {bins[i + 1] ? '–' + bins[i + 1].from_ppm : '+'}
            <span
              style={{
                width:
                  (100 * b.count) /
                    Math.max(1, ...bins.map((bin) => bin.count)) +
                  '%',
              }}
            />
            <strong>{b.count}</strong>
          </div>
        ))}
      </div>
      <h5>Исследования 4 и 5 · Люди и объём</h5>
      <p>
        Ridge с одинаковыми параметрами на общих строках каждого сравнения.
        Объёмы, м³ — {t.volumes_m3?.join(', ') || 'нет данных'}.
      </p>
      {arms.length > 0 && (
        <div
          className={styles.scroller}
          tabIndex={0}
          role="region"
          aria-label="Сравнение признаков"
        >
          <table>
            <thead>
              <tr>
                <th>Признаки</th>
                <th>Обуч.</th>
                <th>Тест</th>
                <th>MAE</th>
                <th>RMSE</th>
              </tr>
            </thead>
            <tbody>
              {arms.map(([name, r]) => (
                <tr key={name}>
                  <th scope="row">{algorithm[name]}</th>
                  <td>{r.train_rows}</td>
                  <td>{r.samples}</td>
                  <td>{number(r.mae)}</td>
                  <td>{number(r.rmse)}</td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      )}
      {!t.ablations?.camera_people && (
        <p>
          Для оценки камеры нужны одновременные эталонные подсчёты и результаты
          детектора в обучении и тесте.
        </p>
      )}
      {!t.ablations?.unseen_with_volume && (
        <p>
          Для проверки переноса запишите заключительный период с новым объёмом
          помещения.
        </p>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          className="button-secondary"
          onClick={() => download(t, 'csv')}
        >
          Таблица CSV
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => download(t, 'json')}
        >
          Отчёт JSON
        </button>
        <button
          type="button"
          className="button-secondary"
          onClick={() => setBlocked(!printStudy(study.current!))}
        >
          Печать / PDF
        </button>
      </div>
      {blocked && (
        <p role="alert">Разрешите всплывающее окно для печати отчёта.</p>
      )}
    </section>
  )
}

type PlotPoint = {
  target_time: string
  forecast: number
  actual: number
  gap?: boolean
}

export function QualityPlot({ points }: { points: PlotPoint[] }) {
  const values = points.flatMap((p) => [p.forecast, p.actual])
  const low = Math.min(...values)
  const high = Math.max(...values)
  const start = Date.parse(points[0].target_time)
  const end = Date.parse(points[points.length - 1].target_time)
  const path = (key: 'forecast' | 'actual') =>
    points
      .map(
        (p, i) =>
          (i === 0 ||
          p.gap ||
          (p.gap == null &&
            Date.parse(p.target_time) - Date.parse(points[i - 1].target_time) >
              300000)
            ? 'M'
            : 'L') +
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
          <path
            key={key}
            d={path(key)}
            fill="none"
            stroke={
              key === 'forecast'
                ? 'var(--color-brand-accent)'
                : 'var(--color-ink)'
            }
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
