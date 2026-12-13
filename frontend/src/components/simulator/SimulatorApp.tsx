'use client'

import { useCallback, useEffect, useMemo, useRef, useState } from 'react'
import type { ReactNode } from 'react'

import { sendControlCommand } from '../../lib/client-api'
import { getCo2Level } from '../../lib/air-quality'
import { sensorQualityLabels } from '../../lib/telemetry'
import { CameraPanel, useStandCamera } from './CameraPanel'
import { cameraId } from './scene/roomLayout'
import SceneCanvas from './SceneLoader'
import StandBootScreen from './StandBootScreen'
import SimulatorParameter from './SimulatorParameter'
import { getSimulatorBootStage } from './boot-state'
import { useSceneFullscreen } from './useSceneFullscreen'
import { useSimulatorState } from './useSimulatorState'
import type { CutawayMode, SimulatorSnapshot, VisualizationMode } from './types'
import type { CadAnchors, Point } from './scene/CadRoom'
import type { CameraCommand, CameraView } from './scene/CameraRig'
import { getLoginHref } from '../../lib/auth-navigation'
import AppHeader from '../AppHeader'
import { predictionStatusLabels } from '../DataStatus'
import { ventilationState } from '../../lib/ventilation'
import { useAccessSession } from '../auth/AccessSessionProvider'
import styles from './SimulatorApp.module.css'

type DeviceDescription = { title: string; category: string; zone: string; interface: string; purpose: string }

const MODE_OPTIONS: Array<{ id: VisualizationMode; label: string; short?: string; help: string }> = [
  { id: 'normal', label: 'Общий вид', short: 'Обзор', help: 'Оборудование и стенд' },
  { id: 'airflow', label: 'Воздушный поток', short: 'Поток', help: 'Поток по фактическому расходу' },
  { id: 'sensors', label: 'Датчики', help: 'Узлы и измерительные точки' },
  { id: 'wiring', label: 'Проводка', help: 'Питание, земля и сигнальные линии' },
  { id: 'technical', label: 'Техника', help: 'Электроника и состояние оборудования' },
]

const CUTAWAY_LABELS: Record<CutawayMode, string> = {
  hidden: 'Разрез',
  transparent: 'Прозрачный вид',
  visible: 'Целая комната',
}

const DEVICE_INFO: Record<string, DeviceDescription> = {
  [cameraId]: { title: 'XIAO ESP32S3 Sense', category: 'Камера', zone: 'Над окном', interface: 'USB-C · 5 В · Wi-Fi', purpose: 'Локальный подсчёт людей по кадрам OV5640 без распознавания лиц.' },
  'sensor.scd41.indoor': { title: 'Sensirion SCD41', category: 'Датчик воздуха', zone: 'Внутренний узел', interface: 'I²C', purpose: 'Измерение CO₂, температуры и относительной влажности в комнате.' },
  'sensor.sps30.indoor': { title: 'Sensirion SPS30', category: 'Датчик частиц', zone: 'Внутренний узел', interface: 'UART', purpose: 'Измерение массовой концентрации частиц PM1.0–PM10 в комнате.' },
  'sensor.sht45.outdoor': { title: 'Sensirion SHT45', category: 'Датчик воздуха', zone: 'Наружный узел', interface: 'I²C', purpose: 'Измерение наружной температуры и относительной влажности в погодозащитном экране.' },
  'sensor.sps30.outdoor': { title: 'Sensirion SPS30', category: 'Датчик частиц', zone: 'Наружный узел', interface: 'UART', purpose: 'Измерение наружной концентрации частиц для оценки качества приточного воздуха.' },
  'device.esp32': { title: 'ESP32-DevKitC V4', category: 'Контроллер', zone: 'Шкаф управления', interface: 'I²C · UART · GPIO · Wi-Fi', purpose: 'Сбор данных датчиков, исполнение команд и передача телеметрии AirCheck.' },
  'window.assembly': { title: 'Откидная фрамуга', category: 'Исполнительный узел', zone: 'Оконный узел', interface: 'Нижняя ось · ход 12°', purpose: 'Открывается внутрь. Положение на модели следует данным выбранного источника AirCheck.' },
  'window.actuator': { title: 'Цепной привод GEZE Slimchain', category: 'Исполнительный узел', zone: 'Оконный узел', interface: '24 В DC по проекту R02', purpose: 'Цепь перемещает верхнюю кромку фрамуги, боковые ограничители удерживают её на заданном ходу.' },
  'window.lock': { title: 'Запор GEZE Power Lock', category: 'Фурнитура', zone: 'Оконный узел', interface: 'Боковой ригель', purpose: 'Фиксирует закрытую фрамугу. Независимая обратная связь состояния запора в AirCheck отсутствует.' },
  'window.station': { title: 'Кнопочный пост окна', category: 'Местное управление', zone: 'Оконный узел', interface: 'Открытие · остановка · закрытие', purpose: 'Расположен рядом с окном для местного управления.' },
  'fan.intake': { title: 'Приточный Systemair K 100 EC', category: 'Вентиляция', zone: 'Приточный тракт', interface: '230 В AC · 0–10 В по проекту R02', purpose: 'Подаёт наружный воздух через фильтровальную секцию в помещение.' },
  'fan.exhaust': { title: 'Вытяжной Systemair K 100 EC', category: 'Вентиляция', zone: 'Вытяжной тракт', interface: '230 В AC · 0–10 В по проекту R02', purpose: 'Удаляет воздух из помещения через обратный клапан и наружный колпак.' },
  'cabinet': { title: 'Шкаф управления AC‑03', category: 'Монтажное оборудование', zone: 'Помещение', interface: 'Раздельные силовой и низковольтный вводы', purpose: 'Вмещает ESP32, защиту, силовые и сигнальные цепи. В режиме «Техника» видна монтажная панель.' },
  'power.psu_24v': { title: 'Mean Well HDR‑60‑24', category: 'Питание', zone: 'Шкаф управления', interface: '230 В AC → 24 В DC', purpose: 'Формирует низковольтное питание шкафа и оконного узла.' },
  'power.dc_dc': { title: 'Преобразователь DC/DC', category: 'Место под комплектующий', zone: 'Шкаф управления', interface: '24 В → 5 В', purpose: 'Место под преобразователь питания ESP32 и сенсорных цепей.' },
  'power.fan_interface': { title: 'Интерфейс вентиляторов', category: 'Место под комплектующий', zone: 'Шкаф управления', interface: 'Два изолированных канала · 0–10 В', purpose: 'Место под интерфейс задания оборотов двух вентиляторов.' },
  'power.window_safety': { title: 'Модуль безопасности окна', category: 'Место под комплектующий', zone: 'Шкаф управления', interface: 'Цепи защиты окна', purpose: 'Монтажный резерв под интерфейс защиты оконного узла.' },
  'power.protection': { title: 'Аппараты защиты', category: 'Места под комплектующие', zone: 'Шкаф управления', interface: 'Ввод и ветви вентиляторов', purpose: 'Монтажные места под аппараты отключения и защиту силовых ветвей.' },
  'power.terminal_blocks': { title: 'Клеммники и шины', category: 'Коммутация', zone: 'Шкаф управления', interface: '230 В · PE · SELV · данные', purpose: 'Раздельное подключение сетевого питания и низковольтных линий.' },
}

