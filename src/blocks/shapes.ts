import type { BlockDefinition, BlockShape, Face } from './registry';
import { BLOCK_BY_ID } from './registry';
import type { ShapeQuad } from './chest-shape';
import type { Vec3 } from '../utils/math';

export type Box6 = [number, number, number, number, number, number];
export interface NeighborCross { xm: number; xp: number; zm: number; zp: number }

/** Infer the plane of a generated door from the wall blocks flanking its opening. */
export function inferDoorSupport(neighbors:NeighborCross):Vec3{
  const solid=(id:number)=>BLOCK_BY_ID.get(id)?.collidable??false;
  const spansX=solid(neighbors.xm)&&solid(neighbors.xp),spansZ=solid(neighbors.zm)&&solid(neighbors.zp);
  if(spansZ&&!spansX)return{x:-1,y:-1,z:0};
  return{x:0,y:-1,z:-1};
}

const ARCHITECTURAL_SHAPES = new Set<BlockShape>([
  'farmland', 'slab', 'stairs', 'doorBottom', 'doorTop', 'trapdoor', 'fence', 'fenceGate', 'ladder',
]);

export function isArchitecturalShape(shape: BlockShape): boolean {
  return ARCHITECTURAL_SHAPES.has(shape);
}

export function canFenceConnect(id: number): boolean {
  if (!id) return false;
  const b = BLOCK_BY_ID.get(id);
  if (!b) return false;
  return b.shape === 'fence' || b.shape === 'fenceGate' || b.solid;
}

/** Shared local pose for a supported block's geometry, selection and bounds. */
export function posePoint(block: BlockDefinition, point: number[], support?: Vec3): number[] {
  const [x, y, z] = point;
  return block.shape === 'torch' && support && support.y === 0
    ? [x + support.x * (0.28 - y * 0.28), 0.15 + y * 0.9, z + support.z * (0.28 - y * 0.28)]
    : point;
}

