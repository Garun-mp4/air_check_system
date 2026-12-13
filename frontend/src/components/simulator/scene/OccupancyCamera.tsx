import { useMemo } from 'react'
import { Html } from '@react-three/drei'
import { DoubleSide, MathUtils } from 'three'
import { cameraId, roomLayout, type Dimensions } from './roomLayout'
import type { Point } from './CadRoom'
import { fieldOfView } from './optics'
import type { VisualizationMode } from '../types'

function Frustum({ size, angle }: { size: Dimensions; angle: number }) {
  const { lines, faces } = useMemo(() => fieldOfView(size, angle), [size, angle])
  return (
    <group userData={{ helper: true }}>
      <lineSegments raycast={() => undefined}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[lines, 3]} />
        </bufferGeometry>
        <lineBasicMaterial color="#087d82" transparent opacity={0.88} depthWrite={false} />
      </lineSegments>
      <mesh raycast={() => undefined}>
        <bufferGeometry>
          <bufferAttribute attach="attributes-position" args={[faces, 3]} />
        </bufferGeometry>
        <meshBasicMaterial
          side={DoubleSide}
          color="#2aa499"
          transparent
          opacity={0.105}
          depthWrite={false}
        />
      </mesh>
    </group>
  )
}

function Solid({ at, dims, color }: { at: Point; dims: Point; color: string }) {
  return (
    <mesh position={at}>
      <boxGeometry args={dims} />
      <meshStandardMaterial color={color} />
    </mesh>
  )
}

// Procedural assembly in mm. The split cover reveals the two PCBs, USB-C and the optical block.
function Sense({ open, online }: { open: boolean; online: boolean }) {
  return (
    <group>
      <Solid at={[0, 0, 17]} dims={[45, 45, 5]} color="#384349" />
      <Solid at={[0, 0, 14.4]} dims={[17.8, 21, 1.2]} color="#183c42" />
      <Solid at={[0, 0, 10.8]} dims={[14.5, 15, 6]} color="#75848a" />
      <Solid at={[0, 0, 7.2]} dims={[17.8, 21, 1.2]} color="#16333c" />
      <Solid at={[0, 9.5, 11.9]} dims={[9, 5, 3.8]} color="#bac6cc" />
      {[-8, 8].flatMap((x) =>
        Array.from({ length: 7 }, (_, i) => (
          <Solid
            key={x + ':' + i}
            at={[x, (i - 3) * 2.54, 6.53]}
            dims={[1.3, 1.55, 0.18]}
            color="#e0b555"
          />
        )),
      )}
      <Solid at={[0, 0, 5.25]} dims={[9, 9, 2.7]} color="#243039" />
      <mesh position={[0, 0, 2]} rotation={[Math.PI / 2, 0, 0]}>
        <cylinderGeometry args={[3.8, 3.8, 4, 24]} />
        <meshStandardMaterial color="#171c24" />
      </mesh>
      <mesh position={[0, 0, 0]}>
        <sphereGeometry args={[2.8, 20, 10, 0, Math.PI * 2, 0, Math.PI]} />
        <meshStandardMaterial color="#284661" roughness={0.11} metalness={0.68} />
      </mesh>
      {!open && (
        <group>
          {[-1, 1].map((s) => (
            <Solid key={s} at={[s * 14, 0, 7.5]} dims={[17, 45, 14]} color="#e3e7e8" />
          ))}
          {[-1, 1].map((s) => (
            <Solid key={s} at={[0, s * 14, 7.5]} dims={[11, 17, 14]} color="#e3e7e8" />
          ))}
        </group>
      )}
      <mesh position={[15, 14, 0]}>
        <sphereGeometry args={[1.5, 12, 8]} />
        <meshBasicMaterial color={online ? '#10bc86' : '#d6493e'} />
      </mesh>
    </group>
  )
}

export default function OccupancyCamera({
  size,
  mode,
  angle,
  online,
  count,
  onSelect,
}: {
  size: Dimensions
  mode: VisualizationMode
  angle: number
  online: boolean
  count: number | null
  onSelect: (id: string, point: Point) => void
}) {
  const { camera, trunkY, cabinetOffset, windowY } = roomLayout(size)
  const wireY = 2.875 + trunkY - camera[1]
  const lead = -2.35 - cabinetOffset
  return (
    <>
      <group
        position={camera}
        scale={0.001}
        userData={{ helper: true }}
        onClick={(event) => {
          if (event.button !== 0 || event.delta > 5) return
          event.stopPropagation()
          onSelect(cameraId, camera)
        }}
      >
        <Solid at={[0, 0, 72]} dims={[52, 58, 8]} color="#69787d" />
        <Solid at={[0, 6, 40]} dims={[13, 13, 58]} color="#3b4951" />
        <group rotation={[-MathUtils.degToRad(angle), 0, 0]}>
          <Sense open={mode === 'technical' || mode === 'wiring'} online={online} />
        </group>
        <mesh>
          <boxGeometry args={[140, 115, 90]} />
          <meshBasicMaterial transparent opacity={0} depthWrite={false} />
        </mesh>
        {(mode === 'technical' || mode === 'wiring') && (
          <>
            <Solid at={[0, wireY * 500, 38]} dims={[4, wireY * 1000, 4]} color="#048e8b" />
            <Solid at={[lead * 500, wireY * 1000, 38]} dims={[-lead * 1000, 4, 4]} color="#048e8b" />
            <Solid
              at={[lead * 1000, (wireY + 1.28 + windowY - camera[1]) * 500, 38]}
              dims={[4, (wireY - 1.28 - windowY + camera[1]) * 1000, 4]}
              color="#048e8b"
            />
          </>
        )}
      </group>
      {mode === 'technical' && <Frustum size={size} angle={angle} />}
      {(mode === 'sensors' || mode === 'technical') && (
        <Html position={[camera[0], camera[1] + 0.125, camera[2]]} center zIndexRange={[1, 0]}>
          <button type="button" className="cad-label" onClick={() => onSelect(cameraId, camera)}>
            OV5640 · {online ? (count === null ? 'нет оценки' : count + ' чел.') : 'нет связи'}
          </button>
        </Html>
      )}
    </>
  )
}
