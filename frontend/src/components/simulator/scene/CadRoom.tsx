'use client'

import { Html, useGLTF } from '@react-three/drei'
import { useFrame, useThree, type ThreeEvent } from '@react-three/fiber'
import { useEffect, useMemo } from 'react'
import { AnimationMixer, Box3, MathUtils, Mesh, Vector3 } from 'three'
import type { Material, Object3D } from 'three'
import type { CutawayMode, FanState, SimulatorSnapshot, VisualizationMode } from '../types'
import { adaptCad } from './adaptCad'
import { cameraId, reference, roomLayout, type Dimensions } from './roomLayout'
import { useReducedMotion } from '../useReducedMotion'

export const CAD_MODEL_URL = '/models/aircheck-r02.glb'
export function clearCadAsset() {
  useGLTF.clear(CAD_MODEL_URL)
}
export type Point = [number, number, number]
export type CadAnchors = ReadonlyMap<string, Point>

const wallLayers = new Set(['A-FRONT', 'A-CEILING'])
const serviceLayers = new Set(['E-AC01-LID', 'E-AC02-LID', 'E-AC02-SCREEN', 'E-AC02-HOOD', 'E-AC03-LID', 'E-AC03-POWER-COVER'])
const sensorCovers = new Set(['E-AC01-LID', 'E-AC02-LID', 'E-AC02-SCREEN', 'E-AC02-HOOD'])

function isPickSurface(object: Object3D) {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (!node.visible || node.userData.clickThrough) return false
  }
  return true
}

function deviceAt(object: Object3D): string | undefined {
  for (let node: Object3D | null = object; node; node = node.parent) {
    if (typeof node.userData.pick === 'string') return node.userData.pick
  }
  return undefined
}

function inspectModel(scene: Object3D, size: Dimensions) {
  const root = scene.clone(true)
  const resources = adaptCad(root, size)
  root.updateMatrixWorld(true)
  const layers = new Map<string, Object3D[]>()
  const bounds = new Map<string, Box3>()
  const shell: Array<{ mesh: Mesh; original: Material; transparent: Material }> = []
  root.traverse(node => {
    const layer = node.userData.layer as string | undefined
    if (layer) layers.set(layer, [...(layers.get(layer) ?? []), node])
    if (layer && wallLayers.has(layer)) {
      node.traverse(part => {
        if (!(part instanceof Mesh) || Array.isArray(part.material)) return
        const transparent = part.material.clone()
        transparent.transparent = true
        transparent.opacity = .15
        transparent.depthWrite = false
        shell.push({ mesh: part, original: part.material, transparent })
      })
    }
    if (!(node instanceof Mesh)) return
    const id = deviceAt(node)
    if (!id) return
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox()
    const part = node.geometry.boundingBox.clone().applyMatrix4(node.matrixWorld)
    const previous = bounds.get(id)
    bounds.set(id, previous ? previous.union(part) : part)
  })
  const camera = new Vector3(...roomLayout(size).camera)
  bounds.set(cameraId, new Box3().setFromCenterAndSize(camera, new Vector3(.055,.058,.052)))
  const anchors: CadAnchors = new Map([...bounds].map(([id, box]) => [id, box.getCenter(new Vector3()).toArray()]))
  const named = (name: string) => {
    const node = root.getObjectByName(name)
    if (!node) throw new Error(`Узел CAD отсутствует: ${name}`)
    return node
  }
  return {
    root, layers, anchors, bounds, shell, resources,
    closedChain: named('WINDOW_CHAIN_CLOSED'), travelChain: named('WINDOW_CHAIN_TRAVEL'),
    intake: named('IntakeRotor'), exhaust: named('ExhaustRotor'),
  }
}

function fanRotation(state: FanState) {
  if (state.enabled !== true || state.rpm === null || state.rpm <= 0) return 0
  const nominal = state.nominal_rpm && state.nominal_rpm > 0 ? state.nominal_rpm : 1200
  // A legible presentation speed, preserving both the direction and relative RPM.
  return Math.min(25, state.rpm / nominal * 20)
}

