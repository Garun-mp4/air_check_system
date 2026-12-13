import Link from 'next/link'
import { useEffect, useMemo, useRef, useState } from 'react'
import { reference, type RoomProfile, type RoomReading } from '../../lib/room'
import { arrangePeople, layouts, type Layout } from './scene/arrangePeople'
import type { CaptureFrame } from './scene/Capture'
import { roomLayout } from './scene/roomLayout'
import type { SimulatorSnapshot } from './types'
import styles from './SimulatorApp.module.css'

type Room = { profile: RoomProfile; current: RoomReading | null }

export function useStandCamera(deviceId?: string) {
  const [room, setRoom] = useState<Room | null>(null)
  const [layout, setLayout] = useState<Layout>('rows')
  const [angle, setAngle] = useState(28)
  const capture = useRef<CaptureFrame | null>(null)
  useEffect(() => {
    if (!deviceId) return
    const controller = new AbortController()
    let timer: number
    async function refresh() {
      try {
        const response = await fetch('/api/v1/room', {
          cache: 'no-store',
          signal: AbortSignal.any([controller.signal, AbortSignal.timeout(6000)]),
        })
        if (!response.ok) throw new Error()
        const state: Room = await response.json()
        if (!controller.signal.aborted) setRoom(state)
      } catch {
        if (!controller.signal.aborted)
          setRoom((previous) => (previous ? { ...previous, current: null } : null))
      } finally {
        if (!controller.signal.aborted)
          timer = window.setTimeout(refresh, document.hidden ? 30000 : 4000)
      }
    }
    void refresh()
    return () => {
      controller.abort()
      window.clearTimeout(timer)
    }
  }, [deviceId])
  const { length, width, height } = room?.profile ?? reference
  const size = useMemo(() => ({ length, width, height }), [length, width, height])
  const current = room?.current
  const online = current?.cameraStatus === 'ready'
  return { room, current, online, size, layout, setLayout, angle, setAngle, capture }
}

type StandCamera = ReturnType<typeof useStandCamera>
type Vision = { count: number | null; confidence: number | null; status: string }
type Sample = { url: string; actual: number; conditions: string; result?: Vision }

function cameraLabel(current: RoomReading | null | undefined) {
  if (!current) return 'Нет данных'
  if (current.cameraStatus === 'ready') return 'На связи'
  if (current.cameraStatus === 'offline') return 'Нет свежего кадра'
  if (current.cameraStatus === 'warming') return 'Стабилизация оценки'
  if (current.cameraStatus === 'obscured') return 'Плохая видимость'
  if (current.cameraStatus === 'uncertain') return 'Оценка ненадёжна'
  return 'Ошибка · ' + current.cameraStatus
}

