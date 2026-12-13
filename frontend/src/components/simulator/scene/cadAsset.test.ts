import { readFile } from 'node:fs/promises'
import { adaptCad } from './adaptCad'
import { roomLayout, reference } from './roomLayout'
import { fieldOfView, installedCamera } from './optics'
import { arrangePeople, layouts, type Layout } from './arrangePeople'
import { AnimationMixer, Box3, Raycaster, Vector3 } from 'three'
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

describe('parametric R02', () => {
  const cases = [reference, {length:3, width:2.4, height:2.4}, {length:20,width:20,height:6}, {length:5,width:3,height:2.8}]
  it.each(cases)('fits the shell around unchanged assemblies and working openings, %o', size => {
    const scene=model.scene.clone(true)
    const resources=adaptCad(scene,size)
    scene.updateMatrixWorld(true)
    const {x,rear,fanOffset,fanY,windowY,camera}=roomLayout(size)
    const box=(name:string)=>new Box3().setFromObject(scene.getObjectByName(name)!)
    expect(box('Room').getSize(new Vector3()).toArray()).toEqual([
      expect.closeTo(size.length+.32,4),expect.closeTo(size.height+.235,4),expect.closeTo(size.width+.32,4),
    ])
    for(const name of ['Window','Intake','Exhaust','Indoor','Outdoor','Cabinet']){
      const original=new Box3().setFromObject(model.scene.getObjectByName(name)!)
      expect(box(name).getSize(new Vector3()).distanceTo(original.getSize(new Vector3()))).toBeLessThan(.0001)
    }
    const rearWall=scene.getObjectByName('ROOM_REAR_WITH_THREE_OPENINGS')!
    function hits(cx:number,y:number) {
      return new Raycaster(new Vector3(cx,y,0), new Vector3(0,0,1)).intersectObject(rearWall).length
    }
    expect(hits(0,1.52+windowY)).toBe(0)
    expect(hits(.93,1.52+windowY)).toBeGreaterThan(0)
    for (const sign of [-1,1]) {
      expect(hits(sign*(2.22+fanOffset),2.592+fanY)).toBe(0)
      expect(hits(sign*(2.22+fanOffset),2.735+fanY)).toBeGreaterThan(0)
    }
    expect(box('Wiring').max.y).toBeLessThan(size.height)
    expect(box('Wiring').min.x).toBeCloseTo(-x,4)
    expect(box('Indoor').min.x).toBeCloseTo(-x-.009,3)
    expect(box('Cabinet').max.z).toBeCloseTo(rear,4)
    expect(box('Window').max.y).toBeLessThan(camera[1]-.03)
    expect(box('Cabinet').intersectsBox(box('Window'))).toBe(size.length<3.1)
    expect(box('Cabinet').intersectsBox(box('WINDOW_LOCAL_OPEN_STOP_CLOSE'))).toBe(false)
    expect(box('Cabinet').intersectsBox(box('WINDOW_FIXED_FRAME_WITH_TRANSOM'))).toBe(false)
    expect(box('Room').min.x).toBeCloseTo(-x-.16,4)
    expect(new Box3().setFromObject(model.scene.getObjectByName('Room')!).min.x).toBeCloseTo(-3.16,4)
    resources.forEach(part=>part.dispose())
  })
  it.each(cases)('clips the 4:3 field to the fitted room, %o', size => {
    for(const angle of [5,28,60]){
      const view=installedCamera(size,angle)
      const {lines}=fieldOfView(size,angle)
      expect(view.aspect).toBeCloseTo(4/3)
      expect(view.getWorldDirection(new Vector3()).y).toBeCloseTo(-Math.sin(angle*Math.PI/180))
      const points=Array.from(lines)
      expect(points.length).toBeGreaterThan(800)
      expect(points.every((n,i)=>i%3===0 ? Math.abs(n)<=size.length/2+.001 : i%3===1 ?
        n>=-.001 && n<=size.height+.001 : Math.abs(n)<=size.width/2+.001)).toBe(true)
    }
    for (const layout of Object.keys(layouts) as Layout[]) for(const count of [0,1,3,7,30,50]){
      const {people}=arrangePeople(size,count,layout)
      expect(people).toHaveLength(count)
      expect(people.every(p=>Math.abs(p.x)<size.length/2-.4 && Math.abs(p.z)<size.width/2-.3)).toBe(true)
      expect(new Set(people.map(p=>p.x+','+p.z)).size).toBe(count)
    }
  })
})