export function shapeVisualBoxes(block: BlockDefinition, support?: Vec3, neighbors?: NeighborCross): Box6[] {
  const shape = block.shape;
  if (shape === 'farmland') return [[0, 0, 0, 1, 0.9375, 1]];
  if (shape === 'slab') {
    return (support?.y ?? 0) > 0 ? [[0, 0.5, 0, 1, 1, 1]] : [[0, 0, 0, 1, 0.5, 1]];
  }
  if (shape === 'stairs') {
    const top = (support?.y ?? 0) > 0;
    const sx = support?.x ?? 0, sz = support?.z ?? (sx ? 0 : 1);
    const base: Box6 = top ? [0, 0.5, 0, 1, 1, 1] : [0, 0, 0, 1, 0.5, 1];
    const y0 = top ? 0 : 0.5, y1 = top ? 0.5 : 1;
    let step: Box6;
    if (Math.abs(sx) >= Math.abs(sz) && sx !== 0) {
      step = sx > 0 ? [0.5, y0, 0, 1, y1, 1] : [0, y0, 0, 0.5, y1, 1];
    } else {
      step = sz >= 0 ? [0, y0, 0.5, 1, y1, 1] : [0, y0, 0, 1, y1, 0.5];
    }
    return [base, step];
  }
  if (shape === 'doorBottom' || shape === 'doorTop') {
    const open = (support?.y ?? 0) > 0;
    const sx = support?.x ?? 0, sz = support?.z ?? (sx ? 0 : -1);
    const T = 0.1875;
    if (!open) {
      if (Math.abs(sx) > Math.abs(sz)) return [sx > 0 ? [1 - T, 0, 0, 1, 1, 1] : [0, 0, 0, T, 1, 1]];
      return [sz > 0 ? [0, 0, 1 - T, 1, 1, 1] : [0, 0, 0, 1, 1, T]];
    }
    if (Math.abs(sx) > Math.abs(sz)) return [sx > 0 ? [0, 0, 0, 1, 1, T] : [0, 0, 1 - T, 1, 1, 1]];
    return [sz > 0 ? [1 - T, 0, 0, 1, 1, 1] : [0, 0, 0, T, 1, 1]];
  }
  if (shape === 'trapdoor') {
    const state = Math.round(support?.y ?? 0), T = 0.1875;
    if (state === 1) {
      const sx = support?.x ?? 0, sz = support?.z ?? (sx ? 0 : -1);
      if (Math.abs(sx) > Math.abs(sz)) return [sx > 0 ? [1 - T, 0, 0, 1, 1, 1] : [0, 0, 0, T, 1, 1]];
      return [sz > 0 ? [0, 0, 1 - T, 1, 1, 1] : [0, 0, 0, 1, 1, T]];
    }
    if (state === 2) return [[0, 1 - T, 0, 1, 1, 1]];
    return [[0, 0, 0, 1, T, 1]];
  }
  if (shape === 'fence') {
    if (!neighbors) {
      return [
        [0.125, 0, 0.375, 0.375, 1, 0.625],
        [0.625, 0, 0.375, 0.875, 1, 0.625],
        [0, 0.75, 0.4375, 1, 0.9375, 0.5625],
        [0, 0.375, 0.4375, 1, 0.5625, 0.5625],
      ];
    }
    const boxes: Box6[] = [[0.375, 0, 0.375, 0.625, 1, 0.625]];
    if (canFenceConnect(neighbors.xm)) boxes.push([0, 0.75, 0.4375, 0.375, 0.9375, 0.5625], [0, 0.375, 0.4375, 0.375, 0.5625, 0.5625]);
    if (canFenceConnect(neighbors.xp)) boxes.push([0.625, 0.75, 0.4375, 1, 0.9375, 0.5625], [0.625, 0.375, 0.4375, 1, 0.5625, 0.5625]);
    if (canFenceConnect(neighbors.zm)) boxes.push([0.4375, 0.75, 0, 0.5625, 0.9375, 0.375], [0.4375, 0.375, 0, 0.5625, 0.5625, 0.375]);
    if (canFenceConnect(neighbors.zp)) boxes.push([0.4375, 0.75, 0.625, 0.5625, 0.9375, 1], [0.4375, 0.375, 0.625, 0.5625, 0.5625, 1]);
    return boxes;
  }
  if (shape === 'fenceGate') {
    const open = (support?.y ?? 0) > 0;
    const spanZ = Math.abs(support?.x ?? 0) > Math.abs(support?.z ?? 1);
    if (!spanZ) {
      const posts: Box6[] = [[0, 0.3125, 0.4375, 0.125, 1, 0.5625], [0.875, 0.3125, 0.4375, 1, 1, 0.5625]];
      if (!open) posts.push([0.125, 0.375, 0.4375, 0.875, 0.9375, 0.5625]);
      else posts.push([0, 0.375, 0.5625, 0.125, 0.9375, 1], [0.875, 0.375, 0.5625, 1, 0.9375, 1]);
      return posts;
    }
    const posts: Box6[] = [[0.4375, 0.3125, 0, 0.5625, 1, 0.125], [0.4375, 0.3125, 0.875, 0.5625, 1, 1]];
    if (!open) posts.push([0.4375, 0.375, 0.125, 0.5625, 0.9375, 0.875]);
    else posts.push([0.5625, 0.375, 0, 1, 0.9375, 0.125], [0.5625, 0.375, 0.875, 1, 0.9375, 1]);
    return posts;
  }
  if (shape === 'ladder') {
    const sx = support?.x ?? 0, sz = support?.z ?? (sx ? 0 : -1), T = 0.09375;
    if (Math.abs(sx) > Math.abs(sz)) return [sx > 0 ? [1 - T, 0, 0, 1, 1, 1] : [0, 0, 0, T, 1, 1]];
    return [sz > 0 ? [0, 0, 1 - T, 1, 1, 1] : [0, 0, 0, 1, 1, T]];
  }
  return [block.bounds];
}

export function shapeCollisionBoxes(block: BlockDefinition, support?: Vec3, neighbors?: NeighborCross): Box6[] {
  const shape = block.shape;
  if (!block.collidable || shape === 'ladder') return [];
  if (shape === 'fence') {
    const boxes: Box6[] = [[0.375, 0, 0.375, 0.625, 1.5, 0.625]];
    if (neighbors) {
      if (canFenceConnect(neighbors.xm)) boxes.push([0, 0, 0.375, 0.375, 1.5, 0.625]);
      if (canFenceConnect(neighbors.xp)) boxes.push([0.625, 0, 0.375, 1, 1.5, 0.625]);
      if (canFenceConnect(neighbors.zm)) boxes.push([0.375, 0, 0, 0.625, 1.5, 0.375]);
      if (canFenceConnect(neighbors.zp)) boxes.push([0.375, 0, 0.625, 0.625, 1.5, 1]);
    }
    return boxes;
  }
  if (shape === 'fenceGate') {
    if ((support?.y ?? 0) > 0) return [];
    const spanZ = Math.abs(support?.x ?? 0) > Math.abs(support?.z ?? 1);
    return spanZ ? [[0.375, 0, 0, 0.625, 1.5, 1]] : [[0, 0, 0.375, 1, 1.5, 0.625]];
  }
  return shapeVisualBoxes(block, support, neighbors);
}

