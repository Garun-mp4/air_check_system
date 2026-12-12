'use client'
import Link from 'next/link'

import React, { useEffect, useState, useCallback } from 'react'
import { useAccessSession } from './auth/AccessSessionProvider'
import {
  scenarios,
  policies,
  summarize,
  eventNames,
  eventDescription,
  type Run,
  type RecordedEvent,
  type ExperimentConfig,
} from '../lib/experiments'
import { LineChart, getCo2Thresholds } from './Charts'

type Protocol = { run: Run; events: RecordedEvent[] }
const endpoint = '/api/v1/experiments'
const stamp = (time: string) => new Date(time).toLocaleString('ru-RU')
const duration = (value: number | null | undefined) =>
  value == null ? '—' : value.toFixed(1) + ' с'
const initial: ExperimentConfig = {
  scenario: 'co2_buildup',
  policy: 'threshold',
  volume: 48,
  speed: 5,
  co2: 850,
  seconds: 300,
}
const demonstrations: {
  title: string
  description: string
  params: Partial<ExperimentConfig>
}[] = [
  {
    title: 'Проветривание',
    description:
      'Наблюдайте рост CO₂, превышение порога, команду автоматики и подтверждение от устройства.',
    params: { co2: 980, speed: 10 },
  },
  {
    title: 'Прогноз CO₂',
    description:
      'Сопоставьте прогноз с измерением в целевое время. При отсутствии модели будет видна причина. Ускорение отключено для сопоставимости времени.',
    params: { policy: 'forecast', speed: 1, seconds: 2400 },
  },
  {
    title: 'Восстановление связи',
    description:
      'Симулятор отключит передачу данных и восстановит её в середине записи. Сравните время последних пакетов.',
    params: {
      scenario: 'backend_offline',
      policy: 'observe',
      seconds: 120,
      speed: 1,
    },
  },
]
async function request<T>(url: string, options?: RequestInit): Promise<T> {
  const response = await fetch(url, { cache: 'no-store', ...options })
  const body = await response.json()
  if (!response.ok) throw Error(body.error?.message ?? 'Запрос не выполнен')
  return body
}

function Report({ run, events }: Protocol) {
  const c = run.config
  const stats = summarize(events, c.critical)
  const data = events
    .filter((e) => e.kind === 'measurement')
    .map((e) => ({ timestamp: e.at, value: e.details.co2 ?? null }))
  return (
    <article className="lab-report">
      <span className="eyebrow">
        {run.source === 'real' ? 'Реальная установка' : 'Симуляция'} ·{' '}
        {run.device_id}
      </span>
      <h2>{run.name}</h2>
      <p>{run.goal}</p>
      <p>
        {stamp(run.started_at)} —{' '}
        {run.active ? 'идёт запись' : stamp(run.ended_at)}
      </p>
      {c.scenario && c.policy && (
        <p>
          {scenarios[c.scenario]} · {policies[c.policy]} · {c.volume} м³ ·{' '}
          {c.speed}× · начальный CO₂ {c.co2} ppm
        </p>
      )}
      <p>
        Порог {c.critical} ppm · горизонт {c.horizon} мин · последняя версия на
        старте {c.model ?? 'неизвестна'}
      </p>
      <dl className="lab-facts">
        {Object.entries({
          Измерений: stats.count,
          'Максимум CO₂':
            stats.peak === null ? '—' : Math.round(stats.peak) + ' ppm',
          Покрытие: duration(stats.covered),
          'Выше порога': stats.covered ? duration(stats.above) : '—',
          'До первого включения по ACK': duration(stats.reaction),
          'Возврат под порог': duration(stats.recovery),
          Вентиляция: stats.fanCoverage ? duration(stats.fans) : '—',
          'Известно состояние вентиляции': duration(stats.fanCoverage),
          'Средняя задержка ACK': duration(stats.ack),
        }).map(([label, v]) => (
          <div key={label}>
            <dt>{label}</dt>
            <dd>{v}</dd>
          </div>
        ))}
      </dl>
      <p>
        Время по часам сервера. Приближённые длительности рассчитаны между
        соседними точками. Интервалы более 65 секунд исключены.
      </p>
      {data.length > 1 ? (
        <div className="lab-chart">
          <LineChart
            data={data}
            unit="ppm"
            ariaLabel="CO₂ за время опыта"
            thresholds={getCo2Thresholds(c.normal ?? 800, c.critical)}
          />
        </div>
      ) : (
        <p>Для графика нужны два измерения.</p>
      )}
      <details>
        <summary>Условия и параметры</summary>
        <pre>{JSON.stringify(c, null, 2)}</pre>
      </details>
      <h3>Ход эксперимента</h3>
      <ol className="timeline">
        {events.map((e) => (
          <li key={e.id}>
            <time>{stamp(e.at)}</time>
            <strong>{eventNames[e.kind]}</strong>
            <span>{eventDescription(e)}</span>
          </li>
        ))}
      </ol>
      <p>Протокол {run.id}</p>
      <a className="no-print" href={endpoint + '?format=csv&id=' + run.id}>
        Скачать CSV
      </a>
    </article>
  )
}

