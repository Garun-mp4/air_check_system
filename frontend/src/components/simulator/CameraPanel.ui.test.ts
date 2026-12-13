// @vitest-environment jsdom
import { cleanup, fireEvent, render, screen } from '@testing-library/react'
import { createElement, type ComponentProps } from 'react'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { reference } from '../../lib/room'
import { CameraPanel } from './CameraPanel'
import type { SimulatorSnapshot } from './types'

afterEach(() => {
  cleanup()
  vi.unstubAllGlobals()
})

function panel(canTest=true, real=false) {
  const blob = new Blob(['scene'], {type:'image/jpeg'})
  const capture = vi.fn(async () => blob)
  const onPeople = vi.fn()
  const camera:ComponentProps<typeof CameraPanel>['camera'] = {
    capture:{current:capture}, size:reference, current:null,room:{profile:reference,current:null},
    angle:28, layout:'rows', setAngle:vi.fn(), setLayout:vi.fn(), online:false,
  }
  const snapshot = {mode: real ? 'real':'simulation',
    simulation:{occupancy:2,developer_parameters:{occupancy:{maximum:50}}}} as unknown as SimulatorSnapshot
  const view=render(createElement(CameraPanel,{snapshot,camera,onPeople,busy:false,canTest}))
  return {view,capture,onPeople,blob}
}

describe('virtual camera',()=>{
  it('keeps a local preview private and disables guest commands',async()=>{
    const send = vi.fn()
    vi.stubGlobal('fetch',send)
    const revokeObjectURL=vi.fn()
    vi.stubGlobal('URL',class extends URL { static createObjectURL=()=> 'blob:demo'; static revokeObjectURL=revokeObjectURL })
    const {view,onPeople}=panel(false)
    fireEvent.click(screen.getByText('Вошёл'))
    fireEvent.click(screen.getByText('Распознать'))
    fireEvent.click(screen.getByText('Снимок'))
    expect(await screen.findByRole('img')).toBeTruthy()
    expect(onPeople).not.toHaveBeenCalled()
    expect(send).not.toHaveBeenCalled()
    view.unmount()
    expect(revokeObjectURL).toHaveBeenCalledWith('blob:demo')
  })
  it.each([null,0,3])('uses detector response %s independently from the reference count', async count=>{
    const send=vi.fn(async()=>({ok:true,json:async()=>({count,status:'ok',confidence:.8})}))
    vi.stubGlobal('fetch',send)
    vi.stubGlobal('URL',class extends URL { static createObjectURL=()=> 'blob:demo'; static revokeObjectURL=vi.fn() })
    const {onPeople,blob}=panel()
    fireEvent.click(screen.getByText('Вошёл'))
    expect(onPeople).toHaveBeenCalledWith(3)
    fireEvent.click(screen.getByText('Распознать'))
    expect(await screen.findByText(count===null?/нет оценки/:new RegExp('найдено '+count+' · ошибка '+Math.abs(count-2)))).toBeTruthy()
    expect(send).toHaveBeenCalledWith(expect.stringContaining('/virtual?actual=2&'),expect.objectContaining({body:blob,method:'POST'}))
  })
  it('does not inject synthetic data into the hardware view',()=>{
    panel(true,true)
    expect(screen.queryByText('Распознать')).toBeNull()
    expect(screen.queryByText('Вошёл')).toBeNull()
  })
})