export function boxToQuads(box: Box6, fullFaceUV = false): ShapeQuad[] {
  const lo = [box[0], box[1], box[2]], hi = [box[3], box[4], box[5]];
  const faces: Face[] = ['right', 'left', 'top', 'bottom', 'front', 'back'];
  const quads: ShapeQuad[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [1, -1]) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3, p = [...lo];
      p[axis] = sign > 0 ? hi[axis] : lo[axis];
      const points = [p, p.slice(), p.slice(), p.slice()];
      points[1][a] = hi[a];
      points[2][a] = hi[a];
      points[2][b] = hi[b];
      points[3][b] = hi[b];
      const normal = [0, 0, 0];
      normal[axis] = sign;
      const face = faces[axis * 2 + (sign > 0 ? 0 : 1)];
      let u0 = axis === 0 ? lo[2] : lo[0];
      let u1 = axis === 0 ? hi[2] : hi[0];
      let v0 = axis === 1 ? lo[2] : lo[1];
      let v1 = axis === 1 ? hi[2] : hi[1];
      if (fullFaceUV) { u0 = 0; u1 = 1; v0 = 0; v1 = 1; }
      let uv: number[][];
      if (axis === 0) {
        // a = Y (v), b = Z (u)
        uv = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
      } else if (axis === 1) {
        // a = Z (v), b = X (u)
        uv = [[u0, v0], [u0, v1], [u1, v1], [u1, v0]];
      } else {
        // a = X (u), b = Y (v)
        uv = [[u0, v0], [u1, v0], [u1, v1], [u0, v1]];
      }
      if (sign < 0) {
        points.reverse();
        uv = uv.slice().reverse();
      }
      quads.push({ points, normal, uv, face });
    }
  }
  return quads;
}

export function architecturalQuads(block: BlockDefinition, support?: Vec3, neighbors?: NeighborCross): ShapeQuad[] {
  const boxes = shapeVisualBoxes(block, support, neighbors);
  if (block.shape === 'ladder') {
    const box = boxes[0];
    const sx = support?.x ?? 0, sz = support?.z ?? (sx ? 0 : -1);
    const all = boxToQuads(box, true);
    // Keep front & back faces of the ladder rung sheet for crisp double-sided visibility
    if (Math.abs(sx) > Math.abs(sz)) return all.filter(q => Math.abs(q.normal[0]) > 0.5);
    return all.filter(q => Math.abs(q.normal[2]) > 0.5);
  }
  const isThinTexturedPanel=block.shape==='doorBottom'||block.shape==='doorTop'||block.shape==='trapdoor';
  const out:ShapeQuad[]=[];
  for(const box of boxes){
    if(!isThinTexturedPanel){out.push(...boxToQuads(box));continue;}
    const thinAxis=box[3]-box[0]<box[5]-box[2]?0:box[5]-box[2]<box[3]-box[0]?2:1;
    const partial=boxToQuads(box),full=boxToQuads(box,true);
    for(let i=0;i<partial.length;i++)out.push(Math.abs(partial[i].normal[thinAxis])>.5?full[i]:partial[i]);
  }
  return out;
}

export function posedBounds(block: BlockDefinition, support?: Vec3, neighbors?: NeighborCross): BlockDefinition['bounds'] {
  if (block.shape === 'torch' && support && support.y === 0) {
    const [x0, y0, z0, x1, y1, z1] = block.bounds, result = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const x of [x0, x1]) for (const y of [y0, y1]) for (const z of [z0, z1]) {
      const p = posePoint(block, [x, y, z], support);
      for (let a = 0; a < 3; a++) { result[a] = Math.min(result[a], p[a]); result[a + 3] = Math.max(result[a + 3], p[a]); }
    }
    return result as BlockDefinition['bounds'];
  }
  if (isArchitecturalShape(block.shape)) {
    const boxes = shapeVisualBoxes(block, support, neighbors);
    const res: Box6 = [Infinity, Infinity, Infinity, -Infinity, -Infinity, -Infinity];
    for (const b of boxes) {
      res[0] = Math.min(res[0], b[0]); res[1] = Math.min(res[1], b[1]); res[2] = Math.min(res[2], b[2]);
      res[3] = Math.max(res[3], b[3]); res[4] = Math.max(res[4], b[4]); res[5] = Math.max(res[5], b[5]);
    }
    return res;
  }
  return block.bounds;
}