export function CameraPanel({
  camera,
  snapshot,
  canTest,
  busy,
  onPeople,
}: {
  camera: StandCamera
  snapshot: SimulatorSnapshot
  canTest: boolean
  busy: boolean
  onPeople: (value: number) => void
}) {
  const { room, current, size, capture, angle, setAngle, layout, setLayout } = camera
  const [light, setLight] = useState(100)
  const [series, setSeries] = useState(false)
  const [pending, setPending] = useState(false)
  const [message, setMessage] = useState('')
  const [sample, setSample] = useState<Sample | null>(null)
  const preview = useRef<HTMLElement>(null)
  const url = sample?.url
  useEffect(() => {
    if (sample && !series) preview.current?.scrollIntoView?.({ block: 'nearest' })
  }, [sample, series])
  useEffect(
    () => () => {
      if (url) URL.revokeObjectURL(url)
    },
    [url],
  )
  const request = useRef<AbortController | null>(null)
  useEffect(() => () => request.current?.abort(), [])
  const actual = snapshot.simulation.occupancy
  const symbolic = arrangePeople(size, actual ?? 0, layout).symbolic
  const limit = Math.min(
    room?.profile.maximum ?? 50,
    snapshot.simulation.developer_parameters.occupancy?.maximum ?? 50,
  )
  // Use the latest scene values without restarting the timer on every simulation tick.
  const runTrial = useRef<() => void>(() => {})
  useEffect(() => {
    runTrial.current = () => {
      if (!pending && !busy && !symbolic && room && !document.hidden) void renderFrame(true)
    }
  })
  useEffect(() => {
    if (!series || !canTest || snapshot.mode === 'real') return
    const timer = setInterval(() => runTrial.current(), 5000)
    return () => clearInterval(timer)
  }, [series, canTest, snapshot.mode])
  async function renderFrame(test: boolean) {
    if (!capture.current || actual === null || pending) return
    const task = new AbortController()
    request.current = task
    setMessage('')
    setPending(true)
    setSample(null)
    try {
      const jpeg = await capture.current(light)
      if (task.signal.aborted) return
      const frame = {
        url: URL.createObjectURL(jpeg),
        actual,
        conditions: layouts[layout] + ' · ' + angle + '° · ' + light + ' %',
      }
      setSample(frame)
      if (!test) return
      const params = new URLSearchParams({
        actual: String(actual),
        light: light + '%',
        angle: String(angle),
        overlap: layout,
        profile: room?.profile.id ?? '',
      })
      const response = await fetch('/api/v1/room/virtual?' + params, {
        method: 'POST',
        body: jpeg,
        headers: { 'Content-Type': 'image/jpeg' },
        signal: AbortSignal.any([task.signal, AbortSignal.timeout(20000)]),
      })
      if (!response.ok)
        throw new Error(
          response.status === 403
            ? 'Недостаточно прав для записи пробы.'
            : 'Сервис распознавания недоступен. Повторите пробу позже.',
        )
      const result: Vision = await response.json()
      setSample({ ...frame, result })
    } catch (error) {
      if (!task.signal.aborted)
        setMessage(error instanceof Error ? error.message : 'Не удалось обработать кадр.')
    } finally {
      setPending(false)
    }
  }
  const found = sample?.result?.count
  return (
    <section className={styles.cameraPanel}>
      <dl className="sim-device-meta">
        <div>
          <dt>Камера</dt>
          <dd>{cameraLabel(current)}</dd>
        </div>
        <div>
          <dt>В кадре</dt>
          <dd>{current?.cameraPeople == null ? '—' : current.cameraPeople + ' чел.'}</dd>
        </div>
        <div>
          <dt>Достоверность</dt>
          <dd>
            {current?.cameraConfidence == null ? '—' : Math.round(current.cameraConfidence * 100) + ' %'}
          </dd>
        </div>
        <div>
          <dt>Объектив</dt>
          <dd>OV5640 · 68° по диагонали¹</dd>
        </div>
        <div>
          <dt>Высота</dt>
          <dd>{roomLayout(size).camera[1].toFixed(2)} м</dd>
        </div>
        {room && (
          <div>
            <dt>Съёмка</dt>
            <dd>
              {room.profile.resolution} px · каждые {room.profile.interval / 1000} с
            </dd>
          </div>
        )}
      </dl>
      <Link className="sensor-link" href="/?tab=room#settings">
        Параметры камеры и помещения →
      </Link>
      <p className="sim-muted">
        ¹ Расчётный угол. В режиме «Техника» видны границы кадра и питание 5 В.
      </p>
      {snapshot.mode !== 'real' && actual !== null && (
        <>
          <h3>Виртуальная камера</h3>
          <p className="sim-muted">
            Снимок сцены 640 × 480. Обработка одной пробы сохраняет результат в исследовании № 8, без
            записи изображения.
          </p>
          <div className="sim-command-buttons">
            <button
              type="button"
              className="sim-button"
              disabled={!canTest || busy || pending || actual <= 0}
              onClick={() => onPeople(actual - 1)}
            >
              Вышел
            </button>
            <strong>{actual} чел.</strong>
            <button
              type="button"
              className="sim-button"
              disabled={!canTest || busy || pending || actual >= limit}
              onClick={() => onPeople(actual + 1)}
            >
              Вошёл
            </button>
          </div>
          <label className="sim-tool-group">
            Расположение
            <select
              className="form-select"
              value={layout}
              onChange={(event) => setLayout(event.target.value as Layout)}
            >
              {Object.entries(layouts).map(([id, label]) => (
                <option key={id} value={id}>
                  {label}
                </option>
              ))}
            </select>
          </label>
          <label className="sim-debug-slider">
            <span>
              Наклон вниз<output>{angle}°</output>
            </span>
            <input
              type="range"
              min={5}
              max={60}
              value={angle}
              onChange={(event) => setAngle(Number(event.target.value))}
            />
          </label>
          <label className="sim-debug-slider">
            <span>
              Яркость кадра<output>{light} %</output>
            </span>
            <input
              type="range"
              min={20}
              max={150}
              step={5}
              value={light}
              onChange={(event) => setLight(Number(event.target.value))}
            />
          </label>
          {symbolic && (
            <p className="sim-muted">
              Для такой плотности фигуры уменьшены. Сократите число людей для корректного теста.
            </p>
          )}
          <div className="sim-command-buttons">
            <button
              type="button"
              className="sim-button"
              disabled={pending}
              onClick={() => void renderFrame(false)}
            >
              Снимок
            </button>
            <button
              type="button"
              className="sim-button sim-button-primary"
              disabled={busy || pending || !canTest || symbolic || !room}
              onClick={() => void renderFrame(true)}
            >
              Распознать
            </button>
          </div>
          {!canTest && (
            <p className="sim-muted">Изменение числа людей и запуск пробы доступны оператору.</p>
          )}
          {canTest && (
            <label className="sim-tool-group">
              <span>
                <input
                  type="checkbox"
                  checked={series}
                  onChange={(event) => setSeries(event.target.checked)}
                />{' '}
                Серия для ML каждые 5 с
              </span>
              <small>
                Пока карточка открыта и вкладка видима. Пробы сохраняются без кадров. Для сравнения нужна
                история от 25 минут.
              </small>
            </label>
          )}
          {pending && <p role="status">Обрабатываем кадр…</p>}
          {sample && (
            <figure ref={preview}>
              {/* eslint-disable-next-line @next/next/no-img-element -- ephemeral in-memory blob */}
              <img src={sample.url} alt="Синтетический кадр из точки установки OV5640" />
              <figcaption>
                {sample.conditions} · задано {sample.actual}
                {sample.result &&
                  (found == null
                    ? ' · нет оценки'
                    : ' · найдено ' + found + ' · ошибка ' + Math.abs(found - sample.actual) + ' чел.')}
              </figcaption>
            </figure>
          )}
          {message && <p role="alert">{message}</p>}
        </>
      )}
    </section>
  )
}
