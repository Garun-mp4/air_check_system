import { readFile } from 'node:fs/promises'
import { AnimationMixer, Box3, Vector3 } from 'three'
import { GLTFLoader, MeshoptDecoder } from 'three-stdlib'
import { beforeAll, describe, expect, it } from 'vitest'

let model: Awaited<ReturnType<GLTFLoader['parseAsync']>>

beforeAll(async () => {
  const file = await readFile(new URL('../../../../public/models/aircheck-r02.glb', import.meta.url))
  const data = file.buffer.slice(file.byteOffset, file.byteOffset + file.byteLength) as ArrayBuffer
  const decoder = typeof MeshoptDecoder === 'function' ? MeshoptDecoder() : MeshoptDecoder
  model = await new GLTFLoader().setMeshoptDecoder(decoder).parseAsync(data, '')
}, 25_000)

describe('published AirCheck R02 GLB', () => {
  it('keeps the room scale and the two separated and aligned rotor pivots', () => {
    const node = (name: string) => model.scene.getObjectByName(name)!
    const size = new Box3().setFromObject(node('Room')).getSize(new Vector3())
    expect(size.toArray()).toEqual(expect.arrayContaining([expect.closeTo(6.32, 3), expect.closeTo(4.52, 3)]))
    for (const [name, x, z] of [['Intake', 2.22, 1.6065], ['Exhaust', -2.22, 1.8405]] as const) {
      const rotor = node(`${name}Rotor`)
      const pivot = rotor.getWorldPosition(new Vector3())
      expect(pivot.x).toBeCloseTo(x, 5)
      expect(pivot.y).toBeCloseTo(2.592, 5)
      expect(pivot.z).toBeCloseTo(z, 5)
      const caseNode = rotor.parent!.children.find(child => child.userData.layer === `M-${name.toUpperCase()}-FAN`)
      expect(caseNode).toBeTruthy()
      rotor.rotateZ(Math.PI / 2)
      expect(caseNode!.quaternion.angleTo(rotor.quaternion)).toBeCloseTo(Math.PI / 2, 5)
    }
  })

  it('samples the CAD flap from closed through full travel and moves the chain with it', () => {
    const clip = model.animations.find(item => item.name === 'WindowTravel')!
    const sash = model.scene.getObjectByName('WINDOW_TILT_SASH_PIVOT_X')!
    const link = model.scene.getObjectByName('WINDOW_CHAIN_TRAVEL')!.children.at(-1)!
    const mixer = new AnimationMixer(model.scene)
    const action = mixer.clipAction(clip).play()
    action.paused = true
    for (const portion of [0, .5, 1]) {
      action.time = Math.min(clip.duration - Number.EPSILON, clip.duration * portion)
      mixer.update(0)
      expect(sash.rotation.x).toBeCloseTo(-Math.PI / 15 * portion, 5)
      expect(sash.position.toArray()).toEqual([0, 1.6, 2.1])
      const tip = sash.localToWorld(new Vector3(0, .479, -.022))
      expect(link.getWorldPosition(new Vector3()).distanceTo(tip)).toBeLessThan(.005)
    }
    mixer.stopAllAction()
  })
})