const DEBUG_LABELS: Record<string, string> = {
  occupancy: 'Людей в комнате',
  outdoor_co2_ppm: 'Наружный CO₂',
  outdoor_pm25_ug_m3: 'Наружный PM2.5',
  outdoor_temperature_c: 'Наружная температура',
  outdoor_humidity_percent: 'Наружная влажность',
  indoor_pm25_generation_ug_min: 'Источник PM2.5 внутри',
  wind_speed_m_s: 'Скорость ветра',
  infiltration_ach: 'Инфильтрация',
  filter_efficiency: 'Эффективность фильтра',
  intake_airflow_m3_h: 'Расход притока',
  exhaust_airflow_m3_h: 'Расход вытяжки',
  sensor_noise_percent: 'Шум датчиков',
}

function fmt(value: number | null | undefined, digits = 0): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : new Intl.NumberFormat('ru-RU', { maximumFractionDigits: digits }).format(value)
}

function co2ToneClass(snapshot: SimulatorSnapshot): string {
  const sensor = snapshot.sensors.find(item => item.id === 'indoor_climate')
  const level = sensor?.online && snapshot.settings ? getCo2Level(snapshot.indoor.co2_ppm, {
    normal: snapshot.settings.co2_normal_threshold, critical: snapshot.settings.co2_critical_threshold,
  }) : 'unknown'
  return level === 'normal' ? 'is-good' : level === 'elevated' ? 'is-warning' : level === 'critical' ? 'is-danger' : ''
}
function fanStateLabel(fan: SimulatorSnapshot['ventilation']['intake']): string {
  return fan.enabled === null ? 'нет подтверждения' : fan.enabled ? `${fmt(fan.rpm)} об/мин` : 'остановлен'
}
function signalLabel(value: boolean | null): string { return value === null ? 'нет данных' : value ? 'активен' : 'неактивен' }

async function requestJson<T>(url: string, init?: RequestInit): Promise<T> {
  const response = await fetch(url, { ...init, cache: 'no-store', headers: { 'Content-Type': 'application/json', ...init?.headers } })
  const result: unknown = await response.json().catch(() => null)
  if (!response.ok) {
    const message = typeof result === 'object' && result !== null && 'error' in result
      && typeof result.error === 'object' && result.error !== null && 'message' in result.error && typeof result.error.message === 'string'
      ? result.error.message
      : typeof result === 'object' && result !== null && 'detail' in result && typeof result.detail === 'string'
        ? result.detail
        : 'Сервер не выполнил действие'
    throw new Error(message)
  }
  return result as T
}

