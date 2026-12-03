import { readFileSync, writeFileSync } from 'node:fs'
import { MeshoptDecoder, MeshoptEncoder } from 'meshoptimizer'

// Compress binary mesh views without changing vertices, materials or motion.
const [, , source, output] = process.argv
if (!source || !output || source === output) {
  throw new Error('Usage: node scripts/compress-cad-glb.mjs <raw.glb> <compressed.glb>')
}
const glb = readFileSync(source)
if (glb.toString('ascii', 0, 4) !== 'glTF' || glb.readUInt32LE(4) !== 2) {
  throw new Error('Expected a GLB 2.0 file')
}
const jsonEnd = 20 + glb.readUInt32LE(12)
const model = JSON.parse(glb.toString('utf8', 20, jsonEnd))
const binary = glb.subarray(jsonEnd + 8)
const extension = 'EXT_meshopt_compression'
await Promise.all([MeshoptEncoder.ready, MeshoptDecoder.ready])

let offset = 0
const chunks = []
function pack(bytes) {
  const start = offset
  const padding = (4 - bytes.length % 4) % 4
  chunks.push(bytes, Buffer.alloc(padding))
  offset += bytes.length + padding
  return start
}

for (const accessor of model.accessors) {
  const view = model.bufferViews[accessor.bufferView]
  if (view.buffer !== 0 || accessor.byteOffset) throw new Error('Expected one dedicated view per accessor')
  const { byteOffset, byteLength, target } = view
  const raw = binary.subarray(byteOffset, byteOffset + byteLength)
  if (!target) {
    view.byteOffset = pack(raw)
    continue
  }
  const stride = byteLength / accessor.count
  const mode = target === 34962 ? 'ATTRIBUTES' : 'TRIANGLES'
  const compressed = MeshoptEncoder.encodeGltfBuffer(raw, accessor.count, stride, mode)
  const decoded = Buffer.alloc(byteLength)
  MeshoptDecoder.decodeGltfBuffer(decoded, accessor.count, stride, compressed, mode)
  // Triangle compression may rotate the three indices while preserving winding.
  if (!decoded.equals(raw)) {
    if (mode === 'ATTRIBUTES') throw new Error('Vertex compression changed geometry')
    const read = stride === 2 ? 'readUInt16LE' : 'readUInt32LE'
    for (let i = 0; i < byteLength; i += stride * 3) {
      const triangle = [raw[read](i), raw[read](i + stride), raw[read](i + 2 * stride)]
      const first = triangle.indexOf(decoded[read](i))
      if (first < 0 || triangle[(first + 1) % 3] !== decoded[read](i + stride)
        || triangle[(first + 2) % 3] !== decoded[read](i + 2 * stride)) {
        const result = [decoded[read](i), decoded[read](i + stride), decoded[read](i + 2 * stride)]
        throw new Error(`Triangle compression changed geometry in view ${accessor.bufferView}: ${triangle} → ${result}`)
      }
    }
  }
  view.buffer = 1
  view.extensions = {
    [extension]: { buffer: 0, byteOffset: pack(compressed), byteLength: compressed.length,
      byteStride: stride, count: accessor.count, mode },
  }
}

model.buffers = [{ byteLength: offset }, {
  byteLength: binary.length,
  extensions: { [extension]: { fallback: true } },
}]
model.extensionsUsed = [extension]
model.extensionsRequired = [extension]
const json = Buffer.from(JSON.stringify(model))
const pad = Buffer.alloc((4 - json.length % 4) % 4, 0x20)
const header = Buffer.alloc(20)
header.write('glTF')
header.writeUInt32LE(2, 4)
header.writeUInt32LE(28 + json.length + pad.length + offset, 8)
header.writeUInt32LE(json.length + pad.length, 12)
header.write('JSON', 16)
const chunk = Buffer.alloc(8)
chunk.writeUInt32LE(offset)
chunk.write('BIN\0', 4)
writeFileSync(output, Buffer.concat([header, json, pad, chunk, ...chunks]))
console.log(`${output}: ${(28 + json.length + pad.length + offset).toLocaleString('en')} bytes`)
