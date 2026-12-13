'use client'
import Link from 'next/link'
import React, { useEffect, useState } from 'react'
import { trialStats, type StudyRow, type Trial, type Batch } from '../lib/studies'

const endpoint = '/api/v1/room/studies'
const names = { 1: 'Объём', 2: 'Численность', 6: 'Управление', 8: 'Точность камеры' }
const stamp = (time: string) => new Date(time).toLocaleString('ru-RU')
function exportCsv(rows: unknown[][]) {
  const body = rows
    .map((row) =>
      row
        .map((cell) => {
          const value = String(cell ?? '')
          return '"' + (/^\s*[=+@-]/.test(value) ? "'" : '') + value.replaceAll('"', '""') + '"'
        })
        .join(';'),
    )
    .join('\r\n')
  const a = document.createElement('a')
  a.href = URL.createObjectURL(new Blob(['\ufeff', body], { type: 'text/csv;charset=utf-8' }))
  a.download = 'AirCheck-study.csv'
  a.click()
  setTimeout(() => URL.revokeObjectURL(a.href), 1000)
}
function BatchResults({ result: r, at }: { result: Batch; at: string }) {
  const bottom = Math.min(r.limit, ...r.series.map((s) => Math.min(...s.values))) - 10
  const top = Math.max(r.limit, ...r.series.map((s) => s.peak)) + 10
  const y = (v: number) => 180 - (160 * (v - bottom)) / (top - bottom)
  const rows = [
    ['Вариант', 'Пик, ppm', '≥ порога, мин', 'Вентиляция, мин', 'Переключения'],
    ...r.series.map((s) => [s.label, Math.round(s.peak), s.above, s.runtime, s.switches]),
  ]
  return (
    <>
      <h3>
        № {r.study} · {names[r.study]} · расчёт
      </h3>
      <p>
        {stamp(at)} · {r.profile.name} · {r.version} · {r.initial} ppm на старте · {r.limit} ppm порог
      </p>
      <p>
        {r.study !== 1 && r.profile.volumeM3 + ' м³ · '}
        {r.study !== 2 && r.people + ' чел. · '}
        {r.profile.generationLph} л/ч на человека · снаружи {r.profile.outdoorCo2} ppm · инфильтрация{' '}
        {r.profile.infiltration} ACH ·{' '}
        {r.study === 6
          ? 'контур ' + Math.max(r.profile.intake, r.profile.exhaust) + ' м³/ч'
          : 'вентиляторы выключены'}
      </p>
      <svg viewBox="0 0 640 215" role="img" aria-label="Расчёт динамики CO₂ в ppm по минутам">
        {[top, r.limit, bottom].map((v) => (
          <g key={v}>
            <text x="0" y={y(v) + 4} fontSize={13}>
              {Math.round(v)}
            </text>
            <path
              d={'M55 ' + y(v) + 'h565'}
              stroke="var(--color-hairline)"
              strokeDasharray={v === r.limit ? '5 3' : ''}
            />
          </g>
        ))}
        {r.series.map((s, i) => (
          <polyline
            key={i}
            points={s.values.map((v, j) => 55 + (565 * j) / r.minutes + ',' + y(v)).join(' ')}
            fill="none"
            stroke={'hsl(' + (211 + i * 97) + ' 54% 37%)'}
            strokeWidth={2}
          />
        ))}
        <text x="55" y="203" fontSize="14">
          0 мин
        </text>
        <text x="620" y="203" textAnchor="end" fontSize="14">
          {r.minutes} мин
        </text>
      </svg>
      <div className="room-scroll">
        <table>
          <thead>
            <tr>
              {rows[0].map((h) => (
                <th key={h}>{h}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.slice(1).map((cells, i) => (
              <tr key={i}>
                {cells.map((c, j) => (
                  <td
                    key={j}
                    style={
                      j ? undefined : { borderLeft: '4px solid hsl(' + (211 + i * 97) + ' 54% 37%)' }
                    }
                  >
                    {c}
                  </td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        className="button-secondary no-print"
        onClick={() =>
          exportCsv([
            ['Дата', 'Условия'],
            [at, JSON.stringify({ ...r, series: undefined })],
            ...rows,
            ['Минута', ...r.series.map((s) => s.label + ' ppm')],
            ...r.series[0].values.map((_, i) => [i, ...r.series.map((s) => s.values[i])]),
          ])
        }
      >
        Скачать CSV
      </button>
    </>
  )
}
function Trials({ items }: { items: (Trial & { at: string })[] }) {
  const stats = trialStats(items)
  const columns = [
    'Дата',
    'Условия',
    'Эталон',
    'CV',
    '|Δ|',
    'Состояние',
    'Уверенность',
    'Время, мс',
    'Модель',
  ]
  const rows = items.map((t) => [
    stamp(t.at),
    [t.light, t.angle, t.overlap].join(' · '),
    t.actual,
    t.count ?? '—',
    t.count === null ? '—' : Math.abs(t.count - t.actual),
    t.status,
    t.confidence ?? '—',
    Math.round(t.inference_ms),
    t.model,
  ])
  return (
    <>
      <h3>
        № 8 · {items[0].origin === 'file' ? 'Загруженные фото' : 'Виртуальная камера'} ·{' '}
        {items[0].profile.name}
      </h3>
      <p>
        Оценено {stats.valid} из {stats.total} · точно {stats.exact} · MAE {stats.mae?.toFixed(2) ?? '—'}{' '}
        чел.
      </p>
      {stats.valid > 0 && (
        <div>
          <p>Абсолютная ошибка по пробам, чел. · от ранних к поздним</p>
          <svg
            viewBox="0 0 640 120"
            role="img"
            aria-label="Ошибка подсчёта по пробам. Нет столбца при отсутствии оценки"
          >
            {[...items].reverse().map((t, i) => {
              if (t.count === null) return null
              const max = Math.max(
                1,
                ...items.map((s) => (s.count === null ? 0 : Math.abs(s.count - s.actual))),
              )
              const error = Math.abs(t.count - t.actual),
                h = (error * 85) / max,
                width = 620 / items.length
              return (
                <g key={i}>
                  <rect
                    x={10 + i * width}
                    width={width * 0.8}
                    y={102 - h}
                    height={h + 2}
                    fill="var(--color-brand-accent)"
                  />
                  {items.length <= 25 && (
                    <text x={10 + (i + 0.4) * width} y={96 - h} textAnchor="middle" fontSize="14">
                      {error}
                    </text>
                  )}
                </g>
              )
            })}
          </svg>
        </div>
      )}
      <div className="room-scroll">
        <table>
          <thead>
            <tr>
              {columns.map((c) => (
                <th key={c}>{c}</th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((row, i) => (
              <tr key={i}>
                {row.map((v, j) => (
                  <td key={j}>{v}</td>
                ))}
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <button
        className="button-secondary no-print"
        onClick={() =>
          exportCsv([[items[0].origin, JSON.stringify(items[0].profile)], columns, ...rows])
        }
      >
        Скачать пробы CSV
      </button>
    </>
  )
}
export default function Studies({ operator }: { operator: boolean }) {
  const [results, setResults] = useState<StudyRow[]>([])
  const [id, select] = useState('')
  const [study, setStudy] = useState(1)
  const [busy, setBusy] = useState(false)
  const [message, setMessage] = useState('')
  const [version, refresh] = useState(0)
  useEffect(() => {
    const abort = new AbortController()
    fetch(endpoint, { signal: abort.signal, cache: 'no-store' })
      .then(async (response) => {
        if (!response.ok) throw Error()
        const rows: StudyRow[] = await response.json()
        setResults(rows)
        select(rows[0]?.id ?? '')
      })
      .catch(() => {
        if (!abort.signal.aborted) setMessage('Не удалось получить результаты')
      })
    return () => abort.abort()
  }, [version])
  const submit = async (form: HTMLFormElement) => {
    const data = new FormData(form)
    const num = (key: string) => Number(data.get(key))
    const list = (key: string, initial: number[]) =>
      data.has(key)
        ? String(data.get(key))
            .trim()
            .split(/[ ,;]+/)
            .map(Number)
        : initial
    setBusy(true)
    setMessage('')
    try {
      const response =
        study === 8
          ? await fetch(
              '/api/v1/room/virtual?' +
                new URLSearchParams({
                  actual: String(num('actual')),
                  light: String(data.get('light')),
                  angle: String(data.get('angle')),
                  overlap: String(data.get('overlap')),
                  origin: 'file',
                }),
              {
                method: 'POST',
                headers: { 'Content-Type': 'image/jpeg' },
                body: data.get('image') as File,
              },
            )
          : await fetch(endpoint, {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({
                study,
                initial: num('initial'),
                minutes: num('minutes'),
                limit: num('limit'),
                people: num('people'),
                volumes: list('volumes', [24, 48, 80.64]),
                counts: list('counts', [0, 1, 3, 6]),
              }),
            })
      if (!response.ok)
        throw Error((await response.json()).error?.message ?? 'Не удалось выполнить опыт')
      refresh((v) => v + 1)
    } catch (e) {
      setMessage(e instanceof Error ? e.message : 'Повторите попытку')
    } finally {
      setBusy(false)
    }
  }
  const row = results.find((v) => v.id === id)
  const r = row?.report
  const trials = results.flatMap((entry) => {
    const t = entry.report
    return r?.study === 8 &&
      t.study === 8 &&
      r.origin === t.origin &&
      r.profile.id === t.profile.id &&
      t.model === r.model
      ? [{ ...t, at: entry.recorded_at }]
      : []
  })
  return (
    <section className="room-study">
      <div className="no-print">
        <h2>Серии исследований</h2>
        <p>
          Здесь можно сравнить расчётные сценарии без команд на стенд.{' '}
          <Link href="/?tab=model#settings">№ 3–5 и 7 · сравнить модели, вклад камеры и объёма →</Link>
        </p>
      </div>
      {operator && (
        <form
          className="room-form no-print"
          onSubmit={(e) => {
            e.preventDefault()
            void submit(e.currentTarget)
          }}
        >
          <div className="room-fields">
            <label>
              Исследование
              <select value={study} onChange={(e) => setStudy(Number(e.target.value))}>
                {Object.entries(names).map(([v, n]) => (
                  <option key={v} value={v}>
                    № {v} · {n}
                  </option>
                ))}
              </select>
            </label>
            {study === 8 ? (
              <>
                <label>
                  JPEG до 512 КБ
                  <input name="image" required type="file" accept="image/jpeg" />
                </label>
                <label>
                  Эталон, чел.
                  <input type="number" min={0} max={50} required name="actual" />
                </label>
                <label>
                  Освещение
                  <input name="light" required maxLength={60} />
                </label>
                <label>
                  Наклон, °<input type="number" name="angle" required min={-90} max={90} />
                </label>
                <label>
                  Перекрытия
                  <input name="overlap" required maxLength={60} />
                </label>
              </>
            ) : (
              <>
                <label>
                  Старт, ppm
                  <input required type="number" min={300} max={5000} defaultValue={650} name="initial" />
                </label>
                <label>
                  Порог, ppm
                  <input required type="number" min={500} max={3000} defaultValue={1000} name="limit" />
                </label>
                <label>
                  Длительность, мин
                  <input required type="number" min={15} max={480} defaultValue={120} name="minutes" />
                </label>
                {study !== 2 && (
                  <label>
                    Людей
                    <input name="people" required type="number" min={0} max={50} defaultValue={3} />
                  </label>
                )}
                {study === 1 && (
                  <label>
                    Объёмы, м³
                    <input name="volumes" required defaultValue="24 48 80.64" />
                  </label>
                )}
                {study === 2 && (
                  <label>
                    Людей в серии
                    <input name="counts" required defaultValue="0 1 3 6" />
                  </label>
                )}
              </>
            )}
          </div>
          <p>
            {study === 8
              ? 'Фото обрабатывается локально. Для виртуальной пробы выберите камеру в 3D-стенде.'
              : study === 6
                ? 'Окно закрыто. Шаг 1 мин, прогноз 15 мин, минимальный цикл 5 мин. Сравнение упрощённых регуляторов.'
                : 'Используется активный профиль. Разделяйте значения пробелом, дробную часть точкой.'}
          </p>
          <button className="button-primary" disabled={busy}>
            {busy ? 'Обработка…' : study === 8 ? 'Проверить кадр' : 'Рассчитать серию'}
          </button>
        </form>
      )}
      {message && <p role="alert">{message}</p>}
      <div className="room-fields no-print">
        <label>
          Последние 100 записей
          <select value={id} onChange={(e) => select(e.target.value)}>
            {!results.length && <option>Записей пока нет</option>}
            {results.map((v) => (
              <option key={v.id} value={v.id}>
                {stamp(v.recorded_at)} · {names[v.report.study]} · {v.report.profile.name}
              </option>
            ))}
          </select>
        </label>
      </div>
      {row &&
        r &&
        (r.study === 8 ? <Trials items={trials} /> : <BatchResults result={r} at={row.recorded_at} />)}
      <div className="room-actions no-print">
        <button className="button-secondary" onClick={() => refresh((v) => v + 1)}>
          Обновить
        </button>
        {row && (
          <button className="button-secondary" onClick={() => window.print()}>
            Печать / PDF
          </button>
        )}
      </div>
    </section>
  )
}
