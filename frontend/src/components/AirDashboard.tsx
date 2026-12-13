'use client'
import { ventilationState } from '../lib/ventilation'
import { Icon } from './Icon'
import { formatTime, formatValue, formatTimestamp } from '../lib/format'
import { AirContextCards, AirComparison } from './AirContext'
import { SettingsPanel, type SettingsTab } from './SettingsPanel'
export { AirContextCards, AirComparison, SettingsPanel }
import LongHistoryPanel from './LongHistoryPanel'
import EventJournal from './EventJournal'
import { liveMeasurement, mergeObservationHistory } from '../lib/telemetry-view'
import {RoomDetails,peopleLabel} from './RoomPanel'
import TelemetryDiagnostics, { SensorHealth } from './TelemetryDiagnostics'

import React, { useCallback, useEffect, useId, useMemo, useRef, useState } from 'react'
import type { MouseEvent, ReactNode } from 'react'
import { createPortal } from 'react-dom'

import {
  ClientApiError,
  getControlStatus,
  getHistory,
  getLatestDashboard,
  getNodeSettings,
  sendControlCommand,
  sendVentilationCommand,
  updateNodeSettings,
  type ClientControlAction,
  type ClientControlStatus,
  type ClientControlTarget,
  type ClientMeasurement,
  type ClientNodeSettings,
  type ClientNodeSettingsPatch,
  type ClientPrediction,
  type ClientRecommendation,
  type ClientVentilationAction,
  type DashboardData,
} from '../lib/client-api'
import {
  PM25_ELEVATED_LIMIT,
  PM25_GOOD_LIMIT,
  getCo2Level,
} from '../lib/air-quality'
import { getLoginHref } from '../lib/auth-navigation'
import AppHeader from './AppHeader'
import { getCo2Thresholds, LineChart, type ChartViewport } from './Charts'
import CommandHistory from './CommandHistory'
import DataStatus, { predictionStatusLabels } from './DataStatus'
import { useAccessSession } from './auth/AccessSessionProvider'

function formatMetricValueQuick(value: number | null | undefined, unit: string) {
  return value == null ? '—' : formatValue(value, 1) + ' ' + unit
}

export type RangeKey = '30m' | '1h' | '6h' | '24h'
export const dashboardNavItems = [
  { id: 'overview', label: 'Панель', shortLabel: 'Панель', icon: 'room' },
  { id: 'controls', label: 'Управление', shortLabel: 'Управл.', icon: 'air' },
  { id: 'signals', label: 'Сенсоры', shortLabel: 'Сенсоры', icon: 'pm25' },
  { id: 'history', label: 'История', shortLabel: 'История', icon: 'clock' },
] as const

export const primaryNavItems = [
  ...dashboardNavItems,
  { id: 'settings', label: 'Настройки', shortLabel: 'Настр.', icon: 'settings' },
] as const

type DashboardSectionId = (typeof dashboardNavItems)[number]['id']
export type DashboardViewId = DashboardSectionId | 'settings'

export const rangeMinutes: Record<RangeKey, number> = {
  '30m': 30,
  '1h': 60,
  '6h': 6 * 60,
  '24h': 24 * 60,
}

export const rangeLabels: Record<RangeKey, string> = {
  '30m': '30 мин',
  '1h': '1 ч',
  '6h': '6 ч',
  '24h': '24 ч',
}

export const DASHBOARD_LIVE_REFRESH_INTERVAL_MS = 2_000

export function getSectionIdFromHash(hash: string): DashboardSectionId {
  const sectionId = hash.startsWith('#') ? hash.slice(1) : hash
  return dashboardNavItems.some((item) => item.id === sectionId)
    ? (sectionId as DashboardSectionId)
    : 'overview'
}

export function getViewIdFromHash(hash: string): DashboardViewId {
  const sectionId = hash.startsWith('#') ? hash.slice(1) : hash
  return sectionId === 'settings' ? 'settings' : getSectionIdFromHash(hash)
}

export function DashboardNavigation({
  className,
  label,
  linkClassName,
  activeSection,
  onNavigate,
  mobile = false,
}: {
  className?: string
  label: string
  linkClassName: string
  activeSection: DashboardViewId
  onNavigate: (sectionId: DashboardViewId, event: MouseEvent<HTMLAnchorElement>) => void
  mobile?: boolean
}) {
  const moreDisclosureRef = useRef<HTMLDetailsElement>(null)
  const morePanelId = useId()
  const moreItems = primaryNavItems.filter((item) => item.id === 'history' || item.id === 'settings')
  const visibleItems = mobile
    ? primaryNavItems.filter((item) => item.id !== 'history' && item.id !== 'settings')
    : primaryNavItems
  const moreIsActive = moreItems.some((item) => item.id === activeSection)

  useEffect(() => {
    if (!mobile) return
    const closeOnOutsidePointer = (event: PointerEvent) => {
      const disclosure = moreDisclosureRef.current
      if (disclosure && event.target instanceof Node && !disclosure.contains(event.target)) disclosure.open = false
    }
    document.addEventListener('pointerdown', closeOnOutsidePointer)
    return () => document.removeEventListener('pointerdown', closeOnOutsidePointer)
  }, [mobile])

  const renderSectionLink = (item: (typeof primaryNavItems)[number], inMoreMenu = false) => {
    const isActive = activeSection === item.id
    return (
      <a
        data-navigation-item={item.id}
        className={linkClassName + (isActive ? ' is-active' : '') + (inMoreMenu ? ' mobile-bottom-nav-more-link' : '')}
        href={'#' + item.id}
        key={item.id}
        onClick={(event) => {
          const openDisclosure = event.currentTarget.closest('nav')?.querySelector('details[open]')
          if (openDisclosure) {
            openDisclosure.removeAttribute('open')
            openDisclosure.querySelector('summary')?.focus()
          }
          onNavigate(item.id, event)
        }}
        aria-label={item.label}
        aria-current={isActive ? 'location' : undefined}
      >
        <span className="nav-link-icon"><Icon name={item.icon} /></span>
        <span className="nav-link-label-full">{item.label}</span>
        <span className="nav-link-label-short" aria-hidden="true">{item.shortLabel}</span>
      </a>
    )
  }

  return (
    <nav className={className} aria-label={label}>
      {visibleItems.map((item) => renderSectionLink(item))}
      <a className={linkClassName} href="/simulator" data-navigation-item="simulator" aria-label="3D-стенд">
        <span className="nav-link-icon"><Icon name="room" /></span>
        <span className="nav-link-label-full">3D-стенд</span>
        <span className="nav-link-label-short" aria-hidden="true">3D</span>
      </a>
      {mobile ? (
        <details
          ref={moreDisclosureRef}
          className="mobile-bottom-nav-more"
          onKeyDown={(event) => {
            if (event.key === 'Escape' && event.currentTarget.open) {
              event.preventDefault()
              event.currentTarget.open = false
              event.currentTarget.querySelector('summary')?.focus()
            }
          }}
        >
          <summary
            className={linkClassName + ' mobile-bottom-nav-more-trigger' + (moreIsActive ? ' is-active' : '')}
            aria-label={moreIsActive ? 'Дополнительные разделы, открыт раздел ' + moreItems.find((item) => item.id === activeSection)?.label : 'Дополнительные разделы'}
            aria-controls={morePanelId}
          >
            <span className="nav-link-icon"><Icon name="menu" /></span>
            <span>Ещё</span>
          </summary>
          <div className="mobile-bottom-nav-more-panel" id={morePanelId}>
            <span className="mobile-bottom-nav-more-heading">Другие разделы</span>
            {moreItems.map((item) => renderSectionLink(item, true))}
          </div>
        </details>
      ) : null}
    </nav>
  )
}

