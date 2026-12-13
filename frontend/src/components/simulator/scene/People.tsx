import { useMemo } from 'react'
import {
  Color,
  CylinderGeometry,
  Float32BufferAttribute,
  SphereGeometry,
  type BufferGeometry,
} from 'three'
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js'
import { arrangePeople, type Layout } from './arrangePeople'
import type { Dimensions } from './roomLayout'

// One draw per standing figure. Each of the four geometries is shared across the crowd.
function figure(index: number) {
  const skin = ['#da976c', '#a86852', '#e8af85', '#ad7056'][index]
  const shirt = ['#436893', '#b95439', '#477e6a', '#d2a050'][index]
  const hair = ['#34261f', '#3b281f', '#775235', '#291e19'][index]
  const trousers = ['#3b454e', '#33415e', '#434551', '#374049'][index]
  const pieces: BufferGeometry[] = []
  function add(shape: BufferGeometry, color: string, x: number, y: number, z: number) {
    const rgb = new Color(color)
    const count = shape.getAttribute('position').count
    const colors = new Float32Array(count * 3)
    for (let i = 0; i < count; i++) rgb.toArray(colors, i * 3)
    shape.setAttribute('color', new Float32BufferAttribute(colors, 3))
    pieces.push(shape.translate(x, y, z))
  }
  function round(x: number, y: number, z: number, rx: number, ry: number, rz: number, color: string) {
    add(new SphereGeometry(1, 10, 8).scale(rx, ry, rz), color, x, y, z)
  }
  for (const sign of [-1, 1]) {
    const foot = sign * 0.099
    round(foot, 0.051, 0.05, 0.061, 0.051, 0.13, '#252831')
    add(new CylinderGeometry(0.068, 0.046, 0.42, 9), trousers, foot, 0.268, 0)
    add(new CylinderGeometry(0.088, 0.07, 0.45, 9).rotateZ(sign * 0.04), trousers, sign * 0.09, 0.687, 0)
    round(sign * 0.195, 1.385, 0, 0.068, 0.084, 0.085, shirt)
    add(new CylinderGeometry(0.067, 0.055, 0.29, 9).rotateZ(sign * 0.14), shirt, sign * 0.217, 1.25, 0)
    add(new CylinderGeometry(0.055, 0.04, 0.255, 9).rotateX(-0.16), skin, sign * 0.237, 0.99, 0.019)
    round(sign * 0.237, 0.825, 0.05, 0.043, 0.083, 0.05, skin)
  }
  round(0, 0.91, 0, 0.174, 0.128, 0.112, trousers)
  add(new CylinderGeometry(0.205, 0.163, 0.47, 12).scale(1, 1, 0.65), shirt, 0, 1.165, 0)
  round(0, 1.387, 0, 0.222, 0.098, 0.132, shirt)
  add(new CylinderGeometry(0.06, 0.069, 0.14, 9), skin, 0, 1.493, 0)
  round(0, 1.633, 0.004, 0.098, 0.13, 0.106, skin)
  round(0, 1.695, -0.021, 0.106, 0.092, 0.111, hair)
  round(0, 1.636, -0.062, 0.103, index % 2 ? 0.18 : 0.087, 0.079, hair)
  const geometry = mergeGeometries(pieces)
  for (const part of pieces) part.dispose()
  return geometry
}

export default function People({
  size,
  count,
  layout,
}: {
  size: Dimensions
  count: number
  layout: Layout
}) {
  const bodies = useMemo(() => [0, 1, 2, 3].map(figure), [])
  const { people } = useMemo(() => arrangePeople(size, count, layout), [size, count, layout])
  return (
    <group name="SimulationOccupants">
      {people.map(({ x, z, heading, scale }, i) => (
        <group key={i} position={[x, 0, z]} rotation={[0, heading, 0]} scale={scale}>
          <mesh geometry={bodies[i % 4]}>
            <meshStandardMaterial vertexColors roughness={0.86} />
          </mesh>
          <mesh rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.003, 0]} scale={[1, 0.68, 1]}>
            <circleGeometry args={[0.31, 18]} />
            <meshBasicMaterial color="#273034" opacity={0.19} transparent depthWrite={false} />
          </mesh>
        </group>
      ))}
    </group>
  )
}
