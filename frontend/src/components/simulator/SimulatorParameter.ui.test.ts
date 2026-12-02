// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import SimulatorParameter from './SimulatorParameter'

afterEach(cleanup)
const parameter = { minimum: 0, maximum: 1, step: 0.05, integral: false }
describe('simulator parameter control', () => {
  it('preserves exact snapshot values and presents fractional efficiency as percent', () => {
    render(createElement(SimulatorParameter, { parameter, value: 0.82, label: 'Фильтр', percent: true, unit: '%', disabled: false, onCommit: vi.fn() }))
    const slider = screen.getByRole('slider') as HTMLInputElement
    expect(slider.value).toBe('0.82')
    expect(slider.getAttribute('aria-valuetext')).toBe('82%')
  })
  it('commits only changed values once on keyboard release and uses the configured increment', () => {
    const onCommit = vi.fn()
    render(createElement(SimulatorParameter, { parameter, value: 0.82, label: 'Фильтр', disabled: false, onCommit }))
    const slider = screen.getByRole('slider')
    fireEvent.keyUp(slider, { key: 'Tab' })
    expect(onCommit).not.toHaveBeenCalled()
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.keyUp(slider, { key: 'ArrowRight' })
    fireEvent.blur(slider)
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(0.87)
  })
  it('keeps the draft during telemetry refresh and accepts the next confirmed value', () => {
    const props = { parameter, value: 0.82, label: 'Фильтр', disabled: false, onCommit: vi.fn() }
    const view = render(createElement(SimulatorParameter, props))
    const slider = screen.getByRole('slider') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '0.7' } })
    view.rerender(createElement(SimulatorParameter, { ...props, value: 0.83 }))
    expect(slider.value).toBe('0.7')
    fireEvent.pointerUp(slider)
    expect(props.onCommit).toHaveBeenCalledExactlyOnceWith(0.7)
    view.rerender(createElement(SimulatorParameter, { ...props, value: 0.7 }))
    expect(slider.value).toBe('0.7')
  })
  it('does not send an unchanged value at a limit or after returning to the confirmed value', () => {
    const onCommit = vi.fn()
    render(createElement(SimulatorParameter, { parameter, value: 1, label: 'Фильтр', disabled: false, onCommit }))
    const slider = screen.getByRole('slider')

    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.keyUp(slider, { key: 'ArrowRight' })
    expect(onCommit).not.toHaveBeenCalled()

    // A drag can return to the confirmed value before the user releases the thumb.
    fireEvent.change(slider, { target: { value: '0.75' } })
    fireEvent.change(slider, { target: { value: '1' } })
    fireEvent.pointerUp(slider)
    fireEvent.blur(slider)
    expect(onCommit).not.toHaveBeenCalled()
  })

  it('rounds integral parameters and clamps keyboard increments', () => {
    const onCommit = vi.fn()
    render(createElement(SimulatorParameter, { parameter: { minimum: 0, maximum: 5, step: 1, integral: true }, value: 4, label: 'Люди', disabled: false, onCommit }))
    const slider = screen.getByRole('slider') as HTMLInputElement
    fireEvent.change(slider, { target: { value: '4.7' } })
    expect(slider.value).toBe('5')
    fireEvent.keyDown(slider, { key: 'ArrowRight' })
    fireEvent.keyUp(slider, { key: 'ArrowRight' })
    expect(onCommit).toHaveBeenCalledExactlyOnceWith(5)
  })
})
