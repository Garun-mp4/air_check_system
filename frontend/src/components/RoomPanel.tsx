'use client'
import React, { useEffect, useState } from 'react'
import {
  bounds,
  templates,
  parseProfile,
  reference,
  minutesToTarget,
  type RoomProfile,
  type RoomReading,
} from '../lib/room'

const labels = {
  length: 'Длина, м',
  width: 'Ширина, м',
  height: 'Высота, м',
  typical: 'Обычно, чел.',
  maximum: 'Вместимость, чел.',
  manual: 'Сейчас, чел.',
  generationLph: 'CO₂, л/ч на человека',
  outdoorCo2: 'CO₂ снаружи, ppm',
  infiltration: 'Инфильтрация, 1/ч',
  intake: 'Приток, м³/ч',
  exhaust: 'Вытяжка, м³/ч',
  windowFlow: 'Открытое окно, м³/ч',
  filter: 'Фильтр PM2.5, %',
  interval: 'Интервал, мс',
  quality: 'Сжатие JPEG, 8–35',
  resolution: 'Ширина кадра, px',
}
const sources: Record<string, string> = {
  manual: 'Вручную',
  camera: 'Камера',
  simulation: 'Симуляция',
  unknown: 'Нет оценки',
}
const statuses: Record<string, string> = {
  ready: 'На связи',
  offline: 'Нет свежих кадров',
  warming: 'Стабилизация',
  obscured: 'Плохая видимость',
  uncertain: 'Оценка ненадёжна',
}
export const peopleLabel = (r: RoomReading) =>
  r.people === null ? 'Численность неизвестна' : r.people + ' чел.'
export function RoomDetails({
  onOpen,
  room: r,
  co2,
  threshold,
}: {
  onOpen:(trigger:HTMLElement)=>void
  room?: RoomReading
  co2: number | null
  threshold: number
}) {
  if (!r) return null
  const eta = co2 !== null ? minutesToTarget(co2, threshold, r) : null
  const flow = r.flowM3h
  return (
    <article className="dashboard-card room-details">
      <div>
        <span className="eyebrow">
          {r.name} · {r.volumeM3} м³
        </span>
        <h3>
          {peopleLabel(r)} · {sources[r.source]}
        </h3>
        <p>
          Камера · {statuses[r.cameraStatus] ?? r.cameraStatus}
          {r.cameraConfidence !== null ? ' · ' + Math.round(r.cameraConfidence * 100) + '%' : ''}
          {r.cameraAt ? ' · ' + new Date(r.cameraAt).toLocaleTimeString('ru-RU') : ''}
        </p>
      </div>
      <div>
        <strong>
          {flow === null
            ? 'Расход неизвестен'
            : flow.toFixed(1) + ' м³/ч · ' + (flow / r.volumeM3).toFixed(2) + ' ACH'}
        </strong>
        <p>
          {r.people === null ? 'Нет оценки плотности' : (r.people / r.volumeM3).toFixed(3) + ' чел/м³'}
          {r.people && flow !== null ? ' · ' + (flow / r.people).toFixed(1) + ' м³/ч на человека' : ''}
        </p>
        <p>
          До {threshold} ppm при текущем расходе ·{' '}
          {eta === null ? 'нет расчётного срока' : Math.ceil(eta) + ' мин'}
        </p>
      </div>
      <button type="button" className="button-secondary" onClick={event=>onOpen(event.currentTarget)}>
        Параметры
      </button>
    </article>
  )
}

