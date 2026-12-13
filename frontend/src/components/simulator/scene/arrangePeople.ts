import type { Dimensions } from './roomLayout'

export const layouts = { rows: 'Полукруг', queue: 'Друг за другом', side: 'У боковой стены' }
export type Layout = keyof typeof layouts

// Deterministic spacing. Reserve the rear service strip, the window travel and the side sensor.
export function arrangePeople(room: Dimensions, count: number, layout: Layout) {
  const width = room.length - .86
  const depth = room.width - 1.24
  const maxColumns = Math.floor(width / .65) + 1
  const maxRows = Math.floor(depth / .55) + 1
  const preferred = layout === 'rows'
    ? Math.max(Math.min(3, count), Math.ceil(Math.sqrt(count * width / depth)))
    : Math.ceil(count / maxRows)
  const columns = Math.max(1, Math.min(maxColumns, count, Math.max(Math.ceil(count / maxRows), preferred)))
  const rows = Math.max(1, Math.ceil(count / columns))
  const dx = Math.min(1.05, width / Math.max(1, columns - 1))
  const dz = Math.min(1.05, depth / Math.max(1, rows - 1))
  const crowdScale = Math.min(1, dz / .55)
  const people = Array.from({length: count}, (_, i) => {
    const row = Math.floor(i / columns)
    const col = i % columns
    const n = Math.min(columns, count - row * columns)
    const x = layout === 'side' ? width / 2 - col * dx : (col - (n - 1) / 2) * dx
    const curve = layout === 'rows' ? Math.min(.25, depth - (rows - 1) * dz) * (x / (width / 2)) ** 2 : 0
    const z = -room.width / 2 + .39 + (depth - (rows - 1) * dz) * .28 + row * dz + curve * .65
    const heading = layout === 'rows' ? -Math.atan2(x, room.width / 2 - z) : layout === 'queue' ? 0 : -Math.PI / 2
    return { x, z, heading, scale: crowdScale * [1, .95, 1.025, .97][i % 4] }
  })
  return { people, symbolic: crowdScale < .999 }
}
