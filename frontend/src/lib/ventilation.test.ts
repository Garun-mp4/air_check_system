import { expect, it } from 'vitest'
import { ventilationState } from './ventilation'
import { createSnapshotGuard } from '../components/simulator/useSimulatorState'

it('distinguishes partial operation from unknown feedback', () => {
  expect(ventilationState(true, false).label).toBe('Работает только вытяжка')
  expect(ventilationState(false, true).label).toBe('Работает только приток')
  expect(ventilationState(null, true).known).toBe(false)
  expect(ventilationState(true, true).active).toBe(true)
  expect(ventilationState(false, false).label).toBe('Контур остановлен')
})
it('accepts a new process but not a late snapshot from the old process', () => {
  const accept = createSnapshotGuard()
  expect(accept({run_id:'a', revision:5000})).toBe(true)
  expect(accept({run_id:'a', revision:4999})).toBe(false)
  expect(accept({run_id:'b', revision:1})).toBe(true)
  expect(accept({run_id:'a', revision:5001})).toBe(false)
})
