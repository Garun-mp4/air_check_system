import { useLayoutEffect, type RefObject } from 'react'
import { useThree } from '@react-three/fiber'
import { Mesh, SRGBColorSpace, WebGLRenderTarget, type Object3D } from 'three'
import { installedCamera } from './optics'
import type { Dimensions } from './roomLayout'

export type CaptureFrame = (light: number) => Promise<Blob>

// Render the installed camera only on request, never read the user's webcam or capture the UI.
export default function Capture({
  target,
  size,
  angle,
}: {
  target: RefObject<CaptureFrame | null>
  size: Dimensions
  angle: number
}) {
  const { gl, scene } = useThree()
  useLayoutEffect(() => {
    target.current = async (light) => {
      const w = 640,
        h = 480
      const pixels = new Uint8Array(w * h * 4)
      const buffer = new WebGLRenderTarget(w, h, { colorSpace: SRGBColorSpace })
      const prior = gl.getRenderTarget()
      const restore: Array<() => void> = []
      try {
        scene.traverse((object: Object3D) => {
          if (
            object.userData.helper ||
            object.userData.layer === 'A-FRONT' ||
            object.userData.layer === 'A-CEILING'
          ) {
            const visible = object.visible
            restore.push(() => {
              object.visible = visible
            })
            object.visible = !object.userData.helper
            if (object instanceof Mesh && object.material.transparent) {
              const material = object.material
              const opaque = material.clone()
              opaque.transparent = false
              opaque.opacity = 1
              opaque.depthWrite = true
              object.material = opaque
              restore.push(() => {
                object.material = material
                opaque.dispose()
              })
            }
          }
        })
        gl.setRenderTarget(buffer)
        gl.render(scene, installedCamera(size, angle))
        gl.readRenderTargetPixels(buffer, 0, 0, w, h, pixels)
      } finally {
        gl.setRenderTarget(prior)
        buffer.dispose()
        for (const reset of restore) reset()
      }
      const canvas = document.createElement('canvas')
      canvas.width = w
      canvas.height = h
      const context = canvas.getContext('2d')
      if (!context) throw new Error('В браузере нет поддержки Canvas')
      const frame = context.createImageData(w, h)
      for (let y = 0; y < h; y++) {
        const start = (h - 1 - y) * w * 4
        frame.data.set(pixels.subarray(start, start + w * 4), y * w * 4)
      }
      if (light !== 100)
        for (let i = 0; i < frame.data.length; i++) if (i % 4 !== 3) frame.data[i] *= light / 100
      context.putImageData(frame, 0, 0)
      return new Promise<Blob>((resolve, reject) =>
        canvas.toBlob(
          (blob) => (blob ? resolve(blob) : reject(new Error('Ошибка формирования JPEG'))),
          'image/jpeg',
          0.9,
        ),
      )
    }
    return () => {
      target.current = null
    }
  }, [target, size, angle, gl, scene])
  return null
}
