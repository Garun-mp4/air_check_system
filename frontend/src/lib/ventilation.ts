export function ventilationState(exhaust: boolean | null, intake: boolean | null) {
  if (exhaust === null || intake === null) return {
    known: false, mixed: false, active: false,
    label: exhaust === intake ? 'Состояние неизвестно' : 'Состояние подтверждено частично',
  }
  return {
    known: true, mixed: exhaust !== intake, active: exhaust && intake,
    label: exhaust && intake ? 'Работают оба канала'
      : exhaust ? 'Работает только вытяжка' : intake ? 'Работает только приток' : 'Контур остановлен',
  }
}
