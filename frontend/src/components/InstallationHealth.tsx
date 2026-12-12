import React, { useEffect, useState } from 'react'
import type { ClientControlStatus } from '../lib/client-api'

export default function InstallationHealth({
  controls,
}: {
  controls: ClientControlStatus | null
}) {
  const [status, set] = useState<{
    database: boolean
    ml: string
    simulator: boolean | null
  } | null>()
  useEffect(() => {
    const controller = new AbortController()
    async function refresh() {
      try {
        const response = await fetch('/api/v1/health', {
          cache: 'no-store',
          signal: controller.signal,
        })
        if (!response.ok) throw Error()
        set(await response.json())
      } catch {
        if (!controller.signal.aborted) set(null)
      }
    }
    void refresh()
    const timer = setInterval(refresh, 15000)
    return () => {
      clearInterval(timer)
      controller.abort()
    }
  }, [])
  if (!status)
    return (
      <p role="status">
        {status === null
          ? 'Панель не получает ответы сервера. Повторяем подключение…'
          : 'Проверяем службы…'}
      </p>
    )
  const rows = [
    ['Сервер панели', 'Доступен'],
    ['PostgreSQL', status.database ? 'Доступна' : 'Нет связи'],
    ['Сервис ML', status.ml],
    [
      status.simulator === null ? 'ESP32' : 'Симулятор',
      status.simulator === false
        ? 'Нет связи'
        : controls?.connection.status === 'online'
          ? 'На связи'
          : 'Нет свежей телеметрии',
    ],
    [
      'Подтверждённые каналы',
      controls?.connection.status === 'online'
        ? controls.feedback_known
            ?.map(
              (t) =>
                ({ intake: 'Приток', exhaust: 'Вытяжка', window: 'Окно' })[t],
            )
            .join(', ') || 'Нет данных'
        : 'Нет подтверждения',
    ],
  ]
  return (
    <>
      <h3>Состояние установки</h3>
      <dl className="lab-facts">
        {rows.map(([key, text]) => (
          <div key={key}>
            <dt>{key}</dt>
            <dd>{text}</dd>
          </div>
        ))}
      </dl>
    </>
  )
}
