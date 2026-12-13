import {roomForecast,riskReason} from '../lib/room'
import { defaultOutdoorPolicy, type OutdoorSafety } from './outdoor-policy'
import { randomUUID } from 'node:crypto'
import { ValidationError } from './validation'

import type { AppConfig } from './config'
import type { Repository } from './repository'
import { getNodeSettingsDefaults } from './settings'
import type {
  ControlAction,
  ControlCommand,
  ControlCommandInput,
  ControlCommandResult,
  ControlStatus,
  DeviceStateReport,
  DeviceConnectionStatus,
  Measurement,
  NodeSettings,
  Prediction,
  VentilationAction,
} from './types'

export interface ControlRequest {
  deviceId: string
  target: 'exhaust' | 'intake' | 'window'
  action: ControlAction
}

export interface VentilationRequest {
  deviceId: string
  action: VentilationAction
}

export type AutomationStatus =
  | 'ready'
  | 'ventilating'
  | 'manual_override'
  | 'waiting_for_device'
  | 'disabled'

function actionToState(request: ControlRequest): boolean | null {
  if (request.action === 'auto') {
    return null
  }
  if (request.target === 'window') {
    return request.action === 'open'
  }
  return request.action === 'on'
}

function commandLabel(target: ControlRequest['target'], state: boolean): string {
  if (target === 'window') {
    return state ? 'открыть окно' : 'закрыть окно'
  }
  if (target === 'exhaust') {
    return state ? 'включить вытяжку' : 'выключить вытяжку'
  }
  return state ? 'включить приток' : 'выключить приток'
}

function connectionStatus(
  lastReportedAt: Date | null,
  heartbeatTimeoutMs: number,
  now: Date,
): DeviceConnectionStatus {
  if (!lastReportedAt) {
    return 'offline'
  }
  const elapsed = now.getTime() - lastReportedAt.getTime()
  if (elapsed < -5000) return 'offline'
  if (elapsed <= heartbeatTimeoutMs) {
    return 'online'
  }
  if (elapsed <= heartbeatTimeoutMs * 3) {
    return 'stale'
  }
  return 'offline'
}

function withAutomationSummary(
  status: Omit<ControlStatus, 'automation'>,
  settings: NodeSettings,
): ControlStatus {
  let automationStatus: AutomationStatus
  let message: string
  if (!settings.automationEnabled) {
    automationStatus = 'disabled'
    message = 'Автоматическое управление отключено в настройках узла.'
  } else if (
    status.windowMode === 'manual' &&
    status.overrideUntil !== null &&
    status.overrideUntil.getTime() > Date.now()
  ) {
    automationStatus = 'manual_override'
    message = 'Окно оставлено под ручным контролем до ' +
      status.overrideUntil.toLocaleTimeString('ru-RU', {
        hour: '2-digit',
        minute: '2-digit',
      }) +
      '.'
  } else if (
    (status.knownTargets !== undefined && status.knownTargets.length < 3) ||
    status.pendingCommands > 0 ||
    status.connectionStatus !== 'online' ||
    status.reported.exhaustOn !== status.desired.exhaustOn ||
    status.reported.intakeOn !== status.desired.intakeOn ||
    status.reported.windowOpen !== status.desired.windowOpen
  ) {
    automationStatus = 'waiting_for_device'
    message =
      status.knownTargets !== undefined && status.knownTargets.length < 3
        ? 'Обратная связь части исполнительных каналов не подтверждена.'
        : status.pendingCommands > 0
        ? 'Команда ожидает подтверждения локального узла.'
        : status.reported.exhaustOn !== status.desired.exhaustOn ||
            status.reported.intakeOn !== status.desired.intakeOn ||
            status.reported.windowOpen !== status.desired.windowOpen
          ? 'Фактическое состояние отличается от желаемого, ожидается синхронизация.'
        : 'Ожидание отчёта от локального узла.'
  } else if (status.reported.windowOpen || status.desired.windowOpen) {
    automationStatus = 'ventilating'
    message = 'Контур проветривания активен.'
  } else {
    automationStatus = 'ready'
    message = settings.autoWindowEnabled
      ? 'Автоматика готова открыть окно при необходимости.'
      : 'Автоматика готова поддерживать воздушный контур; окно открывается вручную.'
  }
  return {
    ...status,
    automation: {
      enabled: settings.automationEnabled,
      status: automationStatus,
      message,
    },
  }
}

