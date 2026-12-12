import { describe, expect, it } from 'vitest'
import { csv, summarize, type RecordedEvent } from './experiments'

const t = (n: number) => new Date(1_730_000_000_000 + n * 1000).toISOString()
const sample = (
  at: number,
  co2: number,
  fans: boolean | null = null,
): RecordedEvent => ({
  id: String(at),
  at: t(at),
  kind: 'measurement',
  details: { co2, fans },
})

describe('Протоколы', () => {
  it('не выводит время восстановления при потере связи', () => {
    expect(summarize([sample(0,1200),sample(100,700)],1000).recovery).toBeUndefined()
  })
  it('исключает разрывы и различает отсутствие обратной связи и выключение', () => {
    const result = summarize(
      [
        sample(0, 1000, true),
        sample(10, 1100),
        sample(20, 800, false),
        sample(100, 920),
      ],
      1000,
    )
    expect(result).toMatchObject({
      covered: 20,
      above: 20,
      peak: 1100,
      recovery: 20,
      fanCoverage: 10,
      fans: 10,
      ack: null,
    })
  })
  it('считает задержку только по подтверждениям, время реакции от первого превышения', () => {
    const events: RecordedEvent[] = [
      sample(0, 750),
      sample(10, 1100),
      {
        id: '1',
        at: t(11),
        kind: 'command',
        details: { created: t(11), status: 'pending', desired: true },
      },
      {
        id: '2',
        at: t(14),
        kind: 'command',
        details: {
          created: t(11),
          ack: t(14),
          status: 'applied',
          desired: true,
        },
      },
    ]
    expect(summarize(events, 1000)).toMatchObject({ ack: 3, reaction: 4 })
  })
  it('сохраняет абсолютное время CSV и экранирует пользовательский текст', () => {
    const text = csv([
      { id: '1', at: t(1), kind: 'start', details: { message: '=1+1;"тест"' } },
    ])
    expect(text).toContain(t(1))
    expect(text).toContain(`"'=1+1;""тест"""`)
  })
})
