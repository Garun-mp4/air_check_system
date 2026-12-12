'use client'
import NextImage from 'next/image'
import React from 'react'
import { Icon } from './Icon'
import type { ClientMeasurement } from '../lib/client-api'
import { formatTime, formatValue } from '../lib/format'
import { PM25_GOOD_LIMIT, PM25_ELEVATED_LIMIT, PM25_SCALE_MAX, getPm25AriaLabel, getPm25Label, getPm25Level, getPm25MarkerPosition, getPm25Tone, type Pm25Thresholds } from '../lib/air-quality'
type AirComparisonMetric = {
  key: 'temperature' | 'humidity' | 'pm25'
  label: string
  icon: 'temperature' | 'humidity' | 'pm25'
  indoor: number | null
  outdoor: number | null
  unit: string
  digits: number
}

type AirComparisonInsight = {
  tone: 'success' | 'warning' | 'neutral'
  title: string
  detail: string
}

function formatMetricValue(
  value: number | null | undefined,
  fractionDigits: number,
  unit: string,
): string {
  return value === null || value === undefined || !Number.isFinite(value)
    ? '—'
    : formatValue(value, fractionDigits) + ' ' + unit
}

function formatSignedMetric(
  value: number | null,
  fractionDigits: number,
  unit: string,
): string {
  if (value === null || !Number.isFinite(value)) {
    return '—'
  }
  if (Math.abs(value) < 0.05) {
    return '0 ' + unit
  }
  return (value > 0 ? '+' : '') + formatValue(value, fractionDigits) + ' ' + unit
}

function getAirComparisonMetrics(
  measurement: ClientMeasurement | null,
): AirComparisonMetric[] {
  return [
    {
      key: 'temperature',
      label: 'Температура',
      icon: 'temperature',
      indoor: measurement?.indoor.temperature ?? null,
      outdoor: measurement?.outdoor.temperature ?? null,
      unit: '°C',
      digits: 1,
    },
    {
      key: 'humidity',
      label: 'Влажность',
      icon: 'humidity',
      indoor: measurement?.indoor.humidity ?? null,
      outdoor: measurement?.outdoor.humidity ?? null,
      unit: '%',
      digits: 0,
    },
    {
      key: 'pm25',
      label: 'PM2.5',
      icon: 'pm25',
      indoor: measurement?.indoor.pm25 ?? null,
      outdoor: measurement?.outdoor.pm25 ?? null,
      unit: 'µg/m³',
      digits: 1,
    },
  ]
}

function getAirComparisonInsight(
  measurement: ClientMeasurement | null,
): AirComparisonInsight {
  const indoorPm25 = measurement?.indoor.pm25
  const outdoorPm25 = measurement?.outdoor.pm25
  if (
    indoorPm25 == null ||
    outdoorPm25 == null ||
    !Number.isFinite(indoorPm25) ||
    !Number.isFinite(outdoorPm25)
  ) {
    return {
      tone: 'neutral',
      title: 'Сравнение появится после показаний',
      detail: 'Нужны одновременно значения внутри комнаты и снаружи.',
    }
  }

  const pm25Delta = indoorPm25 - outdoorPm25
  if (pm25Delta <= -2) {
    return {
      tone: 'success',
      title: 'Внутри сейчас чище',
      detail:
        'PM2.5 внутри ниже наружного уровня на ' +
        formatValue(Math.abs(pm25Delta), 1) +
        ' µg/m³. По этому показателю внешний воздух не ухудшает текущую оценку комнаты.',
    }
  }
  if (pm25Delta >= 2) {
    return {
      tone: 'warning',
      title: 'Внутри PM2.5 выше',
      detail:
        'PM2.5 внутри выше наружного уровня на ' +
        formatValue(pm25Delta, 1) +
        ' µg/m³. Проверьте источник загрязнения и состояние фильтра притока.',
    }
  }
  return {
    tone: 'neutral',
    title: 'Показатели PM2.5 близки',
    detail:
      'Разница между комнатой и улицей меньше 2 µg/m³. Решение о проветривании лучше принимать вместе с CO₂ и прогнозом.',
  }
}

type AirContextMetricProps = {
  icon: 'temperature' | 'humidity' | 'window'
  label: string
  value: string
  unit?: string
  tone?: 'success' | 'neutral'
  detail?: string
  className?: string
}

