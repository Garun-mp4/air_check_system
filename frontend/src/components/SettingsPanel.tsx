'use client'
import React, { useEffect, useMemo, useState, type ReactNode } from 'react'
import type { ClientMeasurement, ClientPrediction, ClientControlStatus, ClientNodeSettings, ClientNodeSettingsPatch } from '../lib/client-api'
import type { DataSource } from '../server/types'
import { formatTimestamp, formatValue } from '../lib/format'
import { Icon } from './Icon'
import { getLoginHref } from '../lib/auth-navigation'
import RoomPanel from './RoomPanel'
import ModelPanel from './ModelPanel'
import NotificationPanel from './NotificationPanel'
import InstallationHealth from './InstallationHealth'
import OutdoorPolicyPanel from './OutdoorPolicyPanel'
export type SettingsTab = 'room' | 'automation' | 'thresholds' | 'technical' | 'model' | 'notifications' | 'hardware'
function SettingsFact({
  icon,
  label,
  value,
  note,
}: {
  icon: 'air' | 'clock' | 'database' | 'model' | 'wifi' | 'window'
  label: string
  value: ReactNode
  note: string
}) {
  return (
    <div className="settings-fact">
      <span className="settings-fact-icon"><Icon name={icon} /></span>
      <div className="settings-fact-copy">
        <dt>{label}</dt>
        <dd>{value}</dd>
        <span>{note}</span>
      </div>
    </div>
  )
}

type SettingsDraft = {
  automationEnabled: boolean
  autoWindowEnabled: boolean
  manualOverrideMinutes: number
  autoVentilationMinimumMinutes: number
  co2NormalThreshold: number
  co2CriticalThreshold: number
  pm25GoodLimit: number
  pm25ElevatedLimit: number
  alertsEnabled: boolean
}

const defaultSettingsDraft: SettingsDraft = {
  automationEnabled: true,
  autoWindowEnabled: true,
  manualOverrideMinutes: 30,
  autoVentilationMinimumMinutes: 5,
  co2NormalThreshold: 800,
  co2CriticalThreshold: 1000,
  pm25GoodLimit: 15,
  pm25ElevatedLimit: 35,
  alertsEnabled: true,
}

function settingsToDraft(settings: ClientNodeSettings | null): SettingsDraft {
  if (!settings) {
    return { ...defaultSettingsDraft }
  }
  return {
    automationEnabled: settings.automation_enabled,
    autoWindowEnabled: settings.auto_window_enabled,
    manualOverrideMinutes: settings.manual_override_minutes,
    autoVentilationMinimumMinutes: settings.auto_ventilation_minimum_minutes,
    co2NormalThreshold: settings.co2_normal_threshold,
    co2CriticalThreshold: settings.co2_critical_threshold,
    pm25GoodLimit: settings.pm25_good_limit,
    pm25ElevatedLimit: settings.pm25_elevated_limit,
    alertsEnabled: settings.alerts_enabled,
  }
}

function settingsDraftToPatch(draft: SettingsDraft): ClientNodeSettingsPatch {
  return {
    automation_enabled: draft.automationEnabled,
    auto_window_enabled: draft.autoWindowEnabled,
    manual_override_minutes: draft.manualOverrideMinutes,
    auto_ventilation_minimum_minutes: draft.autoVentilationMinimumMinutes,
    co2_normal_threshold: draft.co2NormalThreshold,
    co2_critical_threshold: draft.co2CriticalThreshold,
    pm25_good_limit: draft.pm25GoodLimit,
    pm25_elevated_limit: draft.pm25ElevatedLimit,
    alerts_enabled: draft.alertsEnabled,
  }
}

