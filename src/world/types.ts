import type { Edit } from '../terrain/generator';
import type { LightingNeighbor } from './skylight';

export interface MeshBuffers {
  position: Float32Array; normal: Float32Array; uv: Float32Array;
  color: Float32Array; tile: Float32Array; emissive: Float32Array; ao: Float32Array;
  windWeight:Float32Array;
  skyLight:Float32Array;
  blockLight:Float32Array;
  indices: Uint32Array;
}
export interface ChunkMeshData { opaque: MeshBuffers; cutout: MeshBuffers; blend: MeshBuffers; water:MeshBuffers; lights: Float32Array; containers?:Int16Array;skylight?:Uint8Array;blocklight?:Uint8Array;quads: number }
export type Dimension='overworld'|'nether';
export interface LightingJob {cx?:number;cz?:number;seed?:string;generationVersion?:number;dimension?:Dimension;lightingEdits?:Edit[];neighbors?:LightingNeighbor[];}
export type WorkerJob = ({id:number;type:'generate';cx:number;cz:number;seed:string;edits:Edit[];levels?:Uint8Array;supports?:[number,number,number,number,number,number][]} | {id:number;type:'mesh';data:Uint16Array;levels?:Uint8Array;supports?:[number,number,number,number,number,number][]})&LightingJob;
export interface WorkerResult { id: number; data?: Uint16Array; mesh?: ChunkMeshData; error?: string }
export interface Chunk { cx:number;cz:number;data:Uint16Array;mesh:ChunkMeshData;revision:number;renderedRevision?:number;meshing:boolean }