function AirContextMetric({
  icon,
  label,
  value,
  unit,
  tone = 'neutral',
  detail,
  className = '',
}: AirContextMetricProps) {
  return (
    <span className={'air-context-card-metric ' + className}>
      <span className="air-context-card-metric-label">
        <span className="air-context-card-metric-icon"><Icon name={icon} /></span>
        <span>{label}</span>
      </span>
      <strong className={'air-context-card-metric-value air-context-card-metric-value-' + tone}>
        {value}
        {unit ? <small>{unit}</small> : null}
      </strong>
      {detail ? <span className="air-context-card-metric-detail">{detail}</span> : null}
    </span>
  )
}

function AirContextPm25Metric({
  value,
  thresholds,
}: {
  value: number | null | undefined
  thresholds: Pm25Thresholds
}) {
  const level = getPm25Level(value, thresholds)
  const tone = getPm25Tone(level)
  const scaleMax = Math.max(
    PM25_SCALE_MAX,
    Math.ceil((thresholds.elevated * 1.4) / 5) * 5,
  )
  const markerPosition = getPm25MarkerPosition(value, scaleMax)
  const goodPosition = Math.min(97, Math.max(3, (thresholds.good / scaleMax) * 100))
  const elevatedPosition = Math.min(
    98,
    Math.max(goodPosition + 1, (thresholds.elevated / scaleMax) * 100),
  )

  return (
    <span className="air-context-card-metric air-context-card-metric-pm25">
      <span className="air-context-card-metric-label">
        <span className="air-context-card-metric-icon"><Icon name="pm25" /></span>
        <span>PM2.5</span>
      </span>
      <strong className="air-context-card-metric-value">
        {formatValue(value, 1)}
        <small>µg/m³</small>
      </strong>
      <span className={'air-context-card-pm25-status pm25-quality-status-' + tone}>
        <span className={'status-dot status-dot-' + tone} />
        {getPm25Label(level)}
      </span>
      <span className="air-context-card-pm25-scale" role="img" aria-label={getPm25AriaLabel(value, thresholds)}>
        <span className="air-context-card-pm25-track">
          <span className="pm25-scale-zone pm25-scale-zone-good" style={{ width: goodPosition + '%' }} />
          <span className="pm25-scale-zone pm25-scale-zone-elevated" style={{ width: elevatedPosition - goodPosition + '%' }} />
          <span className="pm25-scale-zone pm25-scale-zone-high" style={{ width: 100 - elevatedPosition + '%' }} />
        </span>
        {markerPosition !== null ? (
          <span
            className="air-context-card-pm25-marker"
            style={{ left: markerPosition + '%' }}
            aria-hidden="true"
          />
        ) : null}
      </span>
      <span className="air-context-card-pm25-labels" aria-hidden="true">
        <span>0</span>
        <span style={{ left: goodPosition + '%' }}>{thresholds.good}</span>
        <span style={{ left: elevatedPosition + '%' }}>{thresholds.elevated}</span>
        <span>{scaleMax}+</span>
      </span>
    </span>
  )
}

export function AirContextCards({
  measurement = null,
  windowOpen,
  pm25Thresholds = { good: PM25_GOOD_LIMIT, elevated: PM25_ELEVATED_LIMIT },
}: {
  measurement?: ClientMeasurement | null
  windowOpen?: boolean | null
  pm25Thresholds?: Pm25Thresholds
}) {
  const resolvedWindowOpen = windowOpen ?? measurement?.window_open ?? null
  const windowLabel = resolvedWindowOpen === null ? '—' : resolvedWindowOpen ? 'Открыто' : 'Закрыто'
  const contexts = [
    {
      zone: 'indoor' as const,
      label: 'Внутри комнаты',
      title: 'Воздух в комнате',
      description: 'Температура, влажность, частицы и окно',
      image: '/air-context-indoor.png',
      icon: 'room' as const,
    },
    {
      zone: 'outdoor' as const,
      label: 'Снаружи',
      title: 'Внешний воздух',
      description: 'Показания за окном для сравнения',
      image: '/air-context-outdoor.png',
      icon: 'air' as const,
    },
  ]

  return (
    <div className="air-context-cards" role="group" aria-label="Контексты воздуха">
      {contexts.map((context) => (
        <article
          className={'air-context-card air-context-card-' + context.zone}
          key={context.zone}
          aria-label={context.title}
        >
          <span className="air-context-card-media" aria-hidden="true">
            <NextImage unoptimized src={context.image} alt="" width={1672} height={941} loading="lazy" decoding="async" />
          </span>
          <span className="air-context-card-content">
            <span className="air-context-card-heading">
              <span className="air-context-card-icon"><Icon name={context.icon} /></span>
              <span className="air-context-card-copy">
                <span className="air-context-card-label">{context.label}</span>
                <strong>{context.title}</strong>
              </span>
            </span>
            <span className="air-context-card-description">{context.description}</span>
            <span className="air-context-card-data" aria-label={context.zone === 'indoor' ? 'Показатели воздуха в комнате' : 'Показатели внешнего воздуха'}>
              <AirContextMetric
                icon="temperature"
                label="Температура"
                value={formatValue(measurement?.[context.zone].temperature, 1)}
                unit="°C"
              />
              <AirContextMetric
                icon="humidity"
                label="Влажность"
                value={formatValue(measurement?.[context.zone].humidity, 0)}
                unit="%"
              />
              <AirContextPm25Metric
                value={measurement?.[context.zone].pm25}
                thresholds={pm25Thresholds}
              />
              {context.zone === 'indoor' ? (
                <AirContextMetric
                  icon="window"
                  label="Окно"
                  value={windowLabel}
                  tone={resolvedWindowOpen === true ? 'success' : 'neutral'}
                  detail={measurement ? 'состояние · ' + formatTime(measurement.timestamp) : 'нет данных'}
                  className="air-context-card-metric-window"
                />
              ) : null}
            </span>
          </span>
        </article>
      ))}
    </div>
  )
}