function settingsDraftEquals(left: SettingsDraft, right: SettingsDraft): boolean {
  return (
    left.automationEnabled === right.automationEnabled &&
    left.autoWindowEnabled === right.autoWindowEnabled &&
    left.manualOverrideMinutes === right.manualOverrideMinutes &&
    left.autoVentilationMinimumMinutes === right.autoVentilationMinimumMinutes &&
    left.co2NormalThreshold === right.co2NormalThreshold &&
    left.co2CriticalThreshold === right.co2CriticalThreshold &&
    left.pm25GoodLimit === right.pm25GoodLimit &&
    left.pm25ElevatedLimit === right.pm25ElevatedLimit &&
    left.alertsEnabled === right.alertsEnabled
  )
}

function SettingsSwitch({
  id,
  label,
  description,
  checked,
  onChange,
  disabled = false,
}: {
  id: string
  label: string
  description: string
  checked: boolean
  onChange: (checked: boolean) => void
  disabled?: boolean
}) {
  return (
    <label className={'settings-option' + (disabled ? ' is-disabled' : '')} htmlFor={id}>
      <input
        className="settings-checkbox"
        id={id}
        type="checkbox"
        checked={checked}
        onChange={(event) => onChange(event.currentTarget.checked)}
        disabled={disabled}
      />
      <span className="settings-checkbox-visual" aria-hidden="true" />
      <span className="settings-option-copy">
        <strong>{label}</strong>
        <span>{description}</span>
      </span>
    </label>
  )
}

function SettingsNumberField({
  id,
  label,
  description,
  value,
  unit,
  min,
  max,
  step,
  error,
  onChange,
  disabled = false,
}: {
  id: string
  label: string
  description: string
  value: number
  unit: string
  min: number
  max: number
  step: number
  error?: string
  onChange: (value: number) => void
  disabled?: boolean
}) {
  const descriptionId = id + '-description'
  const errorId = id + '-error'
  return (
    <label className="settings-number-field" htmlFor={id}>
      <span className="settings-field-label">{label}</span>
      <span className="settings-field-description" id={descriptionId}>{description}</span>
      <span className="settings-number-input-wrap">
        <input
          className="settings-number-input"
          id={id}
          type="number"
          inputMode="decimal"
          value={Number.isFinite(value) ? value : ''}
          min={min}
          max={max}
          step={step}
          onChange={(event) => onChange(event.currentTarget.value === '' ? Number.NaN : event.currentTarget.valueAsNumber)}
          disabled={disabled}
          aria-invalid={Boolean(error)}
          aria-describedby={error ? descriptionId + ' ' + errorId : descriptionId}
        />
        <span className="settings-number-unit">{unit}</span>
      </span>
      {error ? <span className="settings-field-error" id={errorId}>{error}</span> : null}
    </label>
  )
}

function SettingsChoiceGroup({
  value,
  onChange,
  disabled = false,
}: {
  value: number
  onChange: (value: number) => void
  disabled?: boolean
}) {
  const choices = [15, 30, 60]
  return (
    <div className="settings-choice-group" role="group" aria-label="Длительность ручного режима">
      {choices.map((choice) => (
        <button
          className={'settings-choice' + (value === choice ? ' is-active' : '')}
          key={choice}
          type="button"
          aria-pressed={value === choice}
          onClick={() => onChange(choice)}
          disabled={disabled}
        >
          {choice} мин
        </button>
      ))}
    </div>
  )
}