const recommendationLabels: Record<ClientRecommendation['type'], string> = {
  normal: 'Норма',
  monitor: 'Наблюдать',
  forecast_warning: 'Прогноз выше нормы',
  ventilate_now: 'Проветрить сейчас',
  ventilating: 'Проветривание',
}

export interface WindowHistorySummary {
  transitionCount: number
  lastChange: {
    from: boolean
    to: boolean
    timestamp: string
  } | null
}

export function getWindowHistorySummary(
  measurements: ClientMeasurement[],
): WindowHistorySummary {
  const ordered = measurements
    .filter((measurement) => Boolean(measurement.timestamp))
    .slice()
    .sort((first, second) => (
      new Date(first.timestamp).getTime() - new Date(second.timestamp).getTime()
    ))

  let transitionCount = 0
  let lastChange: WindowHistorySummary['lastChange'] = null

  for (let index = 1; index < ordered.length; index += 1) {
    const previous = ordered[index - 1]
    const current = ordered[index]
    if (previous.window_open !== null && current.window_open !== null && previous.window_open !== current.window_open) {
      transitionCount += 1
      lastChange = {
        from: previous.window_open,
        to: current.window_open,
        timestamp: current.timestamp,
      }
    }
  }

  return { transitionCount, lastChange }
}

function formatTransitionCount(count: number): string {
  if (count === 0) {
    return 'без изменений'
  }
  if (count % 10 === 1 && count % 100 !== 11) {
    return count + ' изменение'
  }
  if (count % 10 >= 2 && count % 10 <= 4 && (count % 100 < 10 || count % 100 >= 20)) {
    return count + ' изменения'
  }
  return count + ' изменений'
}

type Co2Thresholds = {
  normal: number
  critical: number
}

const defaultCo2Thresholds: Co2Thresholds = {
  normal: 800,
  critical: 1000,
}

function co2BadgeClass(
  value: number | null | undefined,
  thresholds: Co2Thresholds = defaultCo2Thresholds,
): string {
  return { unknown: 'badge-neutral', critical: 'badge-error', elevated: 'badge-warning', normal: 'badge-success' }[getCo2Level(value, thresholds)]
}

function co2Label(
  value: number | null | undefined,
  thresholds: Co2Thresholds = defaultCo2Thresholds,
): string {
  return { unknown: 'Ожидание данных', critical: 'Нужна вентиляция', elevated: 'Зона внимания', normal: 'В комфортной зоне' }[getCo2Level(value, thresholds)]
}

function recommendationTone(
  recommendation: ClientRecommendation | null,
): string {
  if (!recommendation) {
    return 'neutral'
  }
  if (recommendation.type === 'normal') {
    return 'success'
  }
  if (recommendation.type === 'ventilate_now') {
    return 'error'
  }
  return 'warning'
}

function controlTone(status: ClientControlStatus | null): string {
  if (!status) {
    return 'neutral'
  }
  const synchronized =
    status.reported.exhaust_on === status.desired.exhaust_on &&
    status.reported.intake_on === status.desired.intake_on &&
    status.reported.window_open === status.desired.window_open
  if (status.connection.status === 'online' && status.pending_commands === 0 && synchronized) {
    return 'success'
  }
  if (status.connection.status === 'offline') {
    return 'error'
  }
  return 'warning'
}

export function getConnectionStatusLabel(
  status: ClientControlStatus['connection']['status'] | null | undefined,
): string {
  if (status === 'online') {
    return 'в сети'
  }
  if (status === 'stale') {
    return 'связь нестабильна'
  }
  if (status === 'offline') {
    return 'нет связи'
  }
  return 'нет данных'
}

function controlConnectionLabel(status: ClientControlStatus | null): string {
  if (!status) {
    return 'нет данных'
  }
  return getConnectionStatusLabel(status.connection.status)
}

function controlStateLabel(target: ClientControlTarget, active: boolean): string {
  if (target === 'window') {
    return active ? 'Открыто' : 'Закрыто'
  }
  return active ? 'Включена' : 'Выключена'
}

function controlActionLabel(target: ClientControlTarget, action: ClientControlAction): string {
  if (target === 'window') {
    return action === 'open' ? 'открытие окна' : action === 'close' ? 'закрытие окна' : 'автоматический режим окна'
  }
  const label = target === 'exhaust' ? 'вытяжку' : 'приток'
  return (action === 'on' ? 'включение ' : 'выключение ') + label
}

function getCo2Change(
  measurements: ClientMeasurement[],
  minutes: number,
): number | null {
  const latest = measurements.at(-1)
  if (!latest) {
    return null
  }
  const cutoff = Date.parse(latest.timestamp) - minutes * 60 * 1000
  let reference: ClientMeasurement | null = null
  for (const item of measurements) {
    if (Date.parse(item.timestamp) <= cutoff) {
      reference = item
    }
  }
  return reference?.indoor.co2 != null && latest.indoor.co2 !== null ? latest.indoor.co2 - reference.indoor.co2 : null
}

function formatDelta(value: number | null, minutes: number): string {
  if (value === null) {
    return 'нет базовой точки'
  }
  if (Math.abs(value) < 0.05) {
    return 'без изменений'
  }
  return (value > 0 ? '+' : '') + formatValue(value, 0) + ' ppm за ' + minutes + ' мин'
}

function ActuatorRow({
  target,
  icon,
  label,
  description,
  active,
  desiredActive,
  onToggle,
  pending,
}: {
  target: 'exhaust' | 'intake'
  icon: 'exhaust' | 'intake'
  label: string
  description: string
  active: boolean | null
  onToggle?: () => void
  desiredActive: boolean
  pending: boolean
}) {
  const desiredDiffers = active !== desiredActive
  return (
    <div className="actuator-row">
      <span className={'actuator-icon actuator-icon-' + (active ? 'on' : 'off')}>
        <Icon name={icon} />
      </span>
      <div className="actuator-copy">
        <strong>{label}</strong>
        <span>{description}</span>
        {desiredDiffers ? <small>задано: {desiredActive ? 'включить' : 'выключить'}</small> : null}
      </div>
      <div className="actuator-action">
        <span
          className={'control-state-badge control-state-badge-' + (active ? 'on' : 'off')}
          title={pending ? 'Ожидается подтверждение локального узла' : undefined}
        >
          {active === null ? 'Нет подтверждения' : controlStateLabel(target, active)}
        </span>
        {onToggle && active !== null && <button className="button-secondary channel-button" type="button" disabled={pending} onClick={onToggle} aria-label={controlActionLabel(target, active ? 'off' : 'on')}>{active ? 'Выключить' : 'Включить'}</button>}
        {pending ? <small className="actuator-pending-label">ожидание подтверждения</small> : null}
      </div>
    </div>
  )
}

function RoomHistory({history,range,onRangeChange}:{history:ClientMeasurement[],range:RangeKey,onRangeChange:(range:RangeKey)=>void}){
  const data=history.map(m=>({timestamp:m.timestamp,value:m.room?.people??null}))
  return <>
    <ChartCard title="Люди" caption="пропуски при потере оценки" unit="чел." range={range} onRangeChange={onRangeChange}>
      {props=><LineChart {...props} data={data} unit="чел." ariaLabel="Количество людей" rangeKey={range}/>}
    </ChartCard></>
}