function predictedValue(prediction: Prediction | null): number | null {
  return prediction?.predictedCo2 ?? null
}

export class ControlService {
  constructor(
    private readonly repository: Repository,
    private readonly config: AppConfig,
  ) {}

  private settings(deviceId = this.config.deviceId): Promise<NodeSettings> {
    return this.repository.getNodeSettings(deviceId, getNodeSettingsDefaults(this.config))
  }

  async status(deviceId = this.config.deviceId): Promise<ControlStatus> {
    const settings = await this.settings(deviceId)
    let state = await this.repository.getControlState(deviceId)
    if (
      state.windowMode === 'manual' &&
      state.overrideUntil !== null &&
      state.overrideUntil.getTime() <= Date.now()
    ) {
      state = await this.repository.setWindowControlMode(deviceId, 'auto', null)
    }
    const measurement = await this.repository.getLatestMeasurement(this.config.dataSource)
    if (measurement) {
      const safety = await this.repository.assessOutdoorAir(deviceId, measurement, settings.outdoorPolicy ?? defaultOutdoorPolicy)
      if (safety.unavailable && deviceId === this.config.deviceId) await this.reconcile(measurement, null, safety)
      state = await this.repository.getControlState(deviceId)
    }
    const current = new Date()
    return withAutomationSummary(
      {
        ...state,
        connectionStatus: connectionStatus(
          state.lastReportedAt,
          this.config.deviceHeartbeatTimeoutMs,
          current,
        ),
      },
      settings,
    )
  }

  async pendingCommands(deviceId = this.config.deviceId, limit = 20): Promise<ControlCommand[]> {
    return this.repository.listPendingControlCommands(deviceId, limit)
  }

  async issue(request: ControlRequest): Promise<ControlCommandResult> {
    const settings = await this.settings(request.deviceId)
    if (request.target === 'window' && request.action === 'auto') {
      await this.repository.setWindowControlMode(request.deviceId, 'auto', null)
      return { commands: [], status: await this.status(request.deviceId) }
    }

    const desiredState = actionToState(request)
    if (desiredState === null) {
      throw new Error('Недопустимое действие управления')
    }

    if (request.target === 'window') {
      await this.repository.setWindowControlMode(
        request.deviceId,
        'manual',
        new Date(Date.now() + settings.manualOverrideMinutes * 60_000),
      )
    }

    const input: ControlCommandInput = {
      deviceId: request.deviceId,
      target: request.target,
      desiredState,
      source: 'manual',
      reason: 'Ручная команда: ' + commandLabel(request.target, desiredState) + '.',
      batchId: randomUUID(),
    }
    const commands = await this.repository.queueControlCommands([input])
    return { commands, status: await this.status(request.deviceId) }
  }

  async issueVentilation(request: VentilationRequest): Promise<ControlCommandResult> {
    const desiredState = request.action === 'on'
    const actionLabel = desiredState ? 'включить' : 'выключить'
    const reason =
      'Ручная команда: ' +
      actionLabel +
      ' контур проветривания (вытяжка и приток).'
    const batchId = randomUUID()
    const commands = await this.repository.queueControlCommands(
      (['exhaust', 'intake'] as const).map((target) => ({
        deviceId: request.deviceId,
        target,
        desiredState,
        source: 'manual' as const,
        reason,
        batchId,
      })),
    )
    return { commands, status: await this.status(request.deviceId) }
  }

  async commandAction(deviceId: string, id: number, action: 'cancel' | 'retry'): Promise<ControlCommandResult> {
    if (action === 'cancel') {
      await this.repository.cancelControlBatch(deviceId, id)
      return { commands: [], status: await this.status(deviceId) }
    }
    const batch = await this.repository.getControlBatch(deviceId, id)
    if (batch.some(c => c.status === 'pending') || batch.every(c => c.status === 'applied')) {
      throw new ValidationError([{ field: 'action', message: 'Повтор доступен только для завершённой неуспешной группы' }])
    }
    const retry = batch.filter(c => c.status !== 'applied')
    if (retry.some(c => c.target === 'window')) {
      const settings = await this.settings(deviceId)
      await this.repository.setWindowControlMode(deviceId, 'manual', new Date(Date.now() + settings.manualOverrideMinutes * 60_000))
    }
    const batchId = randomUUID()
    const commands = await this.repository.queueControlCommands(retry.map(c => ({ deviceId, target: c.target, desiredState: c.desiredState, source: 'manual', reason: 'Повтор оператором команды №' + c.id, batchId })))
    return { commands, status: await this.status(deviceId) }
  }

