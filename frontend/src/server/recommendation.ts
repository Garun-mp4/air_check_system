import {roomForecast,riskReason} from '../lib/room'
import type { OutdoorSafety } from './outdoor-policy'
import type {
  Measurement,
  Prediction,
  RecommendationDraft,
} from './types'

export interface RecommendationThresholds {
  outdoorSafety?: OutdoorSafety
  normal: number
  critical: number
  pm25Good?: number
  pm25Elevated?: number
  alertsEnabled?: boolean
}

function predictionValue(prediction: Prediction | number | null): number | null {
  if (prediction === null) {
    return null
  }
  return typeof prediction === 'number' ? prediction : prediction.predictedCo2
}

export function evaluateRecommendation(
  measurement: Measurement,
  prediction: Prediction | number | null,
  thresholds: RecommendationThresholds,
): RecommendationDraft {
  const currentCo2 = measurement.indoor.co2
  const physical=roomForecast(measurement)
  const predictedCo2 = predictionValue(prediction)
  const horizon = prediction && typeof prediction === 'object'
    ? Math.round((prediction.targetTime.getTime() - (prediction.sourceTimestamp ?? measurement.timestamp).getTime()) / 60000)
    : 15
  const pm25Good = thresholds.pm25Good ?? 15
  const pm25Elevated = thresholds.pm25Elevated ?? 35
  const alertsEnabled = thresholds.alertsEnabled ?? true

  const safety = thresholds.outdoorSafety
  if (safety && !safety.allowWindow) {
    const needsVentilation = currentCo2 >= thresholds.normal || predictedCo2 !== null && predictedCo2 >= thresholds.normal
    const filtered = safety.allowVentilation && needsVentilation
    return {
      type: filtered ? 'ventilate_now' : 'monitor',
      message: filtered ? 'Используйте фильтрованный приток и вытяжку, оставьте окно закрытым' : needsVentilation ? 'CO₂ повышен: автоматическое проветривание ограничено' : 'Наружные условия ограничивают проветривание',
      durationMinutes: filtered ? 10 : null,
      reason: safety.reason + (alertsEnabled && measurement.indoor.pm25 >= pm25Elevated ? ' PM2.5 внутри выше границы ' + pm25Elevated + ' µg/m³.' : ''),
    }
  }

  if (currentCo2 >= thresholds.critical) {
    if (measurement.windowOpen) {
      return {
        type: 'ventilating',
        message: 'Продолжайте проветривание помещения',
        durationMinutes: 10,
        reason:
          'Текущий уровень CO₂ выше критического порога, окно уже открыто.',
      }
    }
    return {
      type: 'ventilate_now',
      message: 'Откройте окно и проветрите помещение',
      durationMinutes: 10,
      reason:
        'Текущий уровень CO₂ выше критического порога ' +
        thresholds.critical +
        ' ppm.',
    }
  }

  if (physical!==null && physical>=thresholds.critical && measurement.room){
    return { type:measurement.windowOpen?'ventilating':'monitor',
      message:measurement.windowOpen?'Следите за снижением CO₂':'Возможен быстрый рост CO₂',
      durationMinutes:null,reason:riskReason(measurement.room,physical) }
  }

  if (predictedCo2 !== null && predictedCo2 >= thresholds.critical) {
    if (measurement.windowOpen) {
      return {
        type: 'ventilating',
        message: 'Оставьте окно открытым ещё на несколько минут',
        durationMinutes: 5,
        reason:
          `Прогноз на ${horizon} минут остаётся выше критического уровня, но проветривание уже идёт.`,
      }
    }
    return {
      type: 'forecast_warning',
      message: 'Скоро потребуется проветривание',
      durationMinutes: 5,
      reason:
        `Модель прогнозирует превышение критического порога CO₂ через ${horizon} минут.`,
    }
  }

  if (currentCo2 >= thresholds.normal) {
    if (measurement.windowOpen) {
      return {
        type: 'ventilating',
        message: 'Проветривание снижает уровень CO₂',
        durationMinutes: 5,
        reason:
          'Текущий уровень CO₂ выше комфортной зоны, окно открыто.',
      }
    }
    return {
      type: 'monitor',
      message: 'Следите за уровнем CO₂',
      durationMinutes: null,
      reason:
        'Текущий уровень CO₂ выше комфортного порога ' +
        thresholds.normal +
        ' ppm.',
    }
  }

  if (predictedCo2 !== null && predictedCo2 >= thresholds.normal) {
    return {
      type: 'forecast_warning',
      message: 'Показатель CO₂ может выйти из комфортной зоны',
      durationMinutes: 5,
      reason:
        `Прогноз на ${horizon} минут выше комфортного порога, хотя текущий уровень ещё в норме.`,
    }
  }

  if (alertsEnabled && measurement.indoor.pm25 >= pm25Elevated) {
    return {
      type: 'monitor',
      message: 'Проверьте фильтр и проветривание',
      durationMinutes: null,
      reason:
        'PM2.5 выше заданной границы ' +
        pm25Elevated +
        ' µg/m³. Проверьте состояние фильтра притока.',
    }
  }

  if (alertsEnabled && measurement.indoor.pm25 >= pm25Good) {
    return {
      type: 'monitor',
      message: 'Следите за уровнем PM2.5',
      durationMinutes: null,
      reason:
        'PM2.5 выше нормальной границы ' +
        pm25Good +
        ' µg/m³, но ещё ниже повышенной.',
    }
  }

  return {
    type: 'normal',
    message: 'Показатели в норме, проветривание не требуется',
    durationMinutes: null,
    reason: predictedCo2 === null ? 'Сейчас CO₂ в комфортной зоне. Прогноз недоступен.' : 'Текущий и прогнозируемый уровень CO₂ находятся в комфортной зоне.',
  }
}