export default function SimulatorApp() {
  const { snapshot: reportedSnapshot, connected, error, diagnostics } = useSimulatorState()
  const snapshot = useMemo<SimulatorSnapshot | null>(() => {
    if (!reportedSnapshot || connected) return reportedSnapshot
    return { ...reportedSnapshot,
      sensors: reportedSnapshot.sensors.map(sensor => ({ ...sensor, online: false, quality: 'unknown', reason: 'Нет обновлений браузерного потока; показано последнее значение' })),
      window: { ...reportedSnapshot.window, motor_state: 'unknown', position_quality: reportedSnapshot.window.actual_position_percent === null ? 'unknown' : 'stale' },
      ventilation: { ...reportedSnapshot.ventilation, intake: { ...reportedSnapshot.ventilation.intake, enabled: null }, exhaust: { ...reportedSnapshot.ventilation.exhaust, enabled: null } },
    }
  }, [reportedSnapshot, connected])
  const realMode = snapshot?.mode === 'real'
  const camera = useStandCamera(snapshot?.device_id)
  const {size} = camera
  const { access, status: accessStatus } = useAccessSession()
  const [mode, setMode] = useState<VisualizationMode>('normal')
  const [cutaway, setCutaway] = useState<CutawayMode>('hidden')
  const [selectedId, setSelectedId] = useState<string | null>(null)
  const [selectedPoint, setSelectedPoint] = useState<Point | null>(null)
  const [cameraCommand, setCameraCommand] = useState<CameraCommand>({ id: 0, focus: null })
  const [view, setView] = useState<CameraView>('overview')
  const [panel, setPanel] = useState<'devices' | 'controls' | 'tools' | null>(null)
  const [anchors, setAnchors] = useState<CadAnchors>(() => new Map())
  const [notice, setNotice] = useState<string | null>(null)
  const [rendererReady, setRendererReady] = useState(false)
  const [sceneReady, setSceneReady] = useState(false)
  const [sceneError, setSceneError] = useState<string | null>(null)
  const [sceneAttempt, setSceneAttempt] = useState(0)
  const [busy, setBusy] = useState(false)
  const [touchCameraMode, setTouchCameraMode] = useState(true)
  const [coarsePointer, setCoarsePointer] = useState(false)
  const [mobileMetricsExpanded, setMobileMetricsExpanded] = useState(false)
  const panelButtons = useRef<Partial<Record<'devices' | 'controls' | 'tools', HTMLButtonElement>>>({})
  const workspaceRef = useRef<HTMLElement>(null)
  const fullscreenToggleRef = useRef<HTMLButtonElement>(null)
  const fullscreen = useSceneFullscreen(workspaceRef, fullscreenToggleRef)
  const isOperator = accessStatus === 'ready' && (access?.role === 'operator' || access?.role === 'owner')
  const bootStage = sceneError ? 'error' : getSimulatorBootStage(Boolean(snapshot), rendererReady, sceneReady)
  const markRendererReady = useCallback(() => setRendererReady(true), [])
  const markSceneReady = useCallback(() => setSceneReady(true), [])
  const reportSceneError = useCallback((message: string) => setSceneError(message), [])
  const resetSceneStartup = useCallback(() => {
    setRendererReady(false)
    setSceneReady(false)
    setSceneError(null)
  }, [])
  const retryScene = useCallback(async () => {
    // The loader caches failed requests as well as assets.
    const { clearCadAsset } = await import('./scene/CadRoom')
    clearCadAsset()
    resetSceneStartup()
    setSceneAttempt((attempt) => attempt + 1)
  }, [resetSceneStartup])

  useEffect(() => {
    if (typeof window.matchMedia !== 'function') return
    const pointerQuery = window.matchMedia('(pointer: coarse)')
    const syncPointerMode = () => setCoarsePointer(pointerQuery.matches)
    syncPointerMode()
    pointerQuery.addEventListener('change', syncPointerMode)
    return () => pointerQuery.removeEventListener('change', syncPointerMode)
  }, [])

  const callAction = useCallback(async (action: string, payload: Record<string, string | number | boolean> = {}) => {
    if (realMode) { setNotice('Испытательные сценарии доступны в режиме симуляции.'); return }
    setBusy(true)
    setNotice(null)
    try {
      await requestJson('/api/simulator/actions', { method: 'POST', body: JSON.stringify({ action, payload }) })
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : 'Не удалось выполнить действие')
    } finally {
      setBusy(false)
    }
  }, [realMode])

  const sendDeviceCommand = useCallback(async (target: 'window' | 'intake' | 'exhaust', action: 'open' | 'close' | 'on' | 'off') => {
    if (!isOperator || !connected) return
    setBusy(true)
    setNotice(null)
    try {
      await sendControlCommand(target, action, snapshot?.device_id)
      setNotice('Команда добавлена в очередь AirCheck. Сцена изменится после фактического исполнения устройством.')
    } catch (cause) {
      setNotice(cause instanceof Error ? cause.message : 'Не удалось отправить команду')
    } finally {
      setBusy(false)
    }
  }, [isOperator, connected, snapshot?.device_id])

  const pick = useCallback((id: string, point: Point) => {
    setSelectedId(id)
    setSelectedPoint(point)
    setPanel('devices')
    setCameraCommand((previous) => ({ id: previous.id + 1, focus: point }))
  }, [])

  useEffect(() => {
    const point = selectedId && anchors.get(selectedId)
    if (point && point !== selectedPoint) {
      setSelectedPoint(point)
      setCameraCommand(previous=>({...previous,id:previous.id+1,focus:point}))
    }
  },[selectedId,anchors,selectedPoint])

  const [hidden, setHidden] = useState(false)
  useEffect(() => {
    const sync = () => setHidden(document.hidden)
    document.addEventListener('visibilitychange', sync)
    return () => document.removeEventListener('visibilitychange', sync)
  }, [])
  const viewOpener = useRef<HTMLButtonElement>(null)
  const [showView, setShowView] = useState(false)
  const [expandedPanel, setExpandedPanel] = useState(false)
  const linked = useRef(false)
  useEffect(() => {
    const id = new URLSearchParams(location.search).get('device')
    const point = id && anchors.get(id)
    if (id && point && !linked.current) {
      linked.current = true
      pick(id, point)
    }
  }, [anchors, pick])
  useEffect(() => {
    setExpandedPanel(false)
    setShowView(false)
    setMobileMetricsExpanded(false)
    document.getElementById('simulator-device-panel')?.scrollTo?.(0,0)
  }, [panel])
  const changeView = useCallback((next: CameraView) => {
    setView(next)
    if (next === 'plan') setCutaway('hidden')
    setSelectedId(null)
    setSelectedPoint(null)
    setCameraCommand((previous) => ({ id: previous.id + 1, focus: null, view: next }))
  }, [])

  const resetCamera = useCallback(() => {
    changeView('overview')
    setPanel(null)
    setMobileMetricsExpanded(false)
  }, [changeView])

  const closePanel = useCallback(() => {
    const opener = panel && panelButtons.current[panel]
    setPanel(null)
    if (opener) requestAnimationFrame(() => { if (opener.isConnected) opener.focus({preventScroll:true}) })
  }, [panel])

  useEffect(() => {
    if (!panel && !showView) return
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape' && !event.defaultPrevented) {
        event.preventDefault()
        event.stopPropagation()
        if (showView) { setShowView(false); viewOpener.current?.focus() }
        else closePanel()
      }
    }
    document.addEventListener('keydown', onKey, true)
    return () => document.removeEventListener('keydown', onKey, true)
  }, [panel, closePanel, showView])

  const selectedInfo = selectedId ? DEVICE_INFO[selectedId] : null
  const selectedSensor = useMemo(() => {
    if (!selectedId) return undefined
    const id = selectedId === 'sensor.scd41.indoor'
      ? 'indoor_climate'
      : selectedId === 'sensor.sps30.indoor'
        ? 'indoor_particles'
        : selectedId === 'sensor.sht45.outdoor'
          ? 'outdoor_climate'
          : selectedId === 'sensor.sps30.outdoor'
            ? 'outdoor_particles'
            : null
    return id ? snapshot?.sensors.find((sensor) => sensor.id === id) : undefined
  }, [selectedId, snapshot])

  if (!snapshot) {
    return <StandBootScreen stage="snapshot" errorMessage={error ?? undefined} />
  }

  const airflow = snapshot.airflow
  const candidate = snapshot.backend.forecast
  const outdated = !!candidate?.target_time && Date.parse(candidate.target_time) <= Date.now()
  const forecast = connected && snapshot.backend.online && !outdated && diagnostics?.prediction === 'ready' ? candidate : null
  const availability = !connected || !snapshot.backend.online ? 'Нет связи' : outdated ? predictionStatusLabels.stale : diagnostics && diagnostics.prediction !== 'ready' ? predictionStatusLabels[diagnostics.prediction] : 'Нет прогноза'
  const windowMoving = snapshot.window.motor_state === 'opening' || snapshot.window.motor_state === 'closing'

  return (
    <>
      <main className={`simulator-page ${styles.viewer}`} aria-hidden={bootStage ? true : undefined} inert={bootStage ? true : undefined}>
        <section id="simulator-workspace" ref={workspaceRef} className={'simulator-workspace' + (fullscreen.expanded ? ' is-expanded' : '')} role={fullscreen.expanded ? 'dialog' : undefined} aria-modal={fullscreen.expanded ? true : undefined} aria-label="Рабочая область 3D-стенда">
          <div className={styles.stage}>
            <SceneCanvas size={size} angle={camera.angle} capture={camera.capture} layout={camera.layout}
              cameraCount={camera.current?.cameraPeople??null} online={camera.online} hidden={hidden} key={sceneAttempt} snapshot={snapshot} mode={mode} cutaway={cutaway} selectedId={selectedId} cameraCommand={cameraCommand} touchCameraMode={touchCameraMode} touchDevice={coarsePointer} onSelect={pick} onAnchors={setAnchors} onClearSelection={() => {
              setSelectedId(null)
              setSelectedPoint(null)
              if (panel === 'devices') setPanel(null)
            }} onRendererReady={markRendererReady} onFirstFrame={markSceneReady} onSceneRestart={resetSceneStartup} onSceneError={reportSceneError} />
          </div>

          <AppHeader variant="simulator" className={styles.header} navClass={styles.siteNav}>
            <div className={styles.connection}>
              <span className={'sim-status-pill ' + (connected ? 'is-online' : 'is-offline')}><i />{connected ? 'Поток подключён' : 'Нет обновлений'}</span>
              <span className={'sim-status-pill ' + (connected && snapshot.backend.online ? 'is-online' : 'is-warning')}><i />{connected ? snapshot.backend.online ? 'Сервер доступен' : 'Нет связи с сервером данных' : 'Нет свежего статуса сервера'}</span>
              <span className="sim-device-id">Узел <strong>{snapshot.device_id}</strong></span>
            </div>
          </AppHeader>

          <div className={styles.top}>
            <div className={styles.heading}>
              <h1>Цифровой стенд</h1>
              <p>{realMode ? 'Реальная система · ESP32' : 'Симуляция · испытательный режим'}</p>
            </div>
            <nav className={styles.tabs} aria-label="Разделы цифрового стенда">
              {(['devices', 'controls', 'tools'] as const).map(item => (
                <button key={item} ref={button => { if (button) panelButtons.current[item] = button }}
                  type="button" aria-expanded={panel === item} aria-controls="simulator-device-panel"
                  onClick={() => setPanel(current => current === item ? null : item)}>
                  {item === 'devices' ? 'Устройства' : item === 'controls' ? 'Сценарии' : realMode ? 'Диагностика' : 'Инструменты'}
                </button>
              ))}
            </nav>
            <div className={styles.readings}>
              {(!connected || !snapshot.backend.online) && (
                <span className="stream-alert" role="status">
                  {connected ? 'Сервер недоступен' : 'Нет обновлений'} · {new Date(snapshot.timestamp).toLocaleTimeString('ru-RU')}
                </span>
              )}
              <div className={styles.metrics} role="group" aria-label="Показатели воздуха">
                <div className={styles.metric}>
                  <span>CO₂ · Внутри <i className={co2ToneClass(snapshot)} /></span>
                  <strong>{fmt(snapshot.indoor.co2_ppm)} <small>ppm</small></strong>
                </div>
                <button className={styles.metricsToggle} type="button" aria-expanded={mobileMetricsExpanded}
                  aria-controls="simulator-air-metrics" onClick={() => setMobileMetricsExpanded(expanded => !expanded)}>
                  {mobileMetricsExpanded ? 'Скрыть показатели' : 'Показатели'}
                </button>
                <div className={styles.metricsExtra} id="simulator-air-metrics" data-expanded={mobileMetricsExpanded}>
                  <div className={styles.metric}>
                    <span>PM2.5</span>
                    <strong>{fmt(snapshot.indoor.pm25_ug_m3, 1)} <small>мкг/м³</small></strong>
                  </div>
                  <div className={styles.metric}>
                    <span>Температура</span>
                    <strong>{fmt(snapshot.indoor.temperature_c, 1)} <small>°C</small></strong>
                  </div>
                  <div className={styles.metric}>
                    <span>Влажность</span>
                    <strong>{fmt(snapshot.indoor.humidity_percent)} <small>%</small></strong>
                  </div>
                  <div className={styles.metric}>
                    <span>Прогноз CO₂{forecast ? ' · +' + (forecast.horizon_minutes ?? 15) + ' мин' : ''}</span>
                    {forecast
                      ? <strong>{fmt(forecast.predicted_co2 ?? forecast.predicted_co2_15min)} <small>ppm</small></strong>
                      : <strong className={styles.availability}>{availability}</strong>}
                  </div>
                </div>
              </div>
            </div>
          </div>

          <aside id="simulator-device-panel" hidden={!panel} data-tall={expandedPanel} className={`simulator-sidebar ${styles.inspector}`}
            aria-label={panel === 'controls' ? 'Сценарии симуляции' : panel === 'tools' ? 'Инструменты стенда' : 'Информация об устройстве'}>
            {panel ? <>
              <div className={styles.inspectorTop}>
                <button className={styles.sheetSize} type="button" aria-label={expandedPanel ? 'Свернуть панель' : 'Увеличить панель'} onClick={()=>setExpandedPanel(!expandedPanel)}>{expandedPanel ? '↓' : '↑'}</button>
                {panel === 'devices' ? <label className="sim-tool-group"><span className="sim-tool-title">Устройство стенда</span>
                  <select className="form-select" aria-label="Устройство стенда" value={selectedId ?? ''} onChange={event => {
                    const id = event.target.value
                    const point = anchors.get(id)
                    if (point) pick(id, point)
                    else { setSelectedId(null); setSelectedPoint(null) }
                  }}>
                    <option value="">Все устройства</option>
                    {Object.entries(DEVICE_INFO).filter(([id]) => anchors.has(id)).map(([id, info]) => <option key={id} value={id}>{info.title} · {info.zone}</option>)}
                  </select>
                </label> : null}
                <button className="sim-icon-button" type="button" onClick={closePanel} aria-label={panel === 'devices' ? 'Закрыть сведения об устройстве' : 'Закрыть панель'} title="Закрыть панель"><ControlIcon kind="close" /></button>
              </div>
              {panel === 'devices' ? (
                <DevicePanel camera={camera} onPeople={value=>void callAction('debug_set',{key:'occupancy',value})} snapshot={snapshot} selectedId={selectedId} info={selectedInfo} sensor={selectedSensor} isOperator={isOperator} busy={busy || !connected} onCommand={sendDeviceCommand} />
              ) : panel === 'controls' ? (
                <ScenarioPanel snapshot={snapshot} isOperator={isOperator} busy={busy || !connected} onAction={callAction} />
              ) : (
                <ToolsPanel snapshot={snapshot} isOperator={isOperator} busy={busy || !connected} onAction={callAction} mode={mode} cutaway={cutaway} onMode={setMode} onCutaway={setCutaway} />
              )}
              <div className="simulator-sidebar-bottom">
                {selectedId!==cameraId && anchors.has(cameraId) &&
                  <button type="button" className="sim-button" onClick={()=>pick(cameraId,anchors.get(cameraId)!)}>Камера и подсчёт людей</button>}
                <p className="sim-muted">{camera.room?.profile.name ?? 'Эталон CAD R02'} · {fmt(size.length,2)} × {fmt(size.width,2)} × {fmt(size.height,2)} м
                  {!realMode && <> · расчёт {fmt(snapshot.simulation.room_volume_m3,2)} м³{snapshot.simulation.experiment_id ? ' · идёт запись' : ''}</>}
                </p>
                <details className="sim-muted"><summary>Паспорт стенда</summary>
                  <p>Контроллер ESP32 и отдельный узел камеры. Геометрический объём {fmt(size.length*size.width*size.height,2)} м³. Исходный R02 — 80,64 м³.</p>
                  {!realMode && <p>Для помещений сложной формы расчётный объём задаётся отдельно. Расход и кратность воздухообмена вычисляет модель.</p>}
                </details>
                <a className="sensor-link" href="/experiments">Эксперименты и протоколы →</a>
                {notice ? <p className="sim-feedback" role="status">{notice}</p> : null}
                <div className="sim-outdoor-strip"><span><i className="sim-outdoor-icon">↗</i><span>Наружный воздух</span></span><strong>{fmt(snapshot.outdoor.temperature_c, 1)} °C <b>·</b> {fmt(snapshot.outdoor.humidity_percent)}% RH</strong><small>PM2.5 {fmt(snapshot.outdoor.pm25_ug_m3, 1)} мкг/м³</small></div>
                <div className="simulator-footnote"><span>{realMode ? 'ESP32' : 'SIM'} · {connected ? 'поток активен' : 'последний снимок'}</span><span>{new Date(snapshot.timestamp).toLocaleTimeString('ru-RU')}</span></div>
              </div>
            </> : null}
          </aside>

          <div className={styles.bottom}>
            {fullscreen.error ? <p className={styles.fullscreenNotice} role="alert">{fullscreen.error}</p> : null}
            <div className={styles.state}>
              <div className="sim-stage-state" aria-label={ventilationState(snapshot.ventilation.exhaust.enabled, snapshot.ventilation.intake.enabled).label}><span className={!connected || ['fault','unknown'].includes(snapshot.window.motor_state) ? 'sim-live-indicator is-unknown' : windowMoving ? 'sim-live-indicator is-moving' : 'sim-live-indicator'} /><strong>Окно</strong> {snapshot.window.motor_state === 'opening' ? 'открывается' : snapshot.window.motor_state === 'closing' ? 'закрывается' : snapshot.window.motor_state === 'fault' ? 'ошибка' : snapshot.window.motor_state === 'unknown' || snapshot.window.actual_position_percent === null ? 'нет подтверждения' : `${fmt(snapshot.window.actual_position_percent)}%`}<span className="sim-state-divider" /><strong>Приток</strong> {fanStateLabel(snapshot.ventilation.intake)}<span className="sim-state-divider" /><strong>Вытяжка</strong> {fanStateLabel(snapshot.ventilation.exhaust)}</div>
              <div className={styles.flowCaption}>{realMode ? 'Расход и энергия не измеряются' : <>Оценка · {fmt(snapshot.simulation.room_volume_m3,2)} м³ · <strong>{fmt(airflow.total_effective_m3_h)} м³/ч</strong> · {fmt(airflow.air_changes_per_hour, 2)} ACH</>}</div>
            </div>
            <div className={styles.toolbar}>
              <div className={styles.modes} role="group" aria-label="Режим отображения сцены">
                {MODE_OPTIONS.map(option => <button key={option.id} type="button" aria-pressed={mode === option.id} aria-label={option.label} onClick={() => setMode(option.id)} title={option.help}>
                  {option.short ? <><span className={styles.modeLabel}>{option.label}</span><span className={styles.shortLabel}>{option.short}</span></> : option.label}
                </button>)}
              </div>
              <div className={styles.camera} data-open={showView} role="group" aria-label="Камера и вид комнаты">
                <button type="button" ref={viewOpener} className={styles.viewButton} aria-expanded={showView} onClick={()=>setShowView(!showView)}>Вид</button>
                <div className={styles.cameraOptions}>
                <label><span className="sr-only">Ракурс</span><select value={view} onChange={event => changeView(event.target.value as CameraView)}><option value="overview">Из комнаты</option><option value="exterior">С фасада</option><option value="plan">Сверху</option></select></label>
                <label><span className="sr-only">Режим стены</span><select value={cutaway} onChange={event => setCutaway(event.target.value as CutawayMode)}>{(['hidden', 'transparent', 'visible'] as const).map(value => <option key={value} value={value}>{CUTAWAY_LABELS[value]}</option>)}</select></label>
                </div>
                {coarsePointer ? <button className="sim-icon-button" type="button" aria-pressed={touchCameraMode} aria-label={touchCameraMode ? 'Выключить управление камерой' : 'Включить управление камерой'} onClick={() => setTouchCameraMode(enabled => !enabled)} title="Управление камерой"><ControlIcon kind="touch" /></button> : null}
                <button className="sim-icon-button" type="button" onClick={resetCamera} aria-label="Сбросить камеру" title="Сбросить камеру"><ControlIcon kind="reset" /></button>
                <button className="sim-icon-button" type="button" onClick={() => selectedPoint && setCameraCommand(previous => ({ id: previous.id + 1, focus: selectedPoint }))} disabled={!selectedPoint} aria-label="Сфокусировать камеру на выбранном устройстве" title="Фокус на выбранном устройстве"><ControlIcon kind="focus" /></button>
                <button ref={fullscreenToggleRef} className="sim-icon-button" type="button" onClick={() => void fullscreen.toggle()} disabled={fullscreen.pending} aria-busy={fullscreen.pending} aria-pressed={fullscreen.expanded} aria-controls="simulator-workspace" aria-label={fullscreen.expanded ? 'Выйти из полноэкранного режима' : 'Развернуть 3D-стенд на весь экран'} title={fullscreen.expanded ? 'Выйти из полноэкранного режима · Esc' : 'Развернуть 3D-стенд на весь экран'}><ControlIcon kind={fullscreen.expanded ? 'collapse' : 'expand'} /></button>
              </div>
            </div>
            {coarsePointer ? null : <p className={styles.hint}>ЛКМ · сдвиг <span>ПКМ · вращение</span> <span>Колесо · масштаб</span></p>}
          </div>
        </section>
      </main>
      {bootStage ? <StandBootScreen stage={bootStage} errorMessage={sceneError ?? undefined} onRetry={bootStage === 'error' ? retryScene : undefined} /> : null}
    </>
  )
}