export function AirComparison({
  measurement,
}: {
  measurement: ClientMeasurement | null
}) {
  const metrics = getAirComparisonMetrics(measurement)
  const insight = getAirComparisonInsight(measurement)

  return (
    <section className="air-comparison" aria-labelledby="air-comparison-title">
      <div className="air-comparison-header">
        <div>
          <span className="eyebrow">Сравнение</span>
          <h3 id="air-comparison-title">Что меняется между улицей и комнатой</h3>
        </div>
        <span className="air-comparison-note">внутри − снаружи</span>
      </div>

      <div className="air-comparison-table" role="table" aria-label="Сравнение показателей воздуха">
        <div className="air-comparison-row air-comparison-row-header" role="row">
          <span role="columnheader">Показатель</span>
          <span role="columnheader">Снаружи</span>
          <span role="columnheader">Внутри</span>
          <span role="columnheader">Разница</span>
          <span role="columnheader">Интерпретация</span>
        </div>
        {metrics.map((metric) => {
          const delta =
            metric.indoor !== null && metric.outdoor !== null
              ? metric.indoor - metric.outdoor
              : null
          const deltaTone =
            metric.key === 'pm25'
              ? delta !== null && delta <= -2
                ? 'success'
                : delta !== null && delta >= 2
                  ? 'warning'
                  : 'neutral'
              : 'neutral'
          const interpretation =
            delta === null
              ? 'нет пары для сравнения'
              : metric.key === 'pm25'
                ? delta <= -2
                  ? 'внутри чище'
                  : delta >= 2
                    ? 'внутри выше'
                    : 'почти одинаково'
                : delta > 0.05
                  ? 'внутри выше'
                  : delta < -0.05
                    ? 'внутри ниже'
                    : 'почти одинаково'

          return (
            <div className="air-comparison-row" role="row" key={metric.key}>
              <span className="air-comparison-metric" role="rowheader">
                <span className="air-comparison-icon"><Icon name={metric.icon} /></span>
                <strong>{metric.label}</strong>
              </span>
              <span role="cell" data-label="Снаружи">
                {formatMetricValue(metric.outdoor, metric.digits, metric.unit)}
              </span>
              <span role="cell" data-label="Внутри">
                {formatMetricValue(metric.indoor, metric.digits, metric.unit)}
              </span>
              <span
                className={'air-comparison-delta air-comparison-delta-' + deltaTone}
                role="cell"
                data-label="Разница"
              >
                {formatSignedMetric(delta, metric.digits, metric.unit === '%' ? 'п.п.' : metric.unit)}
              </span>
              <span className="air-comparison-interpretation" role="cell" data-label="Интерпретация">
                {interpretation}
              </span>
            </div>
          )
        })}
      </div>

      <p className="air-comparison-footnote">
        CO₂ не сравнивается: наружный датчик CO₂ пока не подключён, поэтому показатель доступен только для комнаты.
      </p>

      <div className={'air-comparison-insight air-comparison-insight-' + insight.tone} role="status">
        <span className="air-comparison-insight-icon"><Icon name="air" /></span>
        <span className="air-comparison-insight-copy">
          <span className="eyebrow">Вывод по текущим данным</span>
          <strong>{insight.title}</strong>
          <span>{insight.detail}</span>
        </span>
      </div>
    </section>
  )
}