type Data = { profile: RoomProfile; profiles: RoomProfile[]; source: string; current: RoomReading }
export default function RoomPanel({
  canEdit,
  onDirty,
}: {
  canEdit: boolean
  onDirty: (dirty: boolean) => void
}) {
  const [data, setData] = useState<Data>()
  const [draft, setDraft] = useState<RoomProfile>()
  const [notice, setNotice] = useState('')
  const [error, setError] = useState('')
  const [busy, setBusy] = useState(false)
  const [reload, setReload] = useState(0)
  useEffect(() => {
    let live = true
    const load = () =>
      fetch('/api/v1/room', { cache: 'no-store' })
        .then(async (response) => {
          if (!response.ok) throw Error()
          const v: Data = await response.json()
          if (live) {
            setData(v)
            setDraft((old) => old ?? v.profile)
          }
        })
        .catch(() => {
          if (live) setError('Не удалось получить параметры помещения')
        })
    void load()
    const timer = setInterval(load, 10000)
    return () => {
      live = false
      clearInterval(timer)
    }
  }, [reload])
  if (!draft || !data) return <p role="status">{error || 'Получаем параметры…'}</p>
  const real = data.source === 'real'
  const valid = parseProfile(draft, real)
  const change = (patch: Partial<RoomProfile>) => {
    setDraft({ ...draft, ...patch })
    setNotice('')
    setError('')
    onDirty(true)
  }
  const number = (key: keyof typeof bounds) => (
    <label key={key}>
      {labels[key]}
      <input
        required
        type="number"
        min={bounds[key][0]}
        max={bounds[key][1]}
        step={['typical', 'maximum', 'manual', 'interval', 'quality'].includes(key) ? 1 : 0.01}
        value={Number.isFinite(draft[key]) ? draft[key] : ''}
        onChange={(e) => change({ [key]: e.target.valueAsNumber })}
      />
    </label>
  )
  const save = async () => {
    if (!valid) return
    setBusy(true)
    try {
      const response = await fetch('/api/v1/room', {
        method: 'PUT',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(valid),
      })
      const result = await response.json()
      if (!response.ok) throw Error(result.error?.message ?? 'Ошибка сохранения')
      setDraft(result)
      setReload((i) => i + 1)
      onDirty(false)
      setError('')
      setNotice('Профиль сохранён. Новые условия вступят в силу при обмене телеметрией.')
    } catch (e) {
      setError(e instanceof Error ? e.message : 'Повторите сохранение')
    } finally {
      setBusy(false)
    }
  }
  const camera = data.current
  return (
    <form
      className="room-form"
      onSubmit={(e) => {
        e.preventDefault()
        void save()
      }}
    >
      <div>
        <h3>Помещение и камера</h3>
        <p>
          Активный профиль · {data.profile.name} · {data.profile.volumeM3} м³
        </p>
      </div>
      <fieldset disabled={busy || !canEdit}>
        <div className="room-fields">
          <label>
            Сохранённые профили
            <select
              value={draft.id}
              onChange={(e) => change(data.profiles.find((p) => p.id === e.target.value)!)}
            >
              {!data.profiles.some((p) => p.id === draft.id) && (
                <option value={draft.id}>Новый профиль</option>
              )}
              {data.profiles.map((p) => (
                <option key={p.id} value={p.id}>
                  {p.name} · {p.volumeM3} м³
                </option>
              ))}
            </select>
          </label>
          <label>
            Создать профиль
            <select
              value=""
              onChange={(e) => {
                if (!e.target.value) return
                const id = crypto.randomUUID()
                if (e.target.value === 'copy') {
                  change({ id, name: draft.name.slice(0, 51) + ' · копия' })
                  return
                }
                const [kind, length, width, height, typical, maximum] = templates[Number(e.target.value)]
                change({
                  ...reference,
                  id,
                  kind,
                  name: kind,
                  length,
                  width,
                  height,
                  typical,
                  maximum,
                  manual: typical,
                  volumeOverride: null,
                  mode: real ? 'camera' : 'simulation',
                })
              }}
            >
              <option value="">Выберите шаблон</option>
              <option value="copy">Копия текущего</option>
              {templates.map(([name], i) => (
                <option key={name} value={i}>
                  {name}
                </option>
              ))}
            </select>
          </label>
          <label>
            Название
            <input
              required
              maxLength={60}
              value={draft.name}
              onChange={(e) => change({ name: e.target.value })}
            />
          </label>
          <label>
            Тип помещения
            <input
              required
              maxLength={60}
              value={draft.kind}
              onChange={(e) => change({ kind: e.target.value })}
            />
          </label>
        </div>
        <h4>Размеры · {valid?.volumeM3 ?? '—'} м³</h4>
        <div className="room-fields">
          {number('length')}
          {number('width')}
          {number('height')}
          <label>
            Объём вручную, м³
            <input
              type="number"
              min={5}
              max={3000}
              step="0.01"
              value={draft.volumeOverride ?? ''}
              placeholder="По размерам"
              onChange={(e) =>
                change({ volumeOverride: e.target.value === '' ? null : e.target.valueAsNumber })
              }
            />
          </label>
        </div>
        <p>
          По размерам · {(draft.length * draft.width * draft.height).toFixed(2)} м³. Очистите ручной
          объём для автоматического расчёта.
        </p>
        <h4>Люди и выделение CO₂</h4>
        <div className="room-fields">
          <label>
            Источник
            <select
              value={draft.mode}
              onChange={(e) => change({ mode: e.target.value as RoomProfile['mode'] })}
            >
              {Object.keys(sources)
                .filter((k) => k !== 'unknown' && (!real || k !== 'simulation'))
                .map((k) => (
                  <option key={k} value={k}>
                    {sources[k]}
                  </option>
                ))}
            </select>
          </label>
          {draft.mode === 'manual' && number('manual')}
          {number('typical')}
          {number('maximum')}
          {number('generationLph')}
        </div>
        <p>
          18 л/ч — исходное допущение для лёгкой активности. При потере камеры учитываются показания
          датчиков. Для независимой разметки выберите ручной режим.
        </p>
        <h4>Воздухообмен</h4>
        <div className="room-fields">
          {number('outdoorCo2')}
          {number('infiltration')}
          {number('intake')}
          {number('exhaust')}
          {number('filter')}
          {real && number('windowFlow')}
        </div>
        <h4>OV5640 · {statuses[camera.cameraStatus] ?? camera.cameraStatus}</h4>
        <p>
          {camera.model ?? 'Ожидаем JPEG от модуля'}
          {camera.inferenceMs != null ? ' · ' + Math.round(camera.inferenceMs) + ' мс' : ''} ·{' '}
          {camera.cameraPeople ?? '—'} чел. ·{' '}
          {camera.cameraAt ? new Date(camera.cameraAt).toLocaleString('ru-RU') : 'нет кадров'}
        </p>
        <div className="room-fields">
          <label>
            Ширина кадра, px
            <select
              value={draft.resolution}
              onChange={(e) => change({ resolution: Number(e.target.value) })}
            >
              {[320, 640, 800].map((v) => (
                <option key={v}>{v}</option>
              ))}
            </select>
          </label>
          {number('interval')}
          {number('quality')}
        </div>
        <p>Меньшее число JPEG даёт более высокое качество. Кадры обрабатываются локально без записи.</p>
      </fieldset>
      {error && <p role="alert">{error}</p>}
      {notice && <p role="status">{notice}</p>}
      {!canEdit ? (
        <p>Для изменения параметров войдите как оператор.</p>
      ) : (
        <div className="room-actions">
          <button
            type="button"
            className="button-secondary"
            onClick={() => {
              change(data.profile)
              onDirty(false)
            }}
          >
            Отменить
          </button>
          <button type="submit" className="button-primary" disabled={busy || !valid}>
            {busy ? 'Сохраняем…' : 'Сохранить и применить'}
          </button>
          {!valid && <span role="alert">Проверьте диапазоны и вместимость помещения</span>}
        </div>
      )}
    </form>
  )
}