function PanelHeading({ eyebrow, title, description, children }: { eyebrow: string; title: string; description?: string; children?: ReactNode }) {
  return <div className="sim-panel-heading"><span className="eyebrow">{eyebrow}</span><h2>{title}</h2>{description ? <p>{description}</p> : null}{children}</div>
}

function DeviceChanges({state,at}:{state?:string;at:string}) {
  const [changes,setChanges] = useState<{state:string;at:string}[]>([])
  const previous = useRef<string|undefined>(undefined)
  useEffect(()=>{
    if(!state || previous.current===state)return
    previous.current=state
    setChanges(rows=>[{state,at},...rows].slice(0,8))
  },[state,at])
  if(!changes.length)return null
  return <details className="sim-muted">
    <summary>Изменения с момента выбора</summary>
    {changes.map((row,i)=><p key={i}>{new Date(row.at).toLocaleTimeString('ru-RU')} · {row.state}</p>)}
  </details>
}

function DevicePanel({
  camera,
  onPeople,
  snapshot,
  selectedId,
  info,
  sensor,
  isOperator,
  busy,
  onCommand,
}: {
  snapshot: SimulatorSnapshot
  selectedId: string | null
  camera: ReturnType<typeof useStandCamera>
  onPeople:(value:number)=>void
  info: DeviceDescription | null
  sensor: SimulatorSnapshot['sensors'][number] | undefined
  isOperator: boolean
  busy: boolean
  onCommand: (target: 'window' | 'intake' | 'exhaust', action: 'open' | 'close' | 'on' | 'off') => Promise<void>
}) {
  const stateRows: Array<[string, string]> = []
  if (selectedId === 'window.assembly' || selectedId === 'window.actuator') stateRows.push(['Положение', `${fmt(snapshot.window.actual_position_percent)}% / цель ${fmt(snapshot.window.target_position_percent)}%`], ['Привод', snapshot.window.motor_state.toUpperCase()], ['Геркон', snapshot.window.reed_switch === null ? 'Нет данных' : snapshot.window.reed_switch ? 'Активен' : 'Неактивен'], ['Концевики', `ОТКР ${signalLabel(snapshot.window.open_limit_switch)} · ЗАКР ${signalLabel(snapshot.window.close_limit_switch)}`])
  if (selectedId === 'fan.intake' || selectedId === 'fan.exhaust') {
    const fan = selectedId === 'fan.intake' ? snapshot.ventilation.intake : snapshot.ventilation.exhaust
    stateRows.push(['Состояние', fan.enabled === null ? 'Нет подтверждения' : fan.enabled ? 'Вращение подтверждено' : 'Вращение не обнаружено'], ['Обороты', `${fmt(fan.rpm)} об/мин`], ['Расход', `${fmt(fan.airflow_m3_h)} м³/ч`], ['Фильтр', snapshot.ventilation.filter_enabled === null ? 'Нет измерения' : `${snapshot.ventilation.filter_enabled ? 'установлен' : 'не используется'} · ${fmt(snapshot.ventilation.filter_efficiency === null ? null : snapshot.ventilation.filter_efficiency * 100)}%`])
  }
  if (selectedId?.startsWith('power.')) stateRows.push(['Питание по проекту R02', '230 В AC · 24 В DC · 5 В DC'], ['Обратная связь питания', 'Отдельной телеметрии нет'])
  if (selectedId === 'device.esp32') stateRows.push(['Связь ESP32–сервер', snapshot.connection ? snapshot.connection.controller === 'online' ? 'Есть свежий отчёт' : snapshot.connection.controller === 'stale' ? 'Отчёт устарел' : 'Нет свежего отчёта' : snapshot.backend.online ? 'Виртуальный узел на связи' : 'Нет связи'], ['Device ID', snapshot.device_id], ['Команды в очереди', String(snapshot.backend.pending_commands)])

  const readings = sensor?.readings ?? {}
  const readingEntries = Object.entries(readings).filter(([, value]) => value !== null)
  return (
    <>
      <div className="sim-sidebar-primary">
        <PanelHeading eyebrow="Узел стенда" title={info?.title ?? 'Выберите устройство'} description={info?.purpose ?? 'Нажмите на оборудование в 3D-сцене, чтобы открыть назначение и текущие показания.'}>
          {selectedId ? <span className="sim-device-chip"><i className={sensor?.online === false || (selectedId===cameraId && !camera.online) ? 'is-offline' : ''} />{info?.category ?? 'Оборудование'} · {selectedId}</span> : null}
        </PanelHeading>
        {info ? <dl className="sim-device-meta"><div><dt>Размещение</dt><dd>{info.zone}</dd></div><div><dt>Интерфейс</dt><dd>{info.interface}</dd></div><div><dt>Доступ</dt><dd>{isOperator ? 'Управление доступно' : 'Только просмотр'}</dd></div></dl> : null}
        {sensor ? (
          <div className="sim-reading-group"><div className="sim-reading-group-title"><span>{sensor.online ? 'Текущие показания' : 'Последние полученные показания'}</span><span className={'sim-device-online ' + (sensor.online ? 'is-online' : 'is-offline')}>{sensor.reason ?? (sensor.quality ? sensorQualityLabels[sensor.quality] : sensor.online ? 'Данные получены' : 'Нет достоверных данных')}</span></div>{sensor.last_good_at ? <p className="sim-muted">Измерено: {new Date(sensor.last_good_at).toLocaleString('ru-RU')}</p> : null}
            {readingEntries.length ? readingEntries.map(([key, value]) => <div className="sim-reading-row" key={key}><span>{key === 'co2' ? 'CO₂' : key === 'pm25' ? 'PM2.5' : key === 'temperature' ? 'Температура' : key === 'humidity' ? 'Влажность' : key}</span><strong>{fmt(value, key === 'pm25' || key === 'temperature' ? 1 : 0)} <small>{key === 'co2' ? 'ppm' : key === 'pm25' ? 'мкг/м³' : key === 'temperature' ? '°C' : key === 'humidity' ? '%' : ''}</small></strong></div>) : <p className="sim-muted">Датчик недоступен или ещё не передал показания.</p>}
          </div>
        ) : null}
        {selectedId && <DeviceChanges key={selectedId} at={snapshot.timestamp}
          state={sensor ? sensor.online ? 'Датчик на связи' : sensor.reason || 'Датчик недоступен' :
          selectedId.startsWith('window.') ? snapshot.window.motor_state+' · '+fmt(snapshot.window.actual_position_percent)+'%' :
          selectedId.startsWith('fan.') ? fanStateLabel(selectedId==='fan.intake'?snapshot.ventilation.intake:snapshot.ventilation.exhaust) :
          selectedId==='device.esp32' ? stateRows[0]?.[1] : undefined}/>}
        {info && stateRows.length ? <div className="sim-reading-group"><div className="sim-reading-group-title"><span>Состояние узла</span><span className="sim-live-label">СОСТОЯНИЕ</span></div>{stateRows.map(([label, value]) => <div className="sim-reading-row" key={label}><span>{label}</span><strong>{value}</strong></div>)}</div> : null}
      </div>
      {selectedId===cameraId ? <CameraPanel camera={camera} snapshot={snapshot} canTest={isOperator} busy={busy} onPeople={onPeople}/> :
      <div className="sim-sidebar-control-block">
        <div className="sim-control-block-heading"><span>Команды устройствам</span><small>через очередь AirCheck</small></div>
        {!isOperator ? <div className="sim-readonly-note">Для отправки команд войдите с правами оператора. <a href={getLoginHref('/simulator')}>Войти →</a></div> : selectedId === 'window.assembly' || selectedId === 'window.actuator' ? <div className="sim-command-buttons"><button type="button" className="sim-button sim-button-primary" disabled={busy || windowMoving(snapshot)} onClick={() => void onCommand('window', 'open')}>Открыть окно</button><button type="button" className="sim-button" disabled={busy || windowClosed(snapshot)} onClick={() => void onCommand('window', 'close')}>Закрыть</button></div> : selectedId === 'fan.intake' || selectedId === 'fan.exhaust' ? <div className="sim-command-buttons"><button type="button" className="sim-button sim-button-primary" disabled={busy || (selectedId === 'fan.intake' ? snapshot.ventilation.intake.enabled : snapshot.ventilation.exhaust.enabled) === null} onClick={() => void onCommand(selectedId === 'fan.intake' ? 'intake' : 'exhaust', selectedId === 'fan.intake' ? snapshot.ventilation.intake.enabled ? 'off' : 'on' : snapshot.ventilation.exhaust.enabled ? 'off' : 'on')}>{(selectedId === 'fan.intake' ? snapshot.ventilation.intake.enabled : snapshot.ventilation.exhaust.enabled) ? 'Выключить' : 'Включить'}</button></div> : <p className="sim-readonly-note">Выберите окно или вентилятор, чтобы отправить команду. Сцена обновится после подтверждения устройства.</p>}
      </div>}
    </>
  )
}