export function SettingsPanel({
  presentation = 'drawer',
  dataSource = 'unknown',
  controls,
  deviceId,
  measurement,
  prediction,
  systemStatus,
  systemTone,
  tab,
  onTabChange,
  onClose,
  closeButtonRef,
  settings,
  settingsError,
  settingsSaving,
  settingsNotice,
  canEdit,
  canTrain = false,
  onSave,
}: {
  presentation?: 'drawer' | 'page'
  dataSource?: DataSource
  controls: ClientControlStatus | null
  deviceId: string
  measurement: ClientMeasurement | null
  prediction: ClientPrediction | null
  systemStatus: string
  systemTone: string
  tab: SettingsTab
  onTabChange: (nextTab: SettingsTab) => void
  onClose: () => void
  closeButtonRef: React.RefObject<HTMLButtonElement | null>
  settings: ClientNodeSettings | null
  settingsError: string | null
  settingsSaving: boolean
  settingsNotice: string | null
  canEdit: boolean
  canTrain?: boolean
  onSave: (patch: ClientNodeSettingsPatch) => Promise<void>
}) {
  const isPage = presentation === 'page'
  const [draft, setDraft] = useState<SettingsDraft>(() => settingsToDraft(settings))
  const [dirty, setDirty] = useState(false)

  const [outsideDirty,setOutsideDirty] = useState(false)
  const lastVersion = React.useRef(settings?.updated_at)
  useEffect(() => {
    if (settings?.updated_at === lastVersion.current) return
    lastVersion.current = settings?.updated_at
    setDraft(settingsToDraft(settings))
    setDirty(false)
  }, [settings])

  useEffect(() => {
    if (!dirty && !outsideDirty) return
    const warn = (event: BeforeUnloadEvent) => { event.preventDefault(); event.returnValue = true }
    const guard = (event: MouseEvent) => {
      if (!(event.target instanceof Element) || !event.target.closest('a[href^="#"]')) return
      if (!window.confirm('Покинуть настройки и потерять несохранённые изменения?')) {
        event.preventDefault()
        event.stopPropagation()
      }
    }
    window.addEventListener('beforeunload', warn)
    document.addEventListener('click', guard, true)
    return () => {
      window.removeEventListener('beforeunload', warn)
      document.removeEventListener('click', guard, true)
    }
  }, [dirty, outsideDirty])

  const setDraftValue = <K extends keyof SettingsDraft>(key: K, value: SettingsDraft[K]) => {
    setDraft((current) => ({ ...current, [key]: value }))
    setDirty(true)
  }

  const validationErrors = useMemo(() => {
    const errors: Record<string, string> = {}
    if (!Number.isInteger(draft.manualOverrideMinutes) || draft.manualOverrideMinutes < 1 || draft.manualOverrideMinutes > 240) {
      errors.manualOverrideMinutes = 'От 1 до 240 минут.'
    }
    if (!Number.isInteger(draft.autoVentilationMinimumMinutes) || draft.autoVentilationMinimumMinutes < 1 || draft.autoVentilationMinimumMinutes > 120) {
      errors.autoVentilationMinimumMinutes = 'От 1 до 120 минут.'
    }
    if (!Number.isFinite(draft.co2NormalThreshold) || draft.co2NormalThreshold < 250 || draft.co2NormalThreshold > 10000) {
      errors.co2NormalThreshold = 'От 250 до 10 000 ppm.'
    }
    if (!Number.isFinite(draft.co2CriticalThreshold) || draft.co2CriticalThreshold < 250 || draft.co2CriticalThreshold > 10000) {
      errors.co2CriticalThreshold = 'От 250 до 10 000 ppm.'
    }
    if (Number.isFinite(draft.co2NormalThreshold) && Number.isFinite(draft.co2CriticalThreshold) && draft.co2CriticalThreshold <= draft.co2NormalThreshold) {
      errors.co2CriticalThreshold = 'Должен быть выше комфортного порога CO₂.'
    }
    if (!Number.isFinite(draft.pm25GoodLimit) || draft.pm25GoodLimit < 0 || draft.pm25GoodLimit > 1000) {
      errors.pm25GoodLimit = 'От 0 до 1 000 µg/m³.'
    }
    if (!Number.isFinite(draft.pm25ElevatedLimit) || draft.pm25ElevatedLimit < 0 || draft.pm25ElevatedLimit > 1000) {
      errors.pm25ElevatedLimit = 'От 0 до 1 000 µg/m³.'
    }
    if (Number.isFinite(draft.pm25GoodLimit) && Number.isFinite(draft.pm25ElevatedLimit) && draft.pm25ElevatedLimit <= draft.pm25GoodLimit) {
      errors.pm25ElevatedLimit = 'Должен быть выше нормального порога PM2.5.'
    }
    return errors
  }, [draft])

  const handleReset = () => {
    setDraft(settingsToDraft(settings))
    setDirty(false)
  }

  const handleRestoreRecommended = () => {
    const recommended = { ...defaultSettingsDraft }
    setDraft(recommended)
    setDirty(!settingsDraftEquals(recommended, settingsToDraft(settings)))
  }

  const handleSubmit = async (event: React.FormEvent<HTMLFormElement>) => {
    event.preventDefault()
    if (Object.keys(validationErrors).length > 0 || settingsSaving) {
      return
    }
    await onSave(settingsDraftToPatch(draft))
  }

  const automationStatusTone = settings
    ? draft.automationEnabled ? 'success' : 'warning'
    : 'neutral'
  const windowModeLabel = controls
    ? controls.window.mode === 'manual' ? 'Ручной режим' : 'Автоматический режим'
    : 'нет данных'
  const overrideLabel = controls?.window.override_until
    ? 'До ' + formatTimestamp(controls.window.override_until)
    : 'Нет активного ограничения'

  return (
    <div
      className={isPage ? 'settings-page-shell' : 'settings-backdrop'}
      onMouseDown={isPage ? undefined : (event) => {
        if (event.target === event.currentTarget) {
          onClose()
        }
      }}
    >
      <section
        className={'settings-drawer' + (isPage ? ' settings-page-content' : '')}
        id="settings-dialog" data-dirty={dirty || outsideDirty}
        role={isPage ? 'region' : 'dialog'}
        aria-modal={isPage ? undefined : true}
        aria-labelledby="settings-title"
      >
        <div className="settings-drawer-header">
          <div>
            <span className="eyebrow">Настройки узла</span>
            <h2 id="settings-title">Настройки</h2>
            <p>Постоянные правила поведения локального узла {deviceId}.</p>
          </div>
          {!isPage && <button
            className="settings-close"
            type="button"
            ref={closeButtonRef}
            onClick={onClose}
            aria-label="Закрыть настройки"
            title="Закрыть настройки"
          >
            <Icon name="close" />
          </button>}
        </div>

        <div className="settings-tabs" onClickCapture={event=>{
          if (!outsideDirty || !(event.target instanceof Element) || !event.target.closest('button[aria-selected=false]')) return
          if (!window.confirm('Покинуть вкладку и потерять несохранённые изменения?')) {
            event.preventDefault()
            event.stopPropagation()
          } else setOutsideDirty(false)
        }} role="tablist" aria-label="Разделы настроек">
          <button
            className={'settings-tab ' + (tab === 'automation' ? 'is-active' : '')}
            id="settings-tab-automation"
            type="button"
            role="tab"
            aria-selected={tab === 'automation'}
            aria-controls="settings-panel-automation"
            onClick={() => onTabChange('automation')}
          >
            Автоматика
          </button>
          <button
            className={'settings-tab ' + (tab === 'thresholds' ? 'is-active' : '')}
            id="settings-tab-thresholds"
            type="button"
            role="tab"
            aria-selected={tab === 'thresholds'}
            aria-controls="settings-panel-thresholds"
            onClick={() => onTabChange('thresholds')}
          >
            Пороги и сигналы
          </button>
          {(['room','notifications','model','hardware'] as const).map(key => (
            <button type="button" key={key} className={'settings-tab ' + (tab === key ? 'is-active' : '')} role="tab" id={'settings-tab-' + key}
              aria-controls={'settings-panel-' + key} aria-selected={tab === key} onClick={() => onTabChange(key)}>
              {{room:'Помещение',notifications:'Уведомления', model:'Модель CO₂', hardware:'Оборудование'}[key]}
            </button>
          ))}
          <button
            className={'settings-tab ' + (tab === 'technical' ? 'is-active' : '')}
            id="settings-tab-technical"
            type="button"
            role="tab"
            aria-selected={tab === 'technical'}
            aria-controls="settings-panel-technical"
            onClick={() => onTabChange('technical')}
          >
            Технические сведения
          </button>
        </div>

        {tab === 'technical' && settingsError ? (
          <div className="settings-feedback settings-feedback-error" role="alert">{settingsError}</div>
        ) : null}

        {tab === 'room' || tab === 'model' || tab === 'notifications' || tab === 'hardware' ? (
          <section className="settings-panel" id={'settings-panel-' + tab} role="tabpanel" aria-labelledby={'settings-tab-' + tab}>
            {tab === 'room' ? <RoomPanel onDirty={setOutsideDirty} canEdit={canEdit}/> : tab === 'model' ? <ModelPanel canTrain={canTrain} /> : tab === 'notifications' ? <NotificationPanel canManage={canTrain} /> : <InstallationHealth controls={controls} />}
          </section>
        ) : tab === 'technical' ? (
          <div
            className="settings-panel"
            id="settings-panel-technical"
            role="tabpanel"
            aria-labelledby="settings-tab-technical"
            tabIndex={0}
          >
            <div className="settings-panel-heading">
              <div>
                <h3>Технические сведения</h3>
                <p>Конфигурация и состояние локальной установки.</p>
              </div>
              <span className={'settings-status settings-status-' + systemTone}>
                <span className={'status-dot status-dot-' + systemTone} />
                {systemStatus}
              </span>
            </div>
            <dl className="settings-facts">
              <SettingsFact
                icon="wifi"
                label="Источник данных"
                value={dataSource === 'real' ? 'Одна ESP32' : dataSource === 'simulator' ? 'Симуляция · виртуальная ESP32' : 'Не определён'}
                note="Реальное оборудование и симуляция работают в отдельных режимах установки."
              />
              <SettingsFact
                icon="database"
                label="Хранилище"
                value={<span translate="no">PostgreSQL</span>}
                note="Измерения и команды сохраняются локально."
              />
              <SettingsFact
                icon="model"
                label="Прогноз CO₂"
                value={<span translate="no">{prediction ? prediction.model_name + ' / v' + prediction.model_version : 'недоступна'}</span>}
                note={prediction ? 'Модель отвечает на последнюю точку.' : 'Модель ещё не вернула результат.'}
              />
              <SettingsFact
                icon="air"
                label="Контракт показаний"
                value={<span translate="no">POST /api/v1/measurements</span>}
                note="Тот же формат предназначен для локального узла и simulator."
              />
              <SettingsFact
                icon="clock"
                label="Последняя точка"
                value={formatTimestamp(measurement?.timestamp)}
                note="Время измерения от локального узла."
              />
              <SettingsFact
                icon="clock"
                label="Срок хранения"
                value={(settings?.retention_hours ?? 24) + ' часа'}
                note="Старые измерения, прогнозы и рекомендации удаляются автоматически."
              />
            </dl>

          </div>
        ) : (
          <div
            className="settings-panel"
            id={'settings-panel-' + tab}
            role="tabpanel"
            aria-labelledby={'settings-tab-' + tab}
            tabIndex={0}
          >
            <div className="settings-panel-heading">
              <div>
                <h3>{tab === 'automation' ? 'Автоматика' : 'Пороги и сигналы'}</h3>
                <p>{tab === 'automation'
                  ? 'Постоянные правила, по которым узел принимает решения о проветривании.'
                  : 'Границы, которые используются в рекомендациях, шкалах и предупреждениях.'}</p>
              </div>
              <span className={'settings-status settings-status-' + automationStatusTone}>
                <span className={'status-dot status-dot-' + automationStatusTone} />
                {settings ? (draft.automationEnabled ? 'Включена' : 'Выключена') : 'Загрузка'}
              </span>
            </div>

            {settingsError ? <div className="settings-feedback settings-feedback-error" role="alert">{settingsError}</div> : null}
            {settingsNotice && !dirty ? <div className="settings-feedback" role="status" aria-live="polite">{settingsNotice}</div> : null}

            <form className="settings-form" onSubmit={(event) => void handleSubmit(event)}>
              <fieldset className="settings-edit-fieldset" disabled={!canEdit}>
              {tab === 'automation' ? (
                <>
                  <div className="settings-form-section">
                    <span className="eyebrow">Поведение узла</span>
                    <SettingsSwitch
                      id="settings-automation-enabled"
                      label="Автоматическое управление"
                      description="Система сама реагирует на текущий и прогнозируемый CO₂."
                      checked={draft.automationEnabled}
                      onChange={(checked) => setDraftValue('automationEnabled', checked)}
                      disabled={!settings || settingsSaving}
                    />
                    <SettingsSwitch
                      id="settings-auto-window-enabled"
                      label="Автоматически открывать окно"
                      description="При критическом CO₂; вытяжка и приток при этом получают общую команду."
                      checked={draft.autoWindowEnabled}
                      onChange={(checked) => setDraftValue('autoWindowEnabled', checked)}
                      disabled={!settings || settingsSaving}
                    />
                  </div>

                  <div className="settings-form-section">
                    <span className="eyebrow">Временные правила</span>
                    <div className="settings-form-row">
                      <div>
                        <strong className="settings-form-label">Ручной режим окна</strong>
                        <span className="settings-field-description">После ручной команды автоматика вернётся сама.</span>
                      </div>
                      <SettingsChoiceGroup
                        value={draft.manualOverrideMinutes}
                        onChange={(value) => setDraftValue('manualOverrideMinutes', value)}
                        disabled={!settings || settingsSaving}
                      />
                    </div>
                    <SettingsNumberField
                      id="settings-auto-ventilation-minimum"
                      label="Минимальное проветривание"
                      description="Минимальное время штатного проветривания. Ограничения наружного воздуха действуют сразу."
                      value={draft.autoVentilationMinimumMinutes}
                      unit="мин"
                      min={1}
                      max={120}
                      step={1}
                      error={validationErrors.autoVentilationMinimumMinutes}
                      onChange={(value) => setDraftValue('autoVentilationMinimumMinutes', value)}
                      disabled={!settings || settingsSaving}
                    />
                  </div>

                  <div className="settings-rule-preview">
                    <span className="eyebrow">Логика решения</span>
                    <strong>CO₂ ≥ {formatValue(draft.co2CriticalThreshold)} ppm</strong>
                    <span className="settings-rule-arrow">→</span>
                    <span>{draft.autoWindowEnabled ? 'открыть окно при допустимом наружном воздухе' : 'не открывать окно автоматически'}</span>
                    <span className="settings-rule-arrow">→</span>
                    <span>включить вытяжку и приток, если наружные условия допускают</span>
                    <small>После снижения ниже {formatValue(draft.co2NormalThreshold)} ppm контур остановится не раньше чем через {formatValue(draft.autoVentilationMinimumMinutes)} мин.</small>
                  </div>
                </>
              ) : (
                <>
                  <div className="settings-form-section">
                    <span className="eyebrow">CO₂</span>
                    <div className="settings-field-grid">
                      <SettingsNumberField
                        id="settings-co2-normal"
                        label="Комфортный уровень"
                        description="Ниже этого значения воздух считается комфортным."
                        value={draft.co2NormalThreshold}
                        unit="ppm"
                        min={250}
                        max={10000}
                        step={1}
                        error={validationErrors.co2NormalThreshold}
                        onChange={(value) => setDraftValue('co2NormalThreshold', value)}
                        disabled={!settings || settingsSaving}
                      />
                      <SettingsNumberField
                        id="settings-co2-critical"
                        label="Критический уровень"
                        description="На этом уровне автоматика запускает проветривание."
                        value={draft.co2CriticalThreshold}
                        unit="ppm"
                        min={250}
                        max={10000}
                        step={1}
                        error={validationErrors.co2CriticalThreshold}
                        onChange={(value) => setDraftValue('co2CriticalThreshold', value)}
                        disabled={!settings || settingsSaving}
                      />
                    </div>
                  </div>
                  <div className="settings-form-section">
                    <span className="eyebrow">PM2.5</span>
                    <div className="settings-field-grid">
                      <SettingsNumberField
                        id="settings-pm25-good"
                        label="Нормальный уровень"
                        description="До этого значения шкала показывает зелёную зону."
                        value={draft.pm25GoodLimit}
                        unit="µg/m³"
                        min={0}
                        max={1000}
                        step={0.1}
                        error={validationErrors.pm25GoodLimit}
                        onChange={(value) => setDraftValue('pm25GoodLimit', value)}
                        disabled={!settings || settingsSaving}
                      />
                      <SettingsNumberField
                        id="settings-pm25-elevated"
                        label="Повышенный уровень"
                        description="После этого значения начинается красная зона."
                        value={draft.pm25ElevatedLimit}
                        unit="µg/m³"
                        min={0}
                        max={1000}
                        step={0.1}
                        error={validationErrors.pm25ElevatedLimit}
                        onChange={(value) => setDraftValue('pm25ElevatedLimit', value)}
                        disabled={!settings || settingsSaving}
                      />
                    </div>
                  </div>
                  <div className="settings-form-section">
                    <span className="eyebrow">Сигналы</span>
                    <SettingsSwitch
                      id="settings-alerts-enabled"
                      label="Показывать предупреждения"
                      description="Отмечать превышение порогов в панели и в рекомендациях."
                      checked={draft.alertsEnabled}
                      onChange={(checked) => setDraftValue('alertsEnabled', checked)}
                      disabled={!settings || settingsSaving}
                    />
                    <button
                      className="button-secondary settings-recommended-button"
                      type="button"
                      onClick={handleRestoreRecommended}
                      disabled={!settings || settingsSaving}
                    >
                      Восстановить рекомендуемые значения
                    </button>
                  </div>
                </>
              )}

              <div className="settings-form-footer">
                <span className="settings-form-state" aria-live="polite">
                  {settingsSaving ? 'Сохраняем…' : dirty ? 'Есть несохранённые изменения' : 'Все изменения сохранены'}
                </span>
                <div className="settings-form-actions">
                  <button className="button-secondary" type="button" onClick={handleReset} disabled={!dirty || settingsSaving}>
                    Отменить
                  </button>
                  <button className="button-primary" type="submit" disabled={!settings || !dirty || settingsSaving || Object.keys(validationErrors).length > 0}>
                    {settingsSaving ? 'Сохранение…' : 'Сохранить'}
                  </button>
                </div>
              </div>
              </fieldset>
              {!canEdit ? <p className="settings-readonly-note">Просмотр настроек доступен всем. Изменять параметры может только оператор. <a href={getLoginHref('/#settings')}>Войти →</a></p> : null}
            </form>

            {tab === 'automation' ? <OutdoorPolicyPanel onDirty={setOutsideDirty} settings={settings} canEdit={canEdit} saving={settingsSaving} onSave={onSave} /> : null}
            {tab === 'automation' ? (
              <div className="settings-current-state">
                <span className="eyebrow">Сейчас на узле</span>
                <span>{windowModeLabel} · {overrideLabel}</span>
                <span>{controls ? 'неподтверждённых команд: ' + controls.pending_commands : 'состояние узла пока не получено'}</span>
              </div>
            ) : null}
          </div>
        )}
      </section>
    </div>
  )
}
