'use client'

import { useMemo, useRef } from 'react'
import { useFrame } from '@react-three/fiber'
import { CatmullRomCurve3, Vector3 } from 'three'
import type { Mesh } from 'three'

import type { SimulatorSnapshot } from '../types'
import { useReducedMotion } from '../useReducedMotion'

type Point = [number, number, number]

function FlowTrack({
  points,
  volume,
  color,
  visible,
}: {
  points: Point[]
  volume: number | null
  color: string
  visible: boolean
}) {
  const beads = useRef<Array<Mesh | null>>([])
  const reducedMotion = useReducedMotion()
  const progress = useRef(Array.from({ length: 8 }, (_, index) => index / 8))
  const curve = useMemo(() => new CatmullRomCurve3(points.map((point) => new Vector3(...point))), [points])
  const geometry = useMemo(() => curve, [curve])
  useFrame(({ invalidate }, elapsed) => {
    const active = !reducedMotion && visible && volume !== null && volume > 0.05
    const rate = 0.18 + Math.min(0.50, (volume ?? 0) / 120)
    for (let index = 0; index < progress.current.length; index += 1) {
      const bead = beads.current[index]
      if (!bead) continue
      bead.visible = active
      if (!active) continue
      progress.current[index] = (progress.current[index] + Math.min(elapsed, .05) * rate) % 1
      const point = curve.getPointAt(progress.current[index])
      bead.position.copy(point)
    }
    if (active) invalidate()
  })
  const active = visible && volume !== null && volume > 0.05
  return (
    <group>
      {active ? <mesh><tubeGeometry args={[geometry, 32, 0.018, 7, false]} /><meshBasicMaterial color={color} transparent opacity={0.45} /></mesh> : null}
      {progress.current.map((_, index) => (
        <mesh key={index} ref={(node) => { beads.current[index] = node }} visible={false}>
          <sphereGeometry args={[0.035, 9, 7]} />
          <meshBasicMaterial color={color} transparent opacity={0.86} />
        </mesh>
      ))}
    </group>
  )
}

export default function Airflow({ snapshot, visible }: { snapshot: SimulatorSnapshot; visible: boolean }) {
  // Routes follow the top opening of the R02 flap and the actual duct bores.
  const intakeX = 2.22
  const exhaustX = -2.22
  const fanY = 2.592
  return (
    <group>
      <FlowTrack visible={visible} volume={snapshot.airflow.window_m3_h} color="#2994bc" points={[[-.18, 2.08, 2.95], [-.16, 2.08, 2.30], [-.14, 2.077, 2.12], [-.12, 2.094, 1.95], [-.1, 2.03, 1.6], [0, 1.82, .9]]} />
      <FlowTrack visible={visible} volume={snapshot.airflow.intake_m3_h} color="#1c9a84" points={[[intakeX, 2.18, 2.34], [intakeX, 2.50, 2.32], [intakeX, fanY, 2.29], [intakeX, fanY, 2.10], [intakeX, fanY, 1.48], [intakeX, fanY, 1.15], [1.45, 2.47, .32], [0, 2.27, -.4]]} />
      <FlowTrack visible={visible} volume={snapshot.airflow.exhaust_m3_h} color="#b76a22" points={[[-.4, 2.30, -.2], [-1.50, 2.51, .42], [exhaustX, fanY, 1.38], [exhaustX, fanY, 1.71], [exhaustX, fanY, 2.10], [exhaustX, fanY, 2.29], [exhaustX, 2.50, 2.32], [exhaustX, 2.16, 2.34]]} />
    </group>
  )
}