function ChartCard({
  title,
  caption,
  children,
  unit,
  range,
  onRangeChange,
}: {
  title: string
  caption: string
  children: (props: {
    viewport: ChartViewport | null
    onViewportChange: (viewport: ChartViewport) => void
  }) => ReactNode
  unit?: string
  range: RangeKey
  onRangeChange: (range: RangeKey) => void
}) {
  const [expanded, setExpanded] = useState(false)
  const [chartViewport, setChartViewport] = useState<ChartViewport | null>(null)
  const titleId = useId()
  const closeButtonRef = useRef<HTMLButtonElement | null>(null)
  const expandButtonRef = useRef<HTMLButtonElement | null>(null)
  const dialogRef = useRef<HTMLElement | null>(null)
  const previouslyFocusedRef = useRef<HTMLElement | null>(null)
  const handleViewportChange = useCallback((nextViewport: ChartViewport) => {
    setChartViewport((current) => (
      current && current.start === nextViewport.start && current.end === nextViewport.end
        ? current
        : nextViewport
    ))
  }, [])

  useEffect(() => {
    if (!expanded) {
      return
    }

    previouslyFocusedRef.current = document.activeElement instanceof HTMLElement
      ? document.activeElement
      : null
    document.documentElement.classList.add('is-chart-expanded')
    document.body.classList.add('is-chart-expanded')

    const handleKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault()
        setExpanded(false)
        return
      }
      if (event.key !== 'Tab') {
        return
      }
      const dialog = dialogRef.current
      if (!dialog) {
        return
      }
      const focusableElements = Array.from(dialog.querySelectorAll<HTMLElement>(
        'button:not([disabled]), a[href], input:not([disabled]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])',
      ))
      if (focusableElements.length === 0) {
        event.preventDefault()
        dialog.focus()
        return
      }
      const firstFocusable = focusableElements[0]
      const lastFocusable = focusableElements[focusableElements.length - 1]
      if (event.shiftKey && (document.activeElement === firstFocusable || !dialog.contains(document.activeElement))) {
        event.preventDefault()
        lastFocusable?.focus()
      } else if (!event.shiftKey && (document.activeElement === lastFocusable || !dialog.contains(document.activeElement))) {
        event.preventDefault()
        firstFocusable?.focus()
      }
    }

    document.addEventListener('keydown', handleKeyDown)
    const opener = expandButtonRef.current
    const focusFrame = requestAnimationFrame(() => closeButtonRef.current?.focus({ preventScroll: true }))

    return () => {
      cancelAnimationFrame(focusFrame)
      document.removeEventListener('keydown', handleKeyDown)
      document.documentElement.classList.remove('is-chart-expanded')
      document.body.classList.remove('is-chart-expanded')
      const focusTarget = previouslyFocusedRef.current
      previouslyFocusedRef.current = null
      requestAnimationFrame(() => {
        const nextFocusTarget = opener ?? focusTarget
        if (nextFocusTarget?.isConnected) {
          nextFocusTarget.focus({ preventScroll: true })
        }
      })
    }
  }, [expanded])

  const chartCard = (
    <article
      className={'dashboard-card chart-card' + (expanded ? ' is-expanded' : '')}
      ref={dialogRef}
      role={expanded ? 'dialog' : undefined}
      aria-modal={expanded ? true : undefined}
      aria-labelledby={titleId}
      tabIndex={expanded ? -1 : undefined}
    >
      <div className="chart-card-header">
        <div>
          <span className="chart-card-context">{caption}</span>
          <h3 id={titleId}>{title}</h3>
        </div>
        <div className="chart-card-actions">
          {expanded ? <RangeControl range={range} onChange={onRangeChange} compact /> : null}
          <div className="chart-card-meta">
            {unit ? <span className="chart-card-unit">{unit}</span> : null}
          </div>
          <button
            className="button-icon-circular chart-expand-button"
            type="button"
            ref={expanded ? closeButtonRef : expandButtonRef}
            onClick={() => setExpanded((current) => !current)}
            aria-label={expanded ? 'Закрыть увеличенный график' : 'Открыть график почти на весь экран'}
            title={expanded ? 'Закрыть график' : 'Открыть график'}
          >
            <Icon name={expanded ? 'close' : 'expand'} />
          </button>
        </div>
      </div>
      <div className="chart-shell">{children({
        viewport: chartViewport,
        onViewportChange: handleViewportChange,
      })}</div>
    </article>
  )

  if (!expanded || typeof document === 'undefined') {
    return chartCard
  }

  return createPortal(
    <>
      <button
        className="chart-modal-backdrop"
        type="button"
        tabIndex={-1}
        aria-label={'Закрыть график «' + title + '»'}
        onClick={() => setExpanded(false)}
      />
      {chartCard}
    </>,
    document.body,
  )
}

function RangeControl({
  range,
  onChange,
  compact = false,
}: {
  range: RangeKey
  onChange: (range: RangeKey) => void
  compact?: boolean
}) {
  return (
    <div className={'range-control' + (compact ? ' range-control-compact' : '')}>
      <span className="range-label">период</span>
      <div className="range-tabs" role="group" aria-label="Период истории">
        {(Object.keys(rangeLabels) as RangeKey[]).map((key) => (
          <button
            className={'range-tab ' + (range === key ? 'is-active' : '')}
            type="button"
            key={key}
            onClick={() => onChange(key)}
            aria-pressed={range === key}
          >
            {rangeLabels[key]}
          </button>
        ))}
      </div>
    </div>
  )
}