export default function CadRoom({
  snapshot, mode, cutaway, selectedId, size = reference, onSelect, onAnchors, onClearSelection,
}: {
  snapshot: SimulatorSnapshot
  size?: Dimensions
  mode: VisualizationMode
  cutaway: CutawayMode
  selectedId: string | null
  onSelect: (device: string, point: Point) => void
  onAnchors: (anchors: CadAnchors) => void
  onClearSelection: () => void
}) {
  const model = useGLTF(CAD_MODEL_URL, false, true)
  const cad = useMemo(() => inspectModel(model.scene, size), [model.scene, size])
  const travel = useMemo(() => {
    const clip = model.animations.find(item => item.name === 'WindowTravel')
    if (!clip) throw new Error('В CAD отсутствует кинематика створки')
    const mixer = new AnimationMixer(cad.root)
    return { mixer, action: mixer.clipAction(clip), duration: clip.duration }
  }, [cad.root, model.animations])
  const reducedMotion = useReducedMotion()
  const invalidate = useThree(state => state.invalidate)
  const deviceSource = snapshot.mode
  const position = (snapshot.window.actual_position_percent ?? snapshot.window.last_known_position_percent ?? 0) / 100
  const intakeSpeed = fanRotation(snapshot.ventilation.intake)
  const exhaustSpeed = fanRotation(snapshot.ventilation.exhaust)
  const exposedIntake = mode === 'technical' && selectedId === 'fan.intake'
  const exposedExhaust = mode === 'technical' && selectedId === 'fan.exhaust'
  // Simulation has a known running exhaust. The physical passive damper has no position telemetry.
  const damperOpen = deviceSource === 'simulation' && snapshot.ventilation.exhaust.enabled === true

  useEffect(() => {
    onAnchors(cad.anchors)
    return () => {
      for (const { transparent } of cad.shell) transparent.dispose()
      for (const resource of cad.resources) resource.dispose()
    }
  }, [cad, onAnchors])

  useEffect(() => {
    travel.action.play()
    travel.action.paused = true
    return () => { travel.mixer.stopAllAction() }
  }, [travel])

  useEffect(() => {
    cad.intake.rotation.z = 0
    cad.exhaust.rotation.z = 0
  }, [cad, deviceSource])

  useEffect(() => {
    const inspectCabinet = selectedId === 'device.esp32' || selectedId?.startsWith('power.')
    for (const [layer, nodes] of cad.layers) {
      let visible = true
      if (wallLayers.has(layer)) visible = cutaway !== 'hidden'
      if (layer.startsWith('E-WIRING')) visible = mode === 'wiring' || mode === 'technical'
      if (sensorCovers.has(layer) && mode === 'sensors') visible = false
      if (serviceLayers.has(layer) && mode === 'technical') visible = false
      if (layer === 'E-AC03-LID' && inspectCabinet) visible = false
      if (layer === 'E-AC03-POWER-COVER' && inspectCabinet) visible = false
      if ((layer === 'M-INTAKE-FAN' && exposedIntake) || (layer === 'M-EXHAUST-FAN' && exposedExhaust)) visible = false
      if (layer === 'M-DAMPER-OPEN') visible = damperOpen
      if (layer === 'M-DAMPER-CLOSED') visible = !damperOpen
      for (const node of nodes) {
        node.visible = visible
        node.userData.clickThrough = wallLayers.has(layer) && cutaway === 'transparent'
      }
    }
    for (const { mesh, original, transparent } of cad.shell) {
      mesh.material = cutaway === 'transparent' ? transparent : original
    }
    invalidate()
  }, [cad, cutaway, mode, selectedId, damperOpen, exposedIntake, exposedExhaust, invalidate])

  useEffect(() => { invalidate() }, [invalidate, position, intakeSpeed, exhaustSpeed, reducedMotion])

  useEffect(() => {
    if (reducedMotion || (intakeSpeed === 0 && exhaustSpeed === 0)) return
    const timer = window.setInterval(invalidate, 1000 / 24)
    return () => window.clearInterval(timer)
  }, [invalidate, intakeSpeed, exhaustSpeed, reducedMotion])

  useFrame((_, elapsed) => {
    // Sample the geometric travel at the confirmed opening. The mixer must not advance on its own.
    const opening = MathUtils.clamp(position, 0, 1)
    travel.action.time = Math.min(travel.duration - Number.EPSILON, opening * travel.duration)
    travel.mixer.update(0)
    cad.closedChain.visible = opening === 0
    cad.travelChain.visible = opening > 0
    if (!reducedMotion) {
      const delta = Math.min(elapsed, .05)
      cad.intake.rotation.z = (cad.intake.rotation.z + delta * intakeSpeed) % (2 * Math.PI)
      cad.exhaust.rotation.z = (cad.exhaust.rotation.z - delta * exhaustSpeed) % (2 * Math.PI)
    }
  })

  function select(event: ThreeEvent<MouseEvent>) {
    if (event.button !== 0 || event.delta > 5) return
    const hit = event.intersections.find(intersection => isPickSurface(intersection.object))
    if (hit && hit.object === event.object) {
      event.stopPropagation()
      const id = deviceAt(hit.object)
      const point = id ? cad.anchors.get(id) : undefined
      if (id && point) onSelect(id, point)
      else onClearSelection()
    }
  }

  const selected = selectedId ? cad.bounds.get(selectedId) : undefined
  return (
    <>
      <primitive object={cad.root} onClick={select} dispose={null} />
      {mode === 'sensors' && [['sensor.scd41.indoor','В комнате'],['sensor.sht45.outdoor','На улице'],['device.esp32','ESP32']].map(([id,title])=>{
        const position = cad.anchors.get(id)
        return position && <Html key={id} position={position} center zIndexRange={[1,0]}>
          <button type="button" className="cad-label" onClick={()=>onSelect(id,position)}>{title}</button>
        </Html>
      })}
      {selected ? <Selection box={selected} /> : null}
    </>
  )
}

function Selection({ box }: { box: Box3 }) {
  const center = box.getCenter(new Vector3()).toArray()
  const edges = useMemo(() => {
    const size = box.getSize(new Vector3()).addScalar(.045)
    const corners = [
      [-1, -1, -1], [1, -1, -1], [1, 1, -1], [-1, 1, -1],
      [-1, -1, 1], [1, -1, 1], [1, 1, 1], [-1, 1, 1],
    ].map(([x, y, z]) => [x * size.x / 2, y * size.y / 2, z * size.z / 2])
    return new Float32Array([0, 1, 1, 2, 2, 3, 3, 0, 4, 5, 5, 6, 6, 7, 7, 4, 0, 4, 1, 5, 2, 6, 3, 7]
      .flatMap(index => corners[index]))
  }, [box])
  return (
    <lineSegments userData={{ helper: true }} position={center} raycast={() => undefined}>
      <bufferGeometry>
        <bufferAttribute attach="attributes-position" args={[edges, 3]} />
      </bufferGeometry>
      <lineBasicMaterial color="#008d77" depthWrite={false} />
    </lineSegments>
  )
}
