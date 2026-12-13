export type Dimensions = {length: number; width: number; height: number}
export const reference: Dimensions = {length: 6, width: 4.2, height: 3.2}
export const cameraId = 'camera.occupancy'

// R02 metres, Y up. The facade is on +Z. Positive fanOffset shifts the right duct to +X.
export function roomLayout({ length, width, height }: Dimensions) {
  const x = length / 2
  const rear = width / 2
  const dz = rear - 2.1
  const fanOffset = (x - 3) * .68
  const cabinetOffset = (x - 3) * .68
  const outsideOffset = (x - 3) * (.58 / 1.5)
  const trunkY = Math.min(0, height - 3.04)
  const fanY = Math.min(0, height - 2.98)
  const windowY = Math.min(0, height - 2.78)
  const cameraY = Math.min(2.77 + trunkY, 2.55)
  const camera: [number, number, number] = [0, cameraY, rear - .076]
  return {x, rear, dz, fanOffset, cabinetOffset, outsideOffset, trunkY, fanY, windowY, camera}
}