export default function AirDashboard() {
  const [dashboard, setDashboard] = useState<DashboardData | null>(null)
  const [history, setHistory] = useState<ClientMeasurement[]>([])
  const [range, setRange] = useState<RangeKey>('24h')
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [lastUpdated, setLastUpdated] = useState<string | null>(null)
  const [activeSection, setActiveSection] = useState<DashboardSectionId>('overview')
  const [historyView, setHistoryView] = useState<'live'|'archive'|'events'|'experiments'>('live')
  const [settingsOpen, setSettingsOpen] = useState(false)
  const [settingsTab, setSettingsTab] = useState<SettingsTab>('automation')
  const [nodeSettings, setNodeSettings] = useState<ClientNodeSettings | null>(null)
  const [settingsError, setSettingsError] = useState<string | null>(null)
  const [settingsSaving, setSettingsSaving] = useState(false)
  const [settingsNotice, setSettingsNotice] = useState<string | null>(null)
  const [controls, setControls] = useState<ClientControlStatus | null>(null)
  const [controlError, setControlError] = useState<string | null>(null)
  const [activeCommand, setActiveCommand] = useState<string | null>(null)
  const [controlNotice, setControlNotice] = useState<string | null>(null)
  const { access, status: accessStatus } = useAccessSession()
  const settingsCloseButtonRef = useRef<HTMLButtonElement>(null)
  const settingsTriggerRef = useRef<HTMLElement | null>(null)
  const settingsOpenRef = useRef(false)
  const lastDashboardHashRef = useRef('#overview')
  const loadSequenceRef = useRef(0)
  const activeLoadControllerRef = useRef<AbortController | null>(null)
  const liveLoadSequenceRef = useRef(0)
  const liveLoadControllerRef = useRef<AbortController | null>(null)
  const canOperate = accessStatus === 'ready' && (access?.role === 'operator' || access?.role === 'owner')

  const openSettings = useCallback((trigger?: HTMLElement) => {
    if (trigger) {
      settingsTriggerRef.current = trigger
    }
    const currentHash = window.location.hash
    if (currentHash && currentHash !== '#settings') {
      lastDashboardHashRef.current = '#' + getSectionIdFromHash(currentHash)
    }
    settingsOpenRef.current = true
    setSettingsOpen(true)
    if (currentHash !== '#settings') {
      window.history.pushState(null, '', '#settings')
    }
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'auto' }))
  }, [])

  const closeSettings = useCallback(() => {
    settingsOpenRef.current = false
    setSettingsOpen(false)
    const nextHash = lastDashboardHashRef.current || '#overview'
    if (window.location.hash === '#settings') {
      window.history.replaceState(null, '', nextHash)
    }
    const nextSectionId = getSectionIdFromHash(nextHash)
    setActiveSection(nextSectionId)
    window.requestAnimationFrame(() => {
      window.scrollTo({ top: 0, behavior: 'auto' })
      const trigger = settingsTriggerRef.current
      if (trigger && document.contains(trigger)) {
        trigger.focus()
      }
    })
  }, [])

  const loadData = useCallback(async () => {
    liveLoadSequenceRef.current += 1
    liveLoadControllerRef.current?.abort()
    liveLoadControllerRef.current = null
    activeLoadControllerRef.current?.abort()
    const controller = new AbortController()
    activeLoadControllerRef.current = controller
    const { signal } = controller
    const loadSequence = ++loadSequenceRef.current
    const isLatestLoad = () => loadSequence === loadSequenceRef.current
    const to = new Date()
    const from = new Date(to.getTime() - rangeMinutes[range] * 60 * 1000)
    setLoading(true)
    try {
      const [latestResult, historyResult, settingsResult] = await Promise.allSettled([
        getLatestDashboard(signal),
        getHistory(from, to, 20000, signal),
        getNodeSettings(undefined, signal),
      ])
      if (!isLatestLoad()) {
        return
      }
      if (latestResult.status === 'rejected') {
        throw latestResult.reason
      }
      if (historyResult.status === 'rejected') {
        throw historyResult.reason
      }
      setDashboard(latestResult.value)
      setHistory(historyResult.value.data)
      if (settingsResult.status === 'fulfilled') {
        setNodeSettings(settingsResult.value)
        setSettingsError(null)
      } else if (!(settingsResult.reason instanceof Error && settingsResult.reason.name === 'AbortError')) {
        setSettingsError(
          settingsResult.reason instanceof ClientApiError
            ? settingsResult.reason.message
            : 'Не удалось загрузить настройки узла',
        )
      }
      try {
        const controlStatus = await getControlStatus(undefined, signal)
        if (!isLatestLoad()) {
          return
        }
        setControls(controlStatus)
        setControlError(null)
      } catch (controlLoadError) {
        if (!isLatestLoad()) {
          return
        }
        if (controlLoadError instanceof Error && controlLoadError.name === 'AbortError') {
          return
        }
        setControlError(
          controlLoadError instanceof ClientApiError
            ? controlLoadError.message
            : 'Не удалось загрузить состояние управления',
        )
      }
      setError(null)
      setLastUpdated(new Date().toISOString())
    } catch (loadError) {
      if (!isLatestLoad()) {
        return
      }
      if (loadError instanceof Error && loadError.name === 'AbortError') {
        return
      }
      setError(
        loadError instanceof ClientApiError
          ? loadError.message
          : 'Не удалось загрузить данные мониторинга',
      )
    } finally {
      if (isLatestLoad()) {
        setLoading(false)
      }
      if (activeLoadControllerRef.current === controller) {
        activeLoadControllerRef.current = null
      }
    }
  }, [range])

  const refreshLiveState = useCallback(async () => {
    if (activeLoadControllerRef.current || liveLoadControllerRef.current) {
      return
    }
    const controller = new AbortController()
    liveLoadControllerRef.current = controller
    const sequence = ++liveLoadSequenceRef.current
    const isCurrent = () =>
      sequence === liveLoadSequenceRef.current &&
      liveLoadControllerRef.current === controller &&
      !activeLoadControllerRef.current

    try {
      const [latestResult, controlResult] = await Promise.allSettled([
        getLatestDashboard(controller.signal),
        getControlStatus(undefined, controller.signal),
      ])
      if (!isCurrent()) {
        return
      }

      if (latestResult.status === 'fulfilled') {
        const latest = latestResult.value
        setDashboard(latest)
        setLastUpdated(new Date().toISOString())
        const latestMeasurement = liveMeasurement(latest.telemetry, latest.measurement)
        if (latestMeasurement) {
          const rangeStart = Date.now() - rangeMinutes[range] * 60 * 1000
          setHistory(current => mergeObservationHistory(current, latestMeasurement, rangeStart))
        }
        setError(null)
      } else if (!(latestResult.reason instanceof Error && latestResult.reason.name === 'AbortError')) {
        setError(
          latestResult.reason instanceof ClientApiError
            ? latestResult.reason.message
            : 'Не удалось обновить текущие показания',
        )
      }

      if (controlResult.status === 'fulfilled') {
        setControls(controlResult.value)
        setControlError(null)
      } else if (!(controlResult.reason instanceof Error && controlResult.reason.name === 'AbortError')) {
        setControlError(
          controlResult.reason instanceof ClientApiError
            ? controlResult.reason.message
            : 'Не удалось обновить фактическое состояние устройств',
        )
      }
    } finally {
      if (liveLoadControllerRef.current === controller) {
        liveLoadControllerRef.current = null
      }
    }
  }, [range])

  const saveNodeSettings = useCallback(async (patch: ClientNodeSettingsPatch) => {
    if (!canOperate) return
    setSettingsSaving(true)
    setSettingsError(null)
    setSettingsNotice(null)
    try {
      const saved = await updateNodeSettings(patch, nodeSettings?.device_id ?? controls?.device_id)
      setNodeSettings(saved)
      setSettingsNotice('Настройки сохранены и применены к локальному узлу.')
      void loadData()
    } catch (saveError) {
      setSettingsError(
        saveError instanceof ClientApiError
          ? saveError.message
          : 'Не удалось сохранить настройки узла',
      )
    } finally {
      setSettingsSaving(false)
    }
  }, [canOperate, controls?.device_id, loadData, nodeSettings?.device_id])

  const executeControl = useCallback(
    async (target: ClientControlTarget, action: ClientControlAction) => {
      if (!canOperate) return
      const commandKey = target + ':' + action
      setActiveCommand(commandKey)
      setControlError(null)
      setControlNotice(null)
      try {
        const result = await sendControlCommand(target, action, controls?.device_id)
        setControls(result.controls)
        setControlNotice(
          action === 'auto'
            ? 'Окно снова передано автоматике.'
            : result.commands.length > 0
              ? 'Команда на ' + controlActionLabel(target, action) + ' отправлена локальному узлу.'
              : 'Состояние уже соответствует выбранной команде.',
        )
      } catch (commandError) {
        setControlError(
          commandError instanceof ClientApiError
            ? commandError.message
            : 'Не удалось отправить команду управления',
        )
      } finally {
        setActiveCommand(null)
      }
    },
    [canOperate, controls?.device_id],
  )

  const executeVentilation = useCallback(
    async (action: ClientVentilationAction) => {
      if (!canOperate) return
      const commandKey = 'ventilation:' + action
      setActiveCommand(commandKey)
      setControlError(null)
      setControlNotice(null)
      try {
        const result = await sendVentilationCommand(action, controls?.device_id)
        setControls(result.controls)
        setControlNotice(
          result.commands.length > 0
            ? action === 'on'
              ? 'Команда на запуск вытяжки и притока отправлена локальному узлу.'
              : 'Команда на остановку вытяжки и притока отправлена локальному узлу.'
            : 'Состояние контура уже соответствует выбранной команде.',
        )
      } catch (commandError) {
        setControlError(
          commandError instanceof ClientApiError
            ? commandError.message
            : 'Не удалось отправить команду управления вентиляцией',
        )
      } finally {
        setActiveCommand(null)
      }
    },
    [canOperate, controls?.device_id],
  )

  useEffect(() => {
    void loadData()
    const fullRefreshTimer = window.setInterval(() => {
      void loadData()
    }, 30_000)
    const liveRefreshTimer = window.setInterval(() => {
      void refreshLiveState()
    }, DASHBOARD_LIVE_REFRESH_INTERVAL_MS)
    return () => {
      activeLoadControllerRef.current?.abort()
      activeLoadControllerRef.current = null
      loadSequenceRef.current += 1
      liveLoadControllerRef.current?.abort()
      liveLoadControllerRef.current = null
      liveLoadSequenceRef.current += 1
      window.clearInterval(fullRefreshTimer)
      window.clearInterval(liveRefreshTimer)
    }
  }, [loadData, refreshLiveState])

  useEffect(() => {
    const applyHashView = () => {
      const nextViewId = getViewIdFromHash(window.location.hash)
      if (nextViewId === 'settings') {
        const tab=new URLSearchParams(location.search).get('tab')
        if(tab==='model'||tab==='room')setSettingsTab(tab)
        settingsOpenRef.current = true
        setSettingsOpen(true)
        window.scrollTo({ top: 0, behavior: 'auto' })
        return
      }

      if (settingsOpenRef.current && document.querySelector('#settings-dialog[data-dirty=true]') &&
          !window.confirm('Покинуть настройки и потерять несохранённые изменения?')) {
        window.history.pushState(null, '', '#settings')
        return
      }
      settingsOpenRef.current = false
      setSettingsOpen(false)
      lastDashboardHashRef.current = '#' + nextViewId
      setActiveSection(nextViewId)
      if (window.location.hash !== '#' + nextViewId) {
        window.history.replaceState(null, '', '#' + nextViewId)
      }
      window.scrollTo({ top: 0, behavior: 'auto' })
    }

    applyHashView()
    window.addEventListener('hashchange', applyHashView)
    window.addEventListener('popstate', applyHashView)

    return () => {
      window.removeEventListener('hashchange', applyHashView)
      window.removeEventListener('popstate', applyHashView)
    }
  }, [])

  const handleSectionNavigation = useCallback((
    sectionId: DashboardViewId,
    event: MouseEvent<HTMLAnchorElement>,
  ) => {
    if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) {
      return
    }

    event.preventDefault()
    if (sectionId === 'settings') {
      openSettings(event.currentTarget)
      return
    }

    settingsOpenRef.current = false
    setSettingsOpen(false)
    lastDashboardHashRef.current = '#' + sectionId
    setActiveSection(sectionId)

    const nextHash = '#' + sectionId
    if (window.location.hash !== nextHash) {
      window.history.pushState(null, '', nextHash)
    }
    window.requestAnimationFrame(() => window.scrollTo({ top: 0, behavior: 'smooth' }))
  }, [openSettings])

  useEffect(() => { settingsOpenRef.current = settingsOpen }, [settingsOpen])

  const measurement = error ? null : liveMeasurement(dashboard?.telemetry, dashboard?.measurement ?? null)
  const prediction: ClientPrediction | null = error ? null : dashboard?.prediction ?? null
  const recommendation: ClientRecommendation | null = error ? null : dashboard?.recommendation ?? null
  const currentCo2 = measurement?.indoor.co2 ?? null
  const activeCo2Thresholds = useMemo(
    () => ({
      normal: nodeSettings?.co2_normal_threshold ?? 800,
      critical: nodeSettings?.co2_critical_threshold ?? 1000,
    }),
    [nodeSettings],
  )
  const activePm25Thresholds = useMemo(
    () => ({
      good: nodeSettings?.pm25_good_limit ?? PM25_GOOD_LIMIT,
      elevated: nodeSettings?.pm25_elevated_limit ?? PM25_ELEVATED_LIMIT,
    }),
    [nodeSettings],
  )
  const activeCo2ChartThresholds = useMemo(
    () => getCo2Thresholds(activeCo2Thresholds.normal, activeCo2Thresholds.critical),
    [activeCo2Thresholds],
  )
  const co2ScaleMin = Math.min(400, activeCo2Thresholds.normal)
  const co2ScaleMax = Math.max(2000, Math.ceil(activeCo2Thresholds.critical * 1.5 / 100) * 100)
  const co2ScaleRange = Math.max(1, co2ScaleMax - co2ScaleMin)
  const co2NormalPosition = Math.min(100, Math.max(0, ((activeCo2Thresholds.normal - co2ScaleMin) / co2ScaleRange) * 100))
  const co2CriticalPosition = Math.min(100, Math.max(co2NormalPosition, ((activeCo2Thresholds.critical - co2ScaleMin) / co2ScaleRange) * 100))
  const change5 = useMemo(() => getCo2Change(history, 5), [history])
  const change10 = useMemo(() => getCo2Change(history, 10), [history])
  const markerPosition = useMemo(() => {
    if (currentCo2 === null) {
      return 8
    }
    return Math.min(97, Math.max(3, ((currentCo2 - co2ScaleMin) / co2ScaleRange) * 100))
  }, [co2ScaleMin, co2ScaleRange, currentCo2])

  const markers = useMemo(() => (controls?.recent_commands ?? []).flatMap(command => {
    const time = command.applied_at
    if (!time || command.status !== 'applied' || !history.length || Date.parse(time) < Date.parse(history[0].timestamp)
      || Date.parse(time) > Date.parse(history[history.length - 1].timestamp)) return []
    return [{time, label: controlActionLabel(command.target, command.target === 'window' ?
      command.desired_state ? 'open' : 'close' : command.desired_state ? 'on' : 'off')}]
  }).slice(0, 5), [history, controls?.recent_commands])
  const [historyProfile,setHistoryProfile]=useState('')
  const profileNames=new Map(history.flatMap(m=>m.room?[[m.room.profileId,m.room.name] as const]:[]))
  const profileFilter=profileNames.has(historyProfile)?historyProfile:''
  const chartHistory=profileFilter?history.map(m=>m.room?.profileId===profileFilter?m:{...m,room:undefined,indoor:{...m.indoor,co2:null,temperature:null}}):history
  const selectedPoints=profileFilter?history.filter(m=>m.room?.profileId===profileFilter):history
  const co2Series = chartHistory.map((item) => ({
    timestamp: item.timestamp,
    value: item.indoor.co2,
  }))
  const temperatureSeries = chartHistory.map((item) => ({
    timestamp: item.timestamp,
    value: item.indoor.temperature,
  }))
  const windowHistory = useMemo(() => getWindowHistorySummary(history), [history])
  const lastHistoryPoint = selectedPoints.at(-1)
  const isEmpty = !loading && !error && !measurement && history.length === 0
  const sourceLabel = lastUpdated
    ? 'обновлено в ' + formatTime(lastUpdated)
    : 'ожидание синхронизации'
  const systemStatus = error ? 'нужна проверка' : dashboard?.diagnostics?.measurement === 'stale' ? 'данные устарели' : dashboard?.diagnostics?.device === 'offline' ? 'устройство не на связи' : measurement ? 'в сети' : 'ожидание'
  const systemTone = error ? 'error' : dashboard?.diagnostics?.measurement === 'stale' || dashboard?.diagnostics?.device === 'offline' ? 'warning' : measurement ? 'success' : 'neutral'
  const currentWindowOpen = controlError ? null : controls ? controls.feedback_known && !controls.feedback_known.includes('window') || controls.connection.status !== 'online' ? null : controls.reported.window_open : measurement?.window_open ?? null
  const windowLabel = currentWindowOpen === null ? '—' : currentWindowOpen ? 'Открыто' : 'Закрыто'
  const windowMode = controls?.window.mode ?? 'auto'
  const windowDesiredOpen = controls?.desired.window_open ?? currentWindowOpen === true
  const controlsTone = controlTone(controls)
  const controlsPending = controls?.pending_commands ?? 0
  function confirmed(target: 'intake' | 'exhaust') {
    if (controlError || controls?.connection.status !== 'online' ||
        (controls.feedback_known && !controls.feedback_known.includes(target))) return null
    return target === 'intake' ? controls.reported.intake_on : controls.reported.exhaust_on
  }
  const fans = ventilationState(confirmed('exhaust'), confirmed('intake'))
  const ventilationActive = fans.active
  const ventilationPending =
    controls === null ||
    controls.reported.exhaust_on !== controls.desired.exhaust_on ||
    controls.reported.intake_on !== controls.desired.intake_on ||
    activeCommand === 'ventilation:on' ||
    activeCommand === 'ventilation:off'
  const ventilationAction: ClientVentilationAction = ventilationActive ? 'off' : 'on'
  const ventilationButtonLabel =
    controls === null
      ? 'Ожидание данных'
      : ventilationPending
        ? 'Ожидание устройства'
        : ventilationActive
          ? 'Остановить проветривание'
          : 'Запустить проветривание'
  const ventilationStateLabel = fans.label
  const deviceId = controls?.device_id ?? 'локальный узел'
  const deviceConnectionStatus = controls?.connection.status ?? (measurement ? 'online' : 'offline')
  const deviceConnectionLabel = getConnectionStatusLabel(deviceConnectionStatus)
  const deviceConnectionTone = controls ? controlsTone : measurement ? 'success' : 'neutral'
  const activeNavigationItem: DashboardViewId = settingsOpen ? 'settings' : activeSection
  const activeViewTitle = primaryNavItems.find((item) => item.id === activeNavigationItem)?.label ?? 'Панель'

  return (
    <div className="app-shell dashboard-shell">
      <a className="skip-link" href="#main-content">К содержимому</a>
      <AppHeader variant="dashboard" view={activeNavigationItem} onOverview={event => handleSectionNavigation('overview', event)}>
          <div className="room-context" aria-label="Активная комната">
            <span className="room-context-label">Комната</span>
            <strong translate="no">{deviceId}</strong>
            <span className="room-context-status">
              <span className={'status-dot status-dot-' + deviceConnectionTone} />
              {deviceConnectionLabel}
            </span>
          </div>

          <DashboardNavigation
            className="app-nav"
            label="Навигация панели управления"
            linkClassName="app-nav-link"
            activeSection={activeNavigationItem}
            onNavigate={handleSectionNavigation}
          />
      </AppHeader>

      <main id="main-content" aria-labelledby="dashboard-view-title">
        <h1 className="dashboard-page-title" id="dashboard-view-title">{activeViewTitle}</h1>
        {settingsOpen ? (
          <SettingsPanel
            dataSource={dashboard?.diagnostics?.source}
            presentation="page"
            controls={controls}
            deviceId={deviceId}
            measurement={measurement}
            prediction={prediction}
            systemStatus={systemStatus}
            systemTone={systemTone}
            tab={settingsTab}
            onTabChange={setSettingsTab}
            onClose={closeSettings}
            closeButtonRef={settingsCloseButtonRef}
            settings={nodeSettings}
            settingsError={settingsError}
            settingsSaving={settingsSaving}
            settingsNotice={settingsNotice}
            canEdit={canOperate}
            canTrain={accessStatus === 'ready' && access?.role === 'owner'}
            onSave={saveNodeSettings}
          />
        ) : (
          <>
        {loading && !dashboard ? (
          <div className="container">
            <div className="panel-state panel-state-loading" role="status" aria-live="polite">
              <span><strong>Синхронизация · {deviceId}</strong><br />Получаем свежие показания и состояние модели.</span>
              <span className="loading-bar" />
            </div>
          </div>
        ) : null}
        {error ? (
          <div className="container">
            <div className="panel-state panel-state-error" role="alert" aria-live="assertive">
              <span><strong>Не удалось обновить панель</strong><br />{error}</span>
              <button className="button-secondary" type="button" onClick={() => void loadData()}>Повторить</button>
            </div>
          </div>
        ) : null}
        {isEmpty ? (
          <div className="container">
            <div className="panel-state panel-state-empty">
              <span><strong>Данных пока нет</strong><br />{dashboard?.diagnostics?.source === 'real' ? 'Ожидается первый пакет от ESP32. Проверьте питание, Wi-Fi и адрес сервера.' : dashboard?.diagnostics?.source === 'simulator' ? 'Ожидаются данные симулятора. Проверьте, запущена ли демонстрационная система.' : 'Ожидаются измерения устройства. Проверьте соединение с системой.'}</span>
            </div>
          </div>
        ) : null}

        {activeSection === 'overview' ? (
        <section className="container dashboard-section dashboard-lead-section dashboard-view dashboard-view-overview" id="overview" key="overview">
          <article className="dashboard-card current-air-card">
            <div className="current-air-header">
              <div>
                <span className="eyebrow">{dashboard?.diagnostics?.source === 'simulator' ? 'Симуляция' : dashboard?.diagnostics?.source === 'real' ? 'ESP32' : 'Сейчас'} · {deviceId}</span>
                <h2>Воздух в комнате</h2>
                {measurement?.room && <button type="button" className="room-link" onClick={event=>{setSettingsTab('room');openSettings(event.currentTarget)}}>{measurement.room.name} · {peopleLabel(measurement.room)} · {measurement.room.volumeM3} м³</button>}
              </div>
              <div className="current-air-tools">
                <div className="current-air-status-row">
                  <span className={'current-air-state current-air-state-' + co2BadgeClass(currentCo2, activeCo2Thresholds).replace('badge-', '')}>
                    <span className={'status-dot status-dot-' + (currentCo2 === null ? 'neutral' : currentCo2 >= activeCo2Thresholds.critical ? 'error' : currentCo2 >= activeCo2Thresholds.normal ? 'warning' : 'success')} />
                    {co2Label(currentCo2, activeCo2Thresholds)}
                  </span>
                  <span className="current-air-updated" role="status" aria-live="polite">
                    <span className={'status-dot status-dot-' + systemTone} />
                    {error ? 'обновление не удалось' : sourceLabel}
                  </span>
                </div>
                <button
                  className="current-air-refresh button-secondary"
                  type="button"
                  onClick={() => void loadData()}
                  disabled={loading}
                  aria-busy={loading}
                  aria-label={loading ? 'Обновление показаний' : 'Обновить показания'}
                >
                  <Icon name="refresh" />
                  <span>{loading ? 'Обновление…' : 'Обновить'}</span>
                </button>
              </div>
            </div>


            <div className="current-air-body">
              <div className="current-reading">
                <span className="reading-label">CO₂</span>
                <strong className="current-reading-value">{formatValue(currentCo2)}<small>ppm</small></strong>
                <div className="reading-meta">
                  <span>{formatDelta(change5, 5)}</span>
                  <span>{currentCo2 === null ? 'последний пакет' : 'измерено'} {formatTime(measurement?.timestamp)}</span>
                </div>
              </div>

              <div className="forecast-reading">
                <div className="forecast-reading-head">
                  <span>{prediction ? 'Прогноз на ' + formatTime(prediction.target_time) : 'Прогноз CO₂'}</span>
                  <span className={'forecast-status forecast-status-' + (prediction ? 'ready' : 'waiting')}>
                    {prediction?.model_name==='room_balance'?'Баланс воздуха':dashboard?.diagnostics ? predictionStatusLabels[dashboard.diagnostics.prediction] : prediction ? 'готов' : 'нет данных'}
                  </span>
                </div>
                {prediction ? <div className="forecast-reading-values">
                  <span><small>сейчас</small><strong>{formatValue(currentCo2)} <em>ppm</em></strong></span>
                  <Icon name="arrow" />
                  <span><small>ожидается</small><strong>{formatValue(prediction?.predicted_co2 ?? prediction?.predicted_co2_15min)} <em>ppm</em></strong></span>
                </div> : <p className="forecast-explain">{dashboard?.diagnostics?.prediction === 'model_untrained' ? 'Откройте настройки модели для проверки данных.' : currentCo2 === null ? 'Нужны свежие показания датчика CO₂.' : 'Оценка основана на текущем измерении.'}</p>}
              </div>
            </div>

            <div className="co2-meter" aria-label={'Шкала уровня CO₂ от ' + formatValue(co2ScaleMin) + ' до ' + formatValue(co2ScaleMax) + ' ppm'}>
              <div className="co2-meter-segments">
                <span className="meter-normal" style={{ width: co2NormalPosition + '%' }} />
                <span className="meter-attention" style={{ width: co2CriticalPosition - co2NormalPosition + '%' }} />
                <span className="meter-risk" style={{ width: 100 - co2CriticalPosition + '%' }} />
              </div>
              {currentCo2 !== null && <span className="co2-meter-marker" style={{ left: markerPosition + '%' }} />}
              <div className="co2-meter-labels">
                <span style={{ left: '0%' }}>{formatValue(co2ScaleMin)}</span>
                <span style={{ left: co2NormalPosition + '%' }}>{formatValue(activeCo2Thresholds.normal)}</span>
                <span style={{ left: co2CriticalPosition + '%' }}>{formatValue(activeCo2Thresholds.critical)}</span>
                <span style={{ left: '100%' }}>{formatValue(co2ScaleMax)}+ ppm</span>
              </div>
            </div>

            <div className={'action-strip action-strip-' + recommendationTone(recommendation)}>
              <span className="action-strip-icon"><Icon name={recommendation?.type === 'normal' ? 'air' : 'window'} /></span>
              <div className="action-strip-copy">
                <span className="action-strip-label">Следующее действие</span>
                <strong>{recommendation?.message ?? (dashboard?.diagnostics?.measurement === 'stale' ? 'Для рекомендации нужны свежие измерения' : measurement ? 'Рекомендация для этой точки пока недоступна' : 'Рекомендация появится после первого измерения')}</strong>
                <span>{recommendation?.reason ?? (dashboard?.diagnostics?.measurement === 'stale' ? 'Проверьте связь с устройством; старые данные не используются как текущие.' : 'Правила учитывают CO₂, прогноз, состояние окна и наружный воздух.')}</span>
              </div>
              <span className="action-strip-duration">
                {recommendation ? recommendationLabels[recommendation.type] : 'ожидание'}
                {recommendation?.duration_minutes ? ' · ' + recommendation.duration_minutes + ' мин' : ''}
              </span>
            </div>
            <div className="quick-metrics">
              {([['Температура',formatMetricValueQuick(measurement?.indoor.temperature,'°C')],['Влажность',formatMetricValueQuick(measurement?.indoor.humidity,'%')],['PM2.5',formatMetricValueQuick(measurement?.indoor.pm25,'мкг/м³')],['Вентиляция',fans.label]]).map(([label,value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
            </div>
            {history.length > 1 && <div className="trend" aria-label="Последние измерения CO₂">
              <a href="#history">Динамика CO₂ →</a>
              <svg viewBox="0 0 480 48" preserveAspectRatio="none" aria-hidden="true">
                {(() => {
                  const values = history.slice(-60).map(point => point.indoor.co2)
                  const valid = values.filter(v => v !== null)
                  const min = Math.min(...valid)
                  const spread = Math.max(10, Math.max(...valid) - min)
                  return <path fill="none" stroke="currentColor" strokeWidth="2" vectorEffect="non-scaling-stroke"
                    d={values.map((v,i)=>v===null ? '' : (values[i-1] == null ? 'M' : 'L') + i*480/(values.length-1) + ' ' + (44-40*(v-min)/spread)).join(' ')} />
                })()}
              </svg>
            </div>}
            <DataStatus diagnostics={dashboard?.diagnostics} />
            <TelemetryDiagnostics telemetry={dashboard?.telemetry} />
          </article>

        </section>
        ) : null}

        {activeSection === 'controls' ? (
        <section className="container dashboard-section controls-section dashboard-view dashboard-view-controls" id="controls" key="controls">
          <div className="section-toolbar controls-toolbar">
            <div>
              <span className="eyebrow">Команды</span>
              <h2>Управление проветриванием</h2>
              <p>Управляйте каналами по отдельности или вместе. Окно поддерживает ручной и автоматический режимы.</p>
            </div>
            <span className={'section-context control-context control-context-' + controlsTone}>
              <span className={'status-dot status-dot-' + controlsTone} />
              {controlConnectionLabel(controls)}
            </span>
          </div>

          <TelemetryDiagnostics telemetry={dashboard?.telemetry} />
          <div className="controls-grid">
            <article className="dashboard-card ventilation-card">
              <div className="control-card-header">
                <div>
                  <span className="eyebrow">Вентиляция</span>
                  <h3>Вытяжка и приток</h3>
                </div>
                <span className="control-card-kicker">два канала</span>
              </div>
              <p className="control-card-description">Вытяжка удаляет воздух, приток подаёт его через фильтр.</p>
              <div className="actuator-list">
                <ActuatorRow
                  target="exhaust"
                  icon="exhaust"
                  label="Вытяжка"
                  description="удаление воздуха из комнаты"
                  active={confirmed('exhaust')}
                  onToggle={canOperate && !activeCommand ? () => void executeControl('exhaust', confirmed('exhaust') ? 'off' : 'on') : undefined}
                  desiredActive={controls?.desired.exhaust_on ?? false}
                  pending={controls === null ||
                    controls?.reported.exhaust_on !== controls?.desired.exhaust_on ||
                    activeCommand === 'exhaust:on' ||
                    activeCommand === 'exhaust:off'}
                />
                <ActuatorRow
                  target="intake"
                  icon="intake"
                  label="Приток"
                  description="подача воздуха через фильтр"
                  active={confirmed('intake')}
                  onToggle={canOperate && !activeCommand ? () => void executeControl('intake', confirmed('intake') ? 'off' : 'on') : undefined}
                  desiredActive={controls?.desired.intake_on ?? false}
                  pending={controls === null ||
                    controls?.reported.intake_on !== controls?.desired.intake_on ||
                    activeCommand === 'intake:on' ||
                    activeCommand === 'intake:off'}
                />
              </div>
              {!canOperate && <p className="access-note">Для управления нужны права оператора. {!access?.userId && <a href={getLoginHref('/#controls')}>Войти</a>}</p>}
              <div className="ventilation-master-control">
                {canOperate && (fans.mixed || !fans.known) && <button type="button" className="button-secondary" disabled={!!activeCommand || !controls} onClick={() => void executeVentilation('off')}>Остановить оба</button>}
                <div className="ventilation-master-copy">
                  <span className="eyebrow">Общий контур</span>
                  <strong>{ventilationStateLabel}</strong>
                  <span>{ventilationPending ? 'Ожидается подтверждение' : 'Команда для обоих каналов'}</span>
                </div>
                <button
                  className={'ventilation-master-button ' + (ventilationActive ? 'button-secondary' : 'button-primary')}
                  type="button"
                  onClick={() => void executeVentilation(ventilationAction)}
                  disabled={ventilationPending || !canOperate || !fans.known || !!activeCommand}
                  aria-pressed={ventilationActive}
                >
                  <Icon name="air" />
                  <span>{fans.mixed ? 'Включить оба' : ventilationButtonLabel}</span>
                </button>
              </div>
              <div className="control-card-foot">
                <span><span className={'status-dot status-dot-' + controlsTone} /> {controls?.automation.message ?? 'Ожидание состояния локального узла.'}</span>
                <span>{controlsPending > 0 ? 'команд в очереди: ' + controlsPending : 'состояние подтверждается устройством'}</span>
              </div>
            </article>

            <article className="dashboard-card window-control-card">
              <div className="control-card-header">
                <div>
                  <span className="eyebrow">Состояние</span>
                  <h3>Окно</h3>
                </div>
              </div>
              <div className="window-reading">
                <span className={'window-reading-icon window-reading-icon-' + (currentWindowOpen ? 'open' : 'closed')}><Icon name="window" /></span>
                <div>
                  <strong>{windowLabel}</strong>
                  <span>{windowMode === 'manual' ? 'ручной режим' : 'автоматический режим'}</span>
                </div>
              </div>
              <div className="window-history-summary" aria-label="История состояния окна">
                <div className="window-history-summary-header">
                  <span className="eyebrow">За {rangeLabels[range]}</span>
                  <span className="window-history-count">{formatTransitionCount(windowHistory.transitionCount)}</span>
                </div>
                {windowHistory.lastChange ? (
                  <div className="window-history-summary-row">
                    <span
                      className={'window-history-marker ' + (windowHistory.lastChange.to ? 'is-open' : 'is-closed')}
                      aria-hidden="true"
                    />
                    <div>
                      <strong>{windowHistory.lastChange.to ? 'Открыто' : 'Закрыто'}</strong>
                      <span>последнее изменение · {formatTimestamp(windowHistory.lastChange.timestamp)}</span>
                    </div>
                  </div>
                ) : (
                  <p>Состояние не менялось за выбранный период.</p>
                )}
              </div>
              <div className="window-mode-control">
                <span className="eyebrow">Режим и команда</span>
                <div className="nav-pill-group control-mode-tabs" role="group" aria-label="Управление окном">
                  <button
                    className={'category-tab ' + (windowMode === 'auto' ? 'category-tab-active' : '')}
                    type="button"
                    onClick={() => void executeControl('window', 'auto')}
                    disabled={!canOperate || controls === null || activeCommand !== null || controls.reported.window_open !== controls.desired.window_open}
                    aria-pressed={windowMode === 'auto'}
                  >
                    Авто
                  </button>
                  <button
                    className={'category-tab ' + (windowMode === 'manual' && windowDesiredOpen ? 'category-tab-active' : '')}
                    type="button"
                    onClick={() => void executeControl('window', 'open')}
                    disabled={!canOperate || controls === null || activeCommand !== null || controls.reported.window_open !== controls.desired.window_open}
                    aria-pressed={windowMode === 'manual' && windowDesiredOpen}
                  >
                    Открыть
                  </button>
                  <button
                    className={'category-tab ' + (windowMode === 'manual' && !windowDesiredOpen ? 'category-tab-active' : '')}
                    type="button"
                    onClick={() => void executeControl('window', 'close')}
                    disabled={!canOperate || controls === null || activeCommand !== null || controls.reported.window_open !== controls.desired.window_open}
                    aria-pressed={windowMode === 'manual' && !windowDesiredOpen}
                  >
                    Закрыть
                  </button>
                </div>
              </div>
              <p className="window-control-hint">
                {windowMode === 'manual' && controls?.window.override_until
                  ? 'Ручной режим действует до ' + formatTime(controls.window.override_until) + ', затем автоматика вернётся сама.'
                  : 'В режиме «Авто» окно открывается при критическом CO₂ и закрывается после минимального времени проветривания.'}
              </p>
            </article>
          </div>

          {controls?.outdoor_safety && !controls.outdoor_safety.allowWindow ? <p className="control-feedback" role="status">{controls.outdoor_safety.reason}</p> : null}
          <CommandHistory controls={controls} canOperate={canOperate} onUpdated={setControls} />
          <EventJournal canView={accessStatus === 'ready' && access?.role !== 'guest'} />

          {controlError ? (
            <div className="control-feedback control-feedback-error" role="alert" aria-live="assertive">
              <span>{controlError}</span>
              <button className="button-secondary" type="button" onClick={() => void loadData()}>Повторить</button>
            </div>
          ) : null}
          {controlNotice ? <div className="control-feedback" role="status" aria-live="polite">{controlNotice}</div> : null}
        </section>
        ) : null}

        {activeSection === 'signals' ? (
        <section className="container dashboard-section dashboard-view dashboard-view-signals" id="signals" key="signals">
          <div className="section-toolbar">
            <div>
              <span className="eyebrow">Показания</span>
              <h2>Воздух вокруг комнаты</h2>
              <p>Две карточки сразу показывают, где находится датчик, а сравнение ниже объясняет разницу текущих значений.</p>
            </div>
            <span className="section-context"><span className={'status-dot status-dot-' + deviceConnectionTone} /> <span translate="no">{deviceId}</span> · {deviceConnectionLabel}</span>
          </div>

          <RoomDetails onOpen={trigger=>{setSettingsTab('room');openSettings(trigger)}} room={measurement?.room} co2={currentCo2} threshold={activeCo2Thresholds.critical}/>
          <SensorHealth telemetry={error ? null : dashboard?.telemetry} />
          <AirContextCards
            measurement={measurement}
            windowOpen={currentWindowOpen}
            pm25Thresholds={activePm25Thresholds}
          />
          <AirComparison measurement={measurement} />
        </section>
        ) : null}

        {activeSection === 'history' ? (
        <section className="container dashboard-section dashboard-history dashboard-view dashboard-view-history" id="history" key="history">
          <nav className="view-tabs" aria-label="Разделы истории">
            {(['live','archive','events','experiments'] as const).map(key => <button key={key} type="button" aria-pressed={historyView === key}
              onClick={() => setHistoryView(key)}>{{live:'Графики',archive:'Архив',events:'События',experiments:'Эксперименты'}[key]}</button>)}
          </nav>
          {historyView === 'events' ? <>
            <CommandHistory controls={controls} canOperate={canOperate} onUpdated={setControls} />
            <EventJournal canView={Boolean(access?.userId)} />
          </> : historyView === 'archive' ? access?.userId ? <LongHistoryPanel key={dashboard?.diagnostics?.source} initialSource={dashboard?.diagnostics?.source} /> : <a className="button-primary" href={getLoginHref('/#history')}>Войти для просмотра архива</a>
            : historyView === 'experiments' ? <a href="/experiments" className="button-primary">Открыть эксперименты</a> : <>

          <div className="section-toolbar history-toolbar">
            <div>
              <span className="eyebrow">История</span>
              <h2>Как менялся воздух</h2>
              <p>Показания за выбранный период. Перетаскивайте график, используйте Ctrl + колесо или два пальца для масштаба.</p>
            </div>
            <RangeControl range={range} onChange={setRange} />
          </div>

          <div className="history-summary">
            <span><strong>{selectedPoints.length}</strong> точек за {rangeLabels[range]}</span>
            <span>изменение CO₂: <strong>{formatDelta(profileFilter?getCo2Change(selectedPoints,10):change10, 10)}</strong></span>
            <span><Icon name="clock" /> последнее: <strong>{formatTimestamp(lastHistoryPoint?.timestamp)}</strong></span>
          </div>

          <div className="chart-grid dashboard-chart-grid">
            {profileNames.size>0&&<label className="room-history">Помещение<select value={profileFilter} onChange={e=>setHistoryProfile(e.target.value)}>
              <option value="">Вся история узла</option>
              {Array.from(profileNames,([key,name])=><option key={key} value={key}>{name}</option>)}</select></label>}
            {profileNames.size>0&&<RoomHistory history={chartHistory} range={range} onRangeChange={setRange}/>}
            <ChartCard
              title="CO₂"
              caption="концентрация"
              unit="ppm"
              range={range}
              onRangeChange={setRange}
            >
              {({ viewport, onViewportChange }) => (
                <LineChart
                  markers={markers}
                  data={co2Series}
                  unit="ppm"
                  ariaLabel="График изменения концентрации CO2"
                  thresholds={activeCo2ChartThresholds}
                  rangeKey={range}
                  viewport={viewport}
                  onViewportChange={onViewportChange}
                />
              )}
            </ChartCard>
            <ChartCard
              title="Температура"
              caption="температура"
              unit="°C"
              range={range}
              onRangeChange={setRange}
            >
              {({ viewport, onViewportChange }) => (
                <LineChart
                  data={temperatureSeries}
                  unit="°C"
                  ariaLabel="График температуры помещения"
                  rangeKey={range}
                  viewport={viewport}
                  onViewportChange={onViewportChange}
                />
              )}
            </ChartCard>
          </div>
          </>}
        </section>
        ) : null}
          </>
        )}
      </main>
      <DashboardNavigation
        className="mobile-bottom-nav"
        label="Основная мобильная навигация"
        linkClassName="mobile-bottom-nav-link"
        activeSection={activeNavigationItem}
        onNavigate={handleSectionNavigation}
        mobile
      />
    </div>
  )
}