  async report(input: DeviceStateReport): Promise<ControlStatus> {
    return this.statusFromState(await this.repository.reportControlState(input))
  }

  async reconcile(
    measurement: Measurement,
    prediction: Prediction | null,
    outdoorSafety?: OutdoorSafety,
  ): Promise<ControlCommand[]> {
    const settings = await this.settings(this.config.deviceId)
    let physical = roomForecast(measurement)
    if (this.config.dataSource === 'simulator') {
      const policy = await this.repository.experimentPolicy?.(this.config.deviceId)
      if (policy === 'observe') return []
      if (policy === 'threshold') {prediction = null; physical=null}
    }
    if (!settings.automationEnabled) {
      return []
    }

    let state = await this.repository.getControlState(this.config.deviceId)
    if (state.knownTargets !== undefined && state.knownTargets.length < 3) return []
    if (
      state.windowMode === 'manual' &&
      state.overrideUntil !== null &&
      state.overrideUntil.getTime() <= Date.now()
    ) {
      state = await this.repository.setWindowControlMode(
        this.config.deviceId,
        'auto',
        null,
      )
    }
    if (state.windowMode === 'manual') {
      return []
    }

    const latestMeasurement = await this.repository.getLatestMeasurement(this.config.dataSource)
    if (latestMeasurement && latestMeasurement.timestamp > measurement.timestamp) return []
    const safety = outdoorSafety ?? await this.repository.assessOutdoorAir(this.config.deviceId, measurement, settings.outdoorPolicy ?? defaultOutdoorPolicy)
    const currentCo2 = measurement.indoor.co2
    const ml=prediction?.modelName==='room_balance'?null:predictedValue(prediction)
    // Only initiate early ventilation after two consecutive high estimates.
    let early=false
    if(physical!==null && physical>=settings.co2CriticalThreshold && currentCo2<settings.co2CriticalThreshold){
      const samples=await this.repository.listMeasurements({dataSource:measurement.dataSource,
        from:new Date(measurement.timestamp.getTime()-90000),to:measurement.timestamp,limit:4})
      const prior=samples.filter(s=>!s.historicalOnly && s.timestamp<measurement.timestamp).at(-1)
      early=!!prior&&prior.room?.profileId===measurement.room?.profileId&&(roomForecast(prior)??0)>=settings.co2CriticalThreshold
    }
    const predictedCo2=physical!==null && (early||physical<settings.co2CriticalThreshold)
      ? Math.max(ml??0,physical) : ml
    const critical =
      currentCo2 >= settings.co2CriticalThreshold ||
      (predictedCo2 !== null && predictedCo2 >= settings.co2CriticalThreshold)
    const currentlyOpen = state.reported.windowOpen || measurement.windowOpen
    const shouldSupportOpenWindow =
      currentlyOpen && currentCo2 >= settings.co2NormalThreshold
    const commandPlans: Array<
      Pick<ControlCommandInput, 'target' | 'desiredState' | 'reason'>
    > = []
    const addPlan = (
      target: ControlCommandInput['target'],
      desiredState: boolean,
      reason: string,
    ) => {
      commandPlans.push({ target, desiredState, reason })
    }
    const shouldStopAutomaticFan = async (
      target: 'exhaust' | 'intake',
    ): Promise<boolean> => {
      const active =
        target === 'exhaust'
          ? state.desired.exhaustOn || state.reported.exhaustOn
          : state.desired.intakeOn || state.reported.intakeOn
      if (!active) {
        return false
      }
      const latestCommand = await this.repository.getLatestControlCommand(
        this.config.deviceId,
        target,
      )
      return latestCommand?.source === 'automatic' && latestCommand.desiredState
    }

    if (!safety.allowWindow) {
      if (settings.autoWindowEnabled && (state.desired.windowOpen || state.reported.windowOpen)) addPlan('window', false, safety.reason)
      if (safety.allowVentilation && (critical || shouldSupportOpenWindow)) {
        if (!state.desired.exhaustOn || !state.reported.exhaustOn) addPlan('exhaust', true, safety.reason)
        if (!state.desired.intakeOn || !state.reported.intakeOn) addPlan('intake', true, safety.reason)
      } else if (!safety.allowVentilation || currentCo2 < settings.co2NormalThreshold && (predictedCo2 === null || predictedCo2 < settings.co2NormalThreshold)) {
        const minimumElapsed = !state.ventilationStartedAt || Date.now() - state.ventilationStartedAt.getTime() >= settings.autoVentilationMinimumMinutes * 60_000
        if (!safety.allowVentilation || minimumElapsed) {
          if (await shouldStopAutomaticFan('exhaust')) addPlan('exhaust', false, safety.reason)
          if (await shouldStopAutomaticFan('intake')) addPlan('intake', false, safety.reason)
        }
      }
      const batchId = randomUUID()
      return commandPlans.length ? this.repository.queueControlCommands(commandPlans.map(plan => ({ ...plan, deviceId: this.config.deviceId, source: 'automatic', batchId }))) : []
    }
    if (critical) {
      const reason = early && measurement.room && physical!==null ? riskReason(measurement.room,physical) :
        'Автоматика: CO₂ достиг критического порога или прогнозирует его через 15 минут.'
      if (
        settings.autoWindowEnabled &&
        (!state.desired.windowOpen || !state.reported.windowOpen)
      ) {
        commandPlans.push({ target: 'window', desiredState: true, reason })
      }
      if (!state.desired.exhaustOn || !state.reported.exhaustOn) {
        commandPlans.push({ target: 'exhaust', desiredState: true, reason })
      }
      if (!state.desired.intakeOn || !state.reported.intakeOn) {
        commandPlans.push({ target: 'intake', desiredState: true, reason })
      }
    } else if (shouldSupportOpenWindow) {
      const reason =
        'Автоматика: окно открыто, поэтому оба воздушных контура поддерживают проветривание.'
      if (!state.desired.exhaustOn || !state.reported.exhaustOn) {
        commandPlans.push({ target: 'exhaust', desiredState: true, reason })
      }
      if (!state.desired.intakeOn || !state.reported.intakeOn) {
        commandPlans.push({ target: 'intake', desiredState: true, reason })
      }
    } else {
      const [automaticExhaustOn, automaticIntakeOn] = await Promise.all([
        shouldStopAutomaticFan('exhaust'),
        shouldStopAutomaticFan('intake'),
      ])

      if (
        currentCo2 < settings.co2NormalThreshold &&
        (predictedCo2 === null || predictedCo2 < settings.co2NormalThreshold) &&
        (state.desired.windowOpen || state.reported.windowOpen) &&
        state.windowOpenSince !== null &&
        Date.now() - state.windowOpenSince.getTime() >=
          settings.autoVentilationMinimumMinutes * 60_000
      ) {
        const reason =
          'Автоматика: CO₂ вернулся в комфортную зону после минимального времени проветривания.'
        if (
          settings.autoWindowEnabled &&
          (state.desired.windowOpen || state.reported.windowOpen)
        ) {
          addPlan('window', false, reason)
        }
        if (automaticExhaustOn) {
          addPlan('exhaust', false, reason)
        }
        if (automaticIntakeOn) {
          addPlan('intake', false, reason)
        }
      } else if (
        currentCo2 < settings.co2NormalThreshold &&
        (predictedCo2 === null || predictedCo2 < settings.co2NormalThreshold) &&
        !state.desired.windowOpen &&
        !state.reported.windowOpen &&
        (!state.ventilationStartedAt || Date.now() - state.ventilationStartedAt.getTime() >= settings.autoVentilationMinimumMinutes * 60_000)
      ) {
        const reason =
          'Автоматика: поддержание выключенного воздушного контура после восстановления CO₂.'
        if (automaticExhaustOn) {
          addPlan('exhaust', false, reason)
        }
        if (automaticIntakeOn) {
          addPlan('intake', false, reason)
        }
      }
    }

    if (commandPlans.length === 0) {
      return []
    }
    const batchId = randomUUID()
    return this.repository.queueControlCommands(
      commandPlans.map((plan) => ({
        ...plan,
        deviceId: this.config.deviceId,
        source: 'automatic',
        batchId,
      })),
    )
  }

  private async statusFromState(state: Awaited<ReturnType<Repository['getControlState']>>): Promise<ControlStatus> {
    const settings = await this.settings(state.deviceId)
    return withAutomationSummary(
      {
        ...state,
        connectionStatus: connectionStatus(
          state.lastReportedAt,
          this.config.deviceHeartbeatTimeoutMs,
          new Date(),
        ),
      },
      settings,
    )
  }
}
