'use client'

import { Canvas } from '@react-three/fiber'
import { useFrame } from '@react-three/fiber'
import { Suspense, useEffect, useRef } from 'react'
import { ACESFilmicToneMapping } from 'three'
import type { SimulatorSnapshot, CutawayMode, VisualizationMode } from '../types'
import type { RefObject } from 'react'
import Capture, { type CaptureFrame } from './Capture'
import { reference, type Dimensions } from './roomLayout'
import type { Layout } from './arrangePeople'
import People from './People'
import OccupancyCamera from './OccupancyCamera'
import Airflow from './Airflow'
import CameraRig, { type CameraCommand } from './CameraRig'
import CadRoom, { type CadAnchors, type Point } from './CadRoom'
import SceneStartupBoundary from './SceneStartupBoundary'
const noop = () => undefined

export default function SceneCanvas({
  snapshot,
  size = reference, angle = 28, layout = 'rows', capture, cameraCount = null, online = false,
  mode,
  cutaway,
  selectedId,
  cameraCommand,
  touchCameraMode = false,
  touchDevice = false,
  hidden = false,
  onSelect,
  onAnchors = noop,
  onClearSelection,
  onRendererReady = noop,
  onFirstFrame = noop,
  onSceneRestart = noop,
  onSceneError = noop,
}: {
  snapshot: SimulatorSnapshot
  size?: Dimensions
  angle?: number
  layout?: Layout
  capture?: RefObject<CaptureFrame|null>
  cameraCount?: number|null
  online?: boolean
  mode: VisualizationMode
  cutaway: CutawayMode
  selectedId: string | null
  cameraCommand: CameraCommand
  touchCameraMode?: boolean
  touchDevice?: boolean
  hidden?: boolean
  onSelect: (id: string, point: Point) => void
  onAnchors?: (anchors: CadAnchors) => void
  onClearSelection: () => void
  onRendererReady?: () => void
  onFirstFrame?: () => void
  onSceneRestart?: () => void
  onSceneError?: (message: string) => void
}) {
  const touchClass = touchDevice
    ? touchCameraMode ? ' is-touch-camera-active' : ' is-touch-selection'
    : ''

  return (
    <div className={'simulator-canvas-host' + touchClass} role="application" aria-label="Интерактивная 3D-сцена стенда AirCheck">
      <SceneStartupBoundary onRetry={onSceneRestart} onError={onSceneError}>
        <Canvas
          className="simulator-renderer-root"
          frameloop={hidden ? 'never' : 'demand'}
          dpr={[1, touchDevice ? 1.2 : 1.5]}
          camera={{ position: [7, 3.1, -9], fov: snapshot.simulation.camera.field_of_view_degrees, near: snapshot.simulation.camera.near_plane_m, far: snapshot.simulation.camera.far_plane_m }}
          gl={{ antialias: true, alpha: false, powerPreference: 'high-performance', toneMapping: ACESFilmicToneMapping, toneMappingExposure: 1 }}
          onCreated={onRendererReady}
          fallback="Для просмотра 3D-сцены требуется WebGL."
          onContextMenu={(event) => event.preventDefault()}
          onPointerMissed={(event) => { if (event.button === 0) onClearSelection() }}
        >
          <color attach="background" args={['#e7eeed']} />
          <ambientLight intensity={0.4} />
          <hemisphereLight args={['#f5fbff', '#abb3aa', 1.5]} />
          <directionalLight position={[-5, 9, -6]} intensity={2.25} color="#fff7ed" />
          <directionalLight position={[6, 4, 8]} intensity={1.15} color="#edf5ff" />
          <Suspense fallback={null}>
            <OccupancyCamera size={size} mode={mode} angle={angle} online={online} count={cameraCount} onSelect={onSelect} />
            {snapshot.mode !== 'real' && <People size={size} count={snapshot.simulation.occupancy ?? 0} layout={layout} />}
            {capture && <Capture target={capture} size={size} angle={angle}/>}
            <CadRoom size={size} snapshot={snapshot} cutaway={cutaway} mode={mode} selectedId={selectedId} onSelect={onSelect} onAnchors={onAnchors} onClearSelection={onClearSelection} />
            {mode === 'airflow' ? <Airflow size={size} snapshot={snapshot} visible /> : null}
            <FirstFrameSignal onFirstFrame={onFirstFrame} />
          </Suspense>
          <CameraRig dimensions={size} snapshot={snapshot} command={cameraCommand} touchNavigationEnabled={!touchDevice || touchCameraMode} />
        </Canvas>
      </SceneStartupBoundary>
    </div>
  )
}

function FirstFrameSignal({ onFirstFrame }: { onFirstFrame: () => void }) {
  const frameId = useRef<number | null>(null)
  const reported = useRef(false)

  useFrame(() => {
    if (reported.current || frameId.current !== null) return
    frameId.current = requestAnimationFrame(() => {
      frameId.current = null
      reported.current = true
      onFirstFrame()
    })
  })

  useEffect(() => () => {
    if (frameId.current !== null) cancelAnimationFrame(frameId.current)
    frameId.current = null
  }, [])

  return null
}