function windowMoving(snapshot: SimulatorSnapshot) { return snapshot.window.motor_state === 'opening' || snapshot.window.motor_state === 'closing' }
function windowClosed(snapshot: SimulatorSnapshot) { return snapshot.window.actual_position_percent !== null && snapshot.window.actual_position_percent <= 0.01 || snapshot.window.motor_state === 'closing' }

function ScenarioPanel({ snapshot, isOperator, busy, onAction }: { snapshot: SimulatorSnapshot; isOperator: boolean; busy: boolean; onAction: (action: string, payload?: Record<string, string | number | boolean>) => Promise<void> }) {
  if (snapshot.mode === 'real') return <div className="sim-sidebar-primary"><PanelHeading eyebrow="Источник данных" title="Подключена ESP32" description="Сцена показывает телеметрию физической системы. Испытательные сценарии доступны при запуске системы в режиме симуляции." /><p className="sim-muted">Команды реальным механизмам находятся на вкладке «Устройства».</p></div>
  return (
    <div className="sim-sidebar-primary">
      <PanelHeading eyebrow="Среда помещения" title="Сценарии демонстрации" description="Готовые исходные условия загружаются из конфигурации Simulation Core. Выберите условия для проверки вентиляции и автоматики." />
      <div className="sim-scenario-current"><span>Текущий сценарий</span><strong>{snapshot.simulation.scenario}</strong><small>{snapshot.simulation.occupancy} {snapshot.simulation.occupancy === 1 ? 'человек' : 'чел.'} · скорость {fmt(snapshot.simulation.speed)}×</small></div>
      <div className="sim-scenario-list">{snapshot.simulation.scenarios.map((scenario, index) => <button key={scenario.id} type="button" aria-pressed={scenario.title === snapshot.simulation.scenario} disabled={!isOperator || busy} className={scenario.title === snapshot.simulation.scenario ? 'is-selected' : ''} onClick={() => void onAction('scenario', { scenario_id: scenario.id })}><span className="sim-scenario-number">{String(index + 1).padStart(2, '0')}</span><span>{scenario.title}</span><span aria-hidden="true">→</span></button>)}</div>
      <div className="sim-auto-demo-card"><div><span className="eyebrow">Сквозная демонстрация</span><strong>{snapshot.demo.active ? snapshot.demo.phase : 'Автоматический показ'}</strong><p>{snapshot.demo.detail}</p></div><button className="sim-button sim-button-primary" type="button" disabled={!isOperator || busy || snapshot.demo.active} onClick={() => void onAction('demo_start')}>{snapshot.demo.active ? 'Идёт показ' : 'Запустить'}</button>{snapshot.demo.active && isOperator ? <button className="sim-button" type="button" disabled={busy} onClick={() => void onAction('demo_stop')}>Остановить</button> : null}</div>
      {!isOperator ? <p className="sim-readonly-note">Сценарии и demo доступны оператору. <a href={getLoginHref('/simulator')}>Войти →</a></p> : null}
    </div>
  )
}

