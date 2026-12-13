import { Box3, MathUtils, PerspectiveCamera, Ray, Vector3 } from 'three'
import { roomLayout, type Dimensions } from './roomLayout'

// Working assumption: 68° diagonal with a rectilinear 4:3 image. Calibrate with the actual lens.
export const verticalFov = MathUtils.radToDeg(2 * Math.atan(3/5 * Math.tan(MathUtils.degToRad(34))))
export function installedCamera(size: Dimensions, angle: number) {
  const view = new PerspectiveCamera(verticalFov, 4/3, .01, 50)
  view.position.set(...roomLayout(size).camera)
  view.rotation.x = -MathUtils.degToRad(angle)
  view.updateMatrixWorld()
  return view
}

export function fieldOfView(size: Dimensions, angle: number) {
  const view = installedCamera(size, angle)
  const {x, rear} = roomLayout(size)
  const room = new Box3(new Vector3(-x,0,-rear), new Vector3(x,size.height,rear))
  const origin = view.position
  const lines: number[] = []
  const faces: number[] = []
  const corners = [[1,1],[-1,1],[-1,-1],[1,-1]]
  const steps = 36
  for (let i=0; i<4; i++) {
    const [a,b] = corners[i]
    const [c,d] = corners[(i+1)%4]
    let last: Vector3 | null = null
    for (let j=0; j<=steps; j++) {
      const ray = new Ray(origin, new Vector3(a+(c-a)*j/steps,b+(d-b)*j/steps,1).unproject(view).sub(origin).normalize())
      const edge = ray.intersectBox(room,new Vector3())
      if (!edge) continue
      if (last) {
        lines.push(...last.toArray(),...edge.toArray())
        faces.push(...origin.toArray(),...last.toArray(),...edge.toArray())
      } else lines.push(...origin.toArray(),...edge.toArray())
      last = edge
    }
  }
  return { lines: new Float32Array(lines), faces: new Float32Array(faces) }
}
