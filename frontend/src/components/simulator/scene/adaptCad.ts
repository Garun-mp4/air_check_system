import { Mesh, Vector3, type BufferGeometry, type Object3D } from 'three'

import { reference, roomLayout, type Dimensions } from './roomLayout'

// GLB geometry is shared by useGLTF. Never modify the cached geometry or scale the assemblies.
export function adaptCad(root: Object3D, size: Dimensions) {
  const resources: BufferGeometry[] = []
  if (size.length === reference.length && size.width === reference.width && size.height === reference.height) return resources
  const {x, dz, fanOffset, cabinetOffset, outsideOffset, trunkY, fanY, windowY} = roomLayout(size)
  function group(name: string) {
    const node = root.getObjectByName(name)
    if (!node) throw new Error('В R02 нет группы ' + name)
    return node
  }
  group('Window').position.set(0, windowY, dz)
  group('Intake').position.set(fanOffset, fanY, dz)
  group('Exhaust').position.set(-fanOffset, fanY, dz)
  group('Indoor').position.set(3 - x, 0, 0)
  group('Outdoor').position.set(outsideOffset, 0, dz)
  group('Cabinet').position.set(-cabinetOffset, windowY, dz)
  const p = new Vector3()
  function remap(name: 'Room' | 'Wiring') {
    group(name).traverse(node => {
      if (!(node instanceof Mesh)) return
      const geometry: BufferGeometry = node.geometry.clone()
      node.geometry = geometry
      resources.push(geometry)
      const position = geometry.getAttribute('position')
      const wiring = name === 'Wiring'
      const fanBranch = node.name.startsWith('FAN_')
      for (let i = 0; i < position.count; i++) {
        p.fromBufferAttribute(position, i)
        const ax = Math.abs(p.x)
        const sign = Math.sign(p.x)
        if (!wiring) {
          // The window, the two sleeves and the sealed feedthrough keep their exact opening sizes.
          if (ax > 2.9) p.x += sign * (x - 3)
          else if (ax > 2) p.x += sign * fanOffset
          else if (ax > 1.5) p.x += outsideOffset
          if (p.y > 3.1) p.y += size.height - 3.2
          else if (p.y > 2.8) p.y += trunkY
          else if (p.y > 2.4) p.y += fanY
          else if (p.y > .8) p.y += windowY
          p.z += Math.sign(p.z) * dz
        } else {
          // Translate end fittings rigidly. Only the straight lengths of the trunk runs change.
          if (ax > 2.9) p.x += sign * (x - 3)
          else if (ax > 2.55) p.x += sign * ((x - 3) + Math.max(0, 3 - x) * ((3 - ax) * .55))
          else if (p.x < -2 && !fanBranch) p.x -= cabinetOffset
          else if (ax > 2) p.x += sign * fanOffset
          else if (ax > 1.5) p.x += outsideOffset
          if (p.y > 2.8) p.y += trunkY
          else if (p.y > 2.4) p.y += fanY
          else if (p.y < 1 || node.name.startsWith('WINDOW_')) p.y += windowY
          if (p.z > 1) p.z += dz
        }
        position.setXYZ(i, p.x, p.y, p.z)
      }
      geometry.computeBoundingBox()
      geometry.computeBoundingSphere()
    })
  }
  remap('Room')
  remap('Wiring')
  return resources
}