function ToolsPanel({ snapshot, isOperator, busy, onAction, mode, cutaway, onMode, onCutaway }: { mode: VisualizationMode; cutaway: CutawayMode; snapshot: SimulatorSnapshot; isOperator: boolean; busy: boolean; onAction: (action: string, payload?: Record<string, string | number | boolean>) => Promise<void>; onMode: (mode: VisualizationMode) => void; onCutaway: (mode: CutawayMode) => void }) {
  const real = snapshot.mode === 'real'
  return (
    <div className="sim-sidebar-primary">
      <PanelHeading eyebrow="Представление сцены" title={real ? 'Диагностика системы' : 'Инструменты стенда'} description={real ? 'Состояние контроллера и слои отображения.' : 'Управление камерой, слоями оборудования и тестовыми параметрами симуляции.'} />
      {real ? <div className="sim-reading-group"><p className="sim-muted">Последний приём: {snapshot.connection?.received_at ? new Date(snapshot.connection.received_at).toLocaleString('ru-RU') : 'нет данных'}</p>{snapshot.telemetry ? <dl className="sim-device-meta"><div><dt>Прошивка</dt><dd>{snapshot.telemetry.frame.controller.firmware_version}</dd></div><div><dt>Uptime</dt><dd>{fmt(snapshot.telemetry.frame.controller.uptime_ms / 1000)} с</dd></div><div><dt>Свободная память</dt><dd>{fmt(snapshot.telemetry.frame.controller.free_heap)} байт</dd></div><div><dt>Минимум памяти</dt><dd>{fmt(snapshot.telemetry.frame.controller.minimum_free_heap)} байт</dd></div><div><dt>Пакет / очередь</dt><dd>{snapshot.telemetry.frame.sequence} / {snapshot.telemetry.frame.controller.queue_depth}</dd></div>{Object.entries(snapshot.telemetry.frame.controller.stack_watermarks ?? {}).map(([task, bytes]) => <div key={task}><dt>Стек {task}: минимум свободного</dt><dd>{fmt(bytes)} байт</dd></div>)}</dl> : null}{snapshot.warnings?.map(message => <p className="sim-readonly-note" key={message}>{message}</p>)}</div> : <div className="sim-tool-group"><span className="sim-tool-title">Скорость симуляции</span><div className="sim-speed-options">{snapshot.simulation.supported_speeds.map((speed) => <button key={speed} type="button" disabled={!isOperator || busy} aria-pressed={snapshot.simulation.speed === speed} className={snapshot.simulation.speed === speed ? 'is-active' : ''} onClick={() => void onAction('speed', { speed })}>{speed === 0 ? 'Пауза' : `${fmt(speed)}×`}</button>)}</div></div>}
      <div className="sim-tool-group"><span className="sim-tool-title">Слои отображения</span><div className="sim-tool-choice-list">{MODE_OPTIONS.map((option) => <button key={option.id} type="button" aria-pressed={mode === option.id} className={mode === option.id ? 'is-active' : ''} onClick={() => onMode(option.id)}><span>{option.label}</span><small>{option.help}</small></button>)}</div></div>
      <div className="sim-tool-group"><span className="sim-tool-title">Передняя стена и потолок</span><div className="sim-cutaway-options">{(['visible', 'transparent', 'hidden'] as const).map((value) => <button key={value} type="button" aria-pressed={cutaway === value} className={cutaway === value ? 'is-active' : ''} onClick={() => onCutaway(value)}>{CUTAWAY_LABELS[value]}</button>)}</div></div>
      {!real ? <details className="sim-debug-panel" >
        <summary><span><b>Параметры среды</b><small>Изменение условий среды</small></span><i>⌄</i></summary>
        {!isOperator ? <p className="sim-readonly-note">Настройки доступны только оператору.</p> : <div className="sim-debug-fields">{Object.entries(snapshot.simulation.developer_parameters).map(([key, parameter]) => {
          const value = snapshot.simulation.developer_values[key]
          if (value === undefined) return null
          return <SimulatorParameter key={key} parameter={parameter} value={value} label={DEBUG_LABELS[key] ?? key} disabled={busy}
            percent={key === 'filter_efficiency'} unit={key.endsWith('percent') || key === 'filter_efficiency' ? '%' : key.endsWith('_c') ? ' °C' : key.endsWith('_m3_h') ? ' м³/ч' : key.endsWith('_ppm') ? ' ppm' : key.endsWith('_ug_m3') ? ' мкг/м³' : key.endsWith('_m_s') ? ' м/с' : key === 'infiltration_ach' ? ' ACH' : undefined}
            onCommit={value => void onAction('debug_set', { key, value })} />
        })}</div>}
      </details> : null}
      {snapshot.backend.message ? <div className="sim-backend-message"><span className={snapshot.backend.online ? 'is-online' : 'is-offline'} />{snapshot.backend.message}</div> : null}
    </div>
  )
}

function ControlIcon({ kind }: { kind: 'reset' | 'focus' | 'close' | 'touch' | 'expand' | 'collapse' }) {
  const paths = {
    reset: 'M3 10a9 9 0 1 1 2 8M3 4v6h6M12 8v4l3 2',
    focus: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
    close: 'm6 6 12 12M18 6 6 18',
    touch: 'M11 12V5a1.5 1.5 0 0 1 3 0v5l4 1a2 2 0 0 1 1.6 2l-.3 4.2A3 3 0 0 1 16.3 20h-3.1a4 4 0 0 1-3.2-1.6l-4-5.3a1.5 1.5 0 0 1 2.2-2l2.8 2.3',
    expand: 'M8 3H3v5m13-5h5v5M3 16v5h5m8 0h5v-5',
    collapse: 'M3 8h5V3m8 0v5h5M8 21v-5H3m13 5v-5h5',
  }
  return <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
    <path d={paths[kind]} />
    {kind === 'focus' ? <circle cx="12" cy="12" r="3" /> : null}
  </svg>
}
