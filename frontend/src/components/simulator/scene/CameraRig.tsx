'use client'

import { useEffect, useRef } from 'react'
import { OrbitControls } from '@react-three/drei'
import { useFrame, useThree } from '@react-three/fiber'
import type { OrbitControls as OrbitControlsImpl } from 'three-stdlib'
import { PerspectiveCamera, Vector3 } from 'three'

import type { SimulatorSnapshot } from '../types'
import { CameraTransition } from './cameraTransition'
import { useReducedMotion } from '../useReducedMotion'
import { CAMERA_MOUSE_BUTTONS, CAMERA_TOUCHES, trackCameraKeyDown, trackCameraKeyUp } from './cameraInput'

type Point = [number, number, number]
export type CameraView = 'overview' | 'exterior' | 'plan'
export type CameraCommand = { id: number; focus: Point | null; view?: CameraView }

function roomView(view: CameraView, aspect: number) {
  const scale = Math.max(0.87, Math.min(3, 1.16 / aspect))
  const target = new Vector3(0, view === 'plan' ? 0 : 1.34, .18)
  const offset = view === 'plan' ? new Vector3(0, 11.6, -1.65)
    : view === 'exterior' ? new Vector3(-3.7, 3.4, 9.2)
    : new Vector3(-2.2, 4.65, -9.0)
  return { target, position: offset.multiplyScalar(scale).add(target) }
}

export default function CameraRig({
  snapshot,
  command,
  touchNavigationEnabled,
}: {
  snapshot: SimulatorSnapshot
  command: CameraCommand
  touchNavigationEnabled: boolean
}) {
  const controls = useRef<OrbitControlsImpl>(null)
  const reducedMotion = useReducedMotion()
  const { camera, size, invalidate } = useThree()
  const keys = useRef(new Set<string>())
  const transition = useRef(new CameraTransition())
  const ready = useRef(false)
  const lastCommand = useRef<CameraCommand | null>(null)
  const followsPreset = useRef(true)
  const cameraSettings = snapshot.simulation.camera
  const aspect = size.width / Math.max(1, size.height)

  useEffect(() => {
    const onKeyDown = (event: KeyboardEvent) => {
      trackCameraKeyDown(event, keys.current)
      if (keys.current.size) invalidate()
    }
    const onKeyUp = (event: KeyboardEvent) => { trackCameraKeyUp(event, keys.current) }
    const clear = () => keys.current.clear()
    const onVisibilityChange = () => {
      if (document.visibilityState !== 'visible') clear()
    }
    window.addEventListener('keydown', onKeyDown)
    window.addEventListener('keyup', onKeyUp)
    window.addEventListener('blur', clear)
    document.addEventListener('visibilitychange', onVisibilityChange)
    return () => {
      window.removeEventListener('keydown', onKeyDown)
      window.removeEventListener('keyup', onKeyUp)
      window.removeEventListener('blur', clear)
      document.removeEventListener('visibilitychange', onVisibilityChange)
    }
  }, [invalidate])

  useEffect(() => {
    const orbit = controls.current
    if (!orbit) return
    const cancelFocus = () => {
      followsPreset.current = false
      transition.current.cancel()
    }
    orbit.addEventListener('start', cancelFocus)
    return () => orbit.removeEventListener('start', cancelFocus)
  }, [])

  useEffect(() => {
    const { position, target } = roomView('overview', size.width / Math.max(1, size.height))
    if (ready.current) return
    camera.position.copy(position)
    if (camera instanceof PerspectiveCamera) camera.fov = cameraSettings.field_of_view_degrees
    camera.near = cameraSettings.near_plane_m
    camera.far = cameraSettings.far_plane_m
    camera.updateProjectionMatrix()
    controls.current?.target.copy(target)
    controls.current?.update()
    transition.current.cancel()
    ready.current = true
  }, [size.width, size.height, camera, cameraSettings.far_plane_m, cameraSettings.field_of_view_degrees, cameraSettings.near_plane_m])

  useEffect(() => {
    if (!ready.current || !controls.current) return
    const newCommand = lastCommand.current !== command
    lastCommand.current = command
    if (!newCommand && !followsPreset.current) return
    followsPreset.current = true
    if (command.focus) {
      const target = new Vector3(...command.focus)
      const outdoor = target.z > 2.26
      const detailScale = Math.max(1, .84 / aspect)
      const offset = new Vector3(target.x < -2.65 ? .95 : -.35, .43, outdoor ? 1.75 : -1.70).multiplyScalar(detailScale)
      transition.current.reset(target.clone().add(offset), target)
    } else {
      const { position, target } = roomView(command.view ?? 'overview', aspect)
      transition.current.reset(position, target)
    }
    invalidate()
  }, [command, aspect, invalidate])

  useFrame((_, elapsed) => {
    const orbit = controls.current
    if (!orbit) return
    const delta = Math.min(elapsed, .05)
    const direction = camera.getWorldDirection(new Vector3())
    direction.y = 0
    direction.normalize()
    const right = new Vector3().crossVectors(direction, camera.up).normalize()
    const speed = cameraSettings.move_speed_m_s * (keys.current.has('shift') ? cameraSettings.fast_move_multiplier : 1) * delta
    const forward = Number(keys.current.has('w')) - Number(keys.current.has('s'))
    const sideways = Number(keys.current.has('d')) - Number(keys.current.has('a'))
    const vertical = Number(keys.current.has('e')) - Number(keys.current.has('q'))
    if (forward || sideways || vertical) {
      const movement = direction.multiplyScalar(forward * speed).addScaledVector(right, sideways * speed)
      movement.y += vertical * speed
      transition.current.move(camera.position, orbit.target, movement)
      followsPreset.current = false
      invalidate()
    } else {
      transition.current.advance(camera.position, orbit.target, delta, reducedMotion ? 0 : cameraSettings.transition_seconds)
      if (transition.current.active) invalidate()
    }
    orbit.update()
  })

  return (
    <OrbitControls
      ref={controls}
      makeDefault
      enabled={touchNavigationEnabled}
      enableDamping={!reducedMotion}
      dampingFactor={0.085}
      minDistance={cameraSettings.focus_distance_min_m ?? 1.1}
      maxDistance={Math.max(24, snapshot.simulation.room_dimensions.outdoor_depth_m * 3)}
      minPolarAngle={Math.PI * 8 / 180}
      maxPolarAngle={Math.PI * 0.94}
      screenSpacePanning
      mouseButtons={CAMERA_MOUSE_BUTTONS}
      touches={CAMERA_TOUCHES}
    />
  )
}
