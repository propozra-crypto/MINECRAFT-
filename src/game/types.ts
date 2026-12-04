export interface MeshBuffers {
  positions: Float32Array
  normals: Float32Array
  uvs: Float32Array
  colors: Float32Array
  indices: Uint32Array
}

export interface MeshPayload {
  positions: ArrayBuffer
  normals: ArrayBuffer
  uvs: ArrayBuffer
  colors: ArrayBuffer
  indices: ArrayBuffer
}

export interface WorkerResponse {
  type: 'chunk'
  id: number
  cx: number
  cz: number
  data: ArrayBuffer
  opaque: MeshPayload
  transparent: MeshPayload
}
