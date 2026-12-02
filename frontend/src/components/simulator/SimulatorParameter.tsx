'use client'

import { useEffect, useRef, useState } from 'react'
import type { DeveloperParameter } from './types'

export default function SimulatorParameter({ parameter, value, label, unit, percent = false, disabled, onCommit }: {
  parameter: DeveloperParameter; value: number; label: string; unit?: string; percent?: boolean
  disabled: boolean; onCommit: (value: number) => void
}) {
  const [draft, setDraft] = useState(value)
  const dirty = useRef(false)
  useEffect(() => { if (!dirty.current) setDraft(value) }, [value])
  function commit() {
    if (!dirty.current || disabled) return
    dirty.current = false
    if (draft !== value) onCommit(draft)
  }
  const displayValue = percent ? draft * 100 : draft
  const formatted = new Intl.NumberFormat('ru-RU', { maximumFractionDigits: parameter.integral || percent ? 0 : 2 }).format(displayValue)
  return <label className="sim-debug-slider">
    <span>{label}<output>{formatted}{unit}</output></span>
    <input type="range" aria-label={label} aria-valuetext={`${formatted}${unit ?? ''}`}
      min={parameter.minimum} max={parameter.maximum} step="any" value={draft} disabled={disabled}
      onChange={event => { dirty.current = true; const next = Number(event.currentTarget.value); setDraft(parameter.integral ? Math.round(next) : next) }}
      onKeyDown={event => {
        const direction = ['ArrowRight', 'ArrowUp'].includes(event.key) ? 1 : ['ArrowLeft', 'ArrowDown'].includes(event.key) ? -1 : 0
        if (!direction) return
        event.preventDefault()
        dirty.current = true
        setDraft(current => Math.max(parameter.minimum, Math.min(parameter.maximum, Number((current + direction * parameter.step).toFixed(8)))))
      }}
      onPointerUp={commit} onKeyUp={event => { if (['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown', 'Home', 'End', 'PageUp', 'PageDown'].includes(event.key)) commit() }} onBlur={commit}
    />
  </label>
}