export default function Experiments() {
  const { access, status } = useAccessSession()
  const operator = access?.role === 'owner' || access?.role === 'operator'
  const [runs, setRuns] = useState<Run[]>([])
  const [source, setSource] = useState<Run['source']>()
  const [selected, select] = useState<string[]>([])
  const [reports, setReports] = useState<Protocol[]>([])
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState('')
  const [loadError, setLoadError] = useState('')
  const [form, setForm] = useState(initial)
  const [name, setName] = useState('Рост CO₂')
  const [goal, setGoal] = useState('Измерить скорость реакции автоматики')
  const [generation, refresh] = useState(0)
  const update = useCallback(
    (patch: Partial<ExperimentConfig>) => setForm((f) => ({ ...f, ...patch })),
    [],
  )
  const active = runs.find((r) => r.active)
  useEffect(() => {
    if (!access?.userId) return
    let cancelled = false
    let timer: ReturnType<typeof setTimeout>
    const load = async () => {
      try {
        const result = await request<{ runs: Run[]; source: Run['source'] }>(
          endpoint,
        )
        const snapshots = await Promise.all(
          selected.map((id) => request<Protocol>(endpoint + '?id=' + id)),
        )
        if (cancelled) return
        setLoadError('')
        setRuns(result.runs)
        setSource(result.source)
        setReports(snapshots)
      } catch (e) {
        if (!cancelled) setLoadError(e instanceof Error ? e.message : 'Нет связи')
      }
      if (!cancelled) timer = setTimeout(load, 5000)
    }
    void load()
    return () => {
      cancelled = true
      clearTimeout(timer)
    }
  }, [selected, generation, access?.userId])
  async function send(stop?: string) {
    setError('')
    setBusy(true)
    try {
      const payload = stop
        ? { action: 'stop', id: stop }
        : {
            action: 'start',
            name,
            goal,
            ...(source === 'real' ? { seconds: form.seconds } : form),
          }
      const result = await request<{ id: string }>(endpoint, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(payload),
      })
      select([result.id])
      refresh((v) => v + 1)
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Не удалось сохранить опыт')
    } finally {
      setBusy(false)
    }
  }
  return (
    <main className="lab">
      <div className="no-print">
        <Link href="/#history">← История</Link>
        <h1>Эксперименты</h1>
        {status === 'loading' ? (
          <p>Проверяем доступ…</p>
        ) : !access?.userId ? (
          <a href="/login?returnTo=%2Fexperiments">
            Войти для просмотра протоколов
          </a>
        ) : null}
        {(error||loadError) && <p role="alert">{error||loadError}</p>}
        {source && (
          <p>
            {source === 'real'
              ? 'ESP32 · только запись наблюдений. Команды устройству не отправляются.'
              : 'Симуляция · опыт изменяет общий стенд. После завершения вернётся обычный сценарий.'}
          </p>
        )}
        {active ? (
          <div className="lab-running">
            <h2>{active.name}</h2>
            <p>{active.goal}</p>
            <p>Запись до {stamp(active.ended_at)}</p>
            <button
              className="button-secondary"
              onClick={() => select([active.id])}
            >
              Ход опыта
            </button>
            {operator && (
              <button
                className="button-primary"
                disabled={busy}
                onClick={() => void send(active.id)}
              >
                Завершить запись
              </button>
            )}
            <a href="/simulator">Открыть стенд</a>
          </div>
        ) : (
          source &&
          operator && (
            <form
              onSubmit={(e) => {
                e.preventDefault()
                void send()
              }}
            >
              {source === 'simulator' && (
                <>
                  <h2>Сценарии для демонстрации</h2>
                  <div className="view-tabs">
                    {demonstrations.map((item) => (
                      <button
                        type="button"
                        key={item.title}
                        aria-pressed={name === item.title}
                        onClick={() => {
                          setForm({ ...initial, ...item.params })
                          setName(item.title)
                          setGoal(item.description)
                        }}
                      >
                        {item.title}
                      </button>
                    ))}
                  </div>
                </>
              )}
              <div className="lab-fields">
                <label>
                  Название
                  <input
                    required
                    maxLength={100}
                    value={name}
                    onChange={(e) => setName(e.target.value)}
                  />
                </label>
                <label>
                  Длительность, с
                  <input
                    type="number"
                    min={30}
                    max={7200}
                    required
                    value={form.seconds || ''}
                    onChange={(e) =>
                      update({ seconds: Number(e.target.value) })
                    }
                  />
                </label>
                {source === 'simulator' && (
                  <>
                    <label>
                      Сценарий
                      <select
                        value={form.scenario}
                        onChange={(e) => {
                          const key = e.target.value
                          if (Object.hasOwn(scenarios, key))
                            update({ scenario: key as keyof typeof scenarios })
                        }}
                      >
                        {Object.entries(scenarios).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Управление
                      <select
                        value={form.policy}
                        onChange={(e) => {
                          const key = e.target.value
                          if (Object.hasOwn(policies, key))
                            update({ policy: key as keyof typeof policies })
                        }}
                      >
                        {Object.entries(policies).map(([k, v]) => (
                          <option key={k} value={k}>
                            {v}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Объём помещения
                      <select
                        value={form.volume}
                        onChange={(e) =>
                          update({ volume: Number(e.target.value) })
                        }
                      >
                        <option value={48}>Базовый · 48 м³</option>
                        <option value={80.64}>CAD R02 · 80,64 м³</option>
                      </select>
                    </label>
                    <label>
                      Скорость симуляции
                      <select
                        value={form.speed}
                        onChange={(e) =>
                          update({ speed: Number(e.target.value) })
                        }
                      >
                        {[1, 2, 5, 10, 30, 60].map((s) => (
                          <option key={s} value={s}>
                            {s}×
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Начальный CO₂, ppm
                      <input
                        required
                        type="number"
                        min={400}
                        max={5000}
                        value={form.co2 || ''}
                        onChange={(e) =>
                          update({ co2: Number(e.target.value) })
                        }
                      />
                    </label>
                  </>
                )}
              </div>
              <label>
                Цель и порядок проведения
                <textarea
                  maxLength={500}
                  value={goal}
                  onChange={(e) => setGoal(e.target.value)}
                />
              </label>
              <button type="submit" className="button-primary" disabled={busy}>
                {busy ? 'Подождите…' : 'Начать запись'}
              </button>
            </form>
          )
        )}
        {source && (
          <>
            <h2>Протоколы</h2>
            <p>
              {runs.length
                ? 'Выберите один или два опыта для просмотра и сравнения.'
                : 'Записей пока нет.'}
            </p>
            {runs.map((r) => (
              <label className="run-choice" key={r.id}>
                <input
                  type="checkbox"
                  checked={selected.includes(r.id)}
                  disabled={selected.length >= 2 && !selected.includes(r.id)}
                  onChange={(e) =>
                    select(
                      e.target.checked
                        ? [...selected, r.id]
                        : selected.filter((id) => id !== r.id),
                    )
                  }
                />
                <strong>{r.name}</strong>
                <span>
                  {r.source === 'real' ? 'ESP32' : 'Симуляция'} ·{' '}
                  {stamp(r.started_at)}
                </span>
              </label>
            ))}
            {!!reports.length && (
              <button
                className="button-secondary"
                onClick={() => window.print()}
              >
                Печать / PDF
              </button>
            )}
          </>
        )}
      </div>
      {!!access?.userId && reports.length > 0 && (
        <>
          {reports.length === 2 && <Comparison reports={reports} />}
          <div className="reports">
            {reports.map((report) => (
              <Report key={report.run.id} {...report} />
            ))}
          </div>
        </>
      )}
    </main>
  )
}

function Comparison({ reports }: { reports: Protocol[] }) {
  const [a, b] = reports
  const stats = reports.map(p=>summarize(p.events,p.run.config.critical))
  const rows = [
    ['Измерений', ...stats.map(s=>s.count)],
    ['Пик CO₂, ppm', ...stats.map(s=>s.peak==null?'—':Math.round(s.peak))],
    ['Покрытие', ...stats.map(s=>duration(s.covered))],
    ['Выше порога', ...stats.map(s=>s.covered?duration(s.above):'—')],
    ['Вентиляция', ...stats.map(s=>s.fanCoverage?duration(s.fans):'—')],
    ['До включения', ...stats.map(s=>duration(s.reaction))],
    ['Возврат под порог', ...stats.map(s=>duration(s.recovery))],
    ['Средняя задержка ACK', ...stats.map(s=>duration(s.ack))],
  ]
  const keys = [
    'scenario',
    'volume',
    'speed',
    'co2',
    'critical',
    'normal',
    'model',
    'horizon',
    'policy',
    'seconds',
  ] as const
  const labels = [
    'сценарий',
    'объём',
    'скорость',
    'начальный CO₂',
    'порог',
    'норма',
    'модель',
    'горизонт',
    'алгоритм',
    'длительность',
  ]
  const changes = keys.flatMap((k, i) =>
    a.run.config[k] === b.run.config[k] ? [] : [labels[i]],
  )
  if (a.run.source !== b.run.source) changes.push('источник')
  if (JSON.stringify(a.run.config.conditions)!==JSON.stringify(b.run.config.conditions)) changes.push('исходные условия')
  if (!a.run.active && !b.run.active && Math.abs((Date.parse(a.run.ended_at)-Date.parse(a.run.started_at))-(Date.parse(b.run.ended_at)-Date.parse(b.run.started_at)))>1000) changes.push('фактическая длительность')
  const series = reports.map((p) =>
    p.events
      .filter((e) => e.kind === 'measurement' && e.details.co2!=null)
      .map((e) => ({
        t: (Date.parse(e.at) - Date.parse(p.run.started_at)) / 1000,
        v: e.details.co2!,
      })),
  )
  const maxTime = Math.max(1, ...series.flatMap((s) => s.map((p) => p.t)))
  const max = Math.max(1, ...series.flatMap((s) => s.map((p) => p.v)))
  return (
    <section className="lab-report">
      <h2>Сравнение CO₂</h2>
      <table className="lab-summary">
        <thead><tr><th scope="col">Показатель</th><th scope="col">{a.run.name}</th><th scope="col">{b.run.name}</th></tr></thead>
        <tbody>{rows.map(([name,left,right])=><tr key={name}><th scope="row">{name}</th><td>{left}</td><td>{right}</td></tr>)}</tbody>
      </table>
      <p>
        {changes.length
          ? 'Отличаются условия — ' + changes.join(', ')
          : 'Параметры совпадают'}
        .
      </p>
      <p>
        {a.run.name} — чёрный · {b.run.name} — синий
      </p>
      {series.every((s) => s.length > 1) ? (
        <>
          <svg
            viewBox="0 0 640 160"
            width="100%"
            role="img"
            aria-label="CO₂ по времени от старта"
          >
            {series.map((s, i) => (
              <path
                key={i}
                d={s
                  .map(
                    (p, j) =>
                      (!j || p.t - s[j - 1].t > 65 ? 'M' : 'L') +
                      ((p.t / maxTime) * 635 + 2) +
                      ' ' +
                      (155 - (p.v / max) * 150),
                  )
                  .join(' ')}
                fill="none"
                stroke={i ? '#2256b6' : '#111'}
                strokeWidth="2"
              />
            ))}
          </svg>
          <p>
            Время 0–{Math.round(maxTime)} с · CO₂ 0–{Math.round(max)} ppm
          </p>
        </>
      ) : (
        <p>Нужно два измерения для каждого опыта.</p>
      )}
    </section>
  )
}
