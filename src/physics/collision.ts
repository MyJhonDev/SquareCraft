import { isCollidable, BLOCK_BY_ID } from '../blocks/registry';
import { isArchitecturalShape, posedBounds, shapeCollisionBoxes, type NeighborCross } from '../blocks/shapes';
import { PLAYER_HEIGHT, PLAYER_WIDTH } from '../core/constants';
import type { Vec3 } from '../utils/math';

export interface BlockQuery {
  getBlock(x: number, y: number, z: number): number;
  dimension?:'overworld'|'nether';
  getFluidSurface?(x: number, y: number, z: number): number;
  getFluidFlow?(x: number, y: number, z: number): Vec3;
  supportAt?(x: number, y: number, z: number): Vec3;
}
export interface AABB { min: Vec3; max: Vec3 }
const EPS = 0.00001;

export function playerBox(p: Vec3, height = PLAYER_HEIGHT): AABB {
  return {
    min: { x: p.x - PLAYER_WIDTH / 2, y: p.y, z: p.z - PLAYER_WIDTH / 2 },
    max: { x: p.x + PLAYER_WIDTH / 2, y: p.y + height, z: p.z + PLAYER_WIDTH / 2 },
  };
}

function queryNeighbors(world: BlockQuery | undefined, x: number, y: number, z: number): NeighborCross | undefined {
  if (!world) return undefined;
  return {
    xm: world.getBlock(x - 1, y, z),
    xp: world.getBlock(x + 1, y, z),
    zm: world.getBlock(x, y, z - 1),
    zp: world.getBlock(x, y, z + 1),
  };
}

export function blockBox(id: number, x: number, y: number, z: number, support?: Vec3, world?: BlockQuery): AABB {
  const block = BLOCK_BY_ID.get(id);
  const neighbors = block?.shape === 'fence' ? queryNeighbors(world, x, y, z) : undefined;
  const b = block ? posedBounds(block, support, neighbors) : [0, 0, 0, 1, 1, 1];
  return { min: { x: x + b[0], y: y + b[1], z: z + b[2] }, max: { x: x + b[3], y: y + b[4], z: z + b[5] } };
}

export function blockBoxes(id: number, x: number, y: number, z: number, support?: Vec3, world?: BlockQuery, forCollision = true): AABB[] {
  const block = BLOCK_BY_ID.get(id);
  if (!block) return [{ min: { x, y, z }, max: { x: x + 1, y: y + 1, z: z + 1 } }];
  if (isArchitecturalShape(block.shape)) {
    const neighbors = block.shape === 'fence' ? queryNeighbors(world, x, y, z) : undefined;
    const raw = forCollision ? shapeCollisionBoxes(block, support, neighbors) : [posedBounds(block, support, neighbors)];
    return raw.map(b => ({ min: { x: x + b[0], y: y + b[1], z: z + b[2] }, max: { x: x + b[3], y: y + b[4], z: z + b[5] } }));
  }
  return [blockBox(id, x, y, z, support, world)];
}

export function boxesIntersect(a: AABB, b: AABB): boolean {
  return a.min.x < b.max.x - EPS && a.max.x > b.min.x + EPS && a.min.y < b.max.y - EPS && a.max.y > b.min.y + EPS && a.min.z < b.max.z - EPS && a.max.z > b.min.z + EPS;
}

export function boxIntersectsBlock(box: AABB, x: number, y: number, z: number): boolean {
  return box.min.x < x + 1 - EPS && box.max.x > x + EPS && box.min.y < y + 1 - EPS && box.max.y > y + EPS && box.min.z < z + 1 - EPS && box.max.z > z + EPS;
}

export function intersectsWorld(world: BlockQuery, box: AABB): boolean {
  // Include y-1 so 1.5m tall fences below feet are tested!
  for (let y = Math.floor(box.min.y - 0.55 + EPS); y <= Math.floor(box.max.y - EPS); y++) {
    for (let z = Math.floor(box.min.z + EPS); z <= Math.floor(box.max.z - EPS); z++) {
      for (let x = Math.floor(box.min.x + EPS); x <= Math.floor(box.max.x - EPS); x++) {
        const id = world.getBlock(x, y, z);
        if (!isCollidable(id)) continue;
        const sup = world.supportAt?.(x, y, z);
        for (const sub of blockBoxes(id, x, y, z, sup, world, true)) {
          if (boxesIntersect(box, sub)) return true;
        }
      }
    }
  }
  return false;
}

/** Axis clipping against the voxel grid, supporting multi-box stairs, slabs, fences and openable doors. */
export function moveAxis(world: BlockQuery, p: Vec3, axis: 'x' | 'y' | 'z', distance: number, height = PLAYER_HEIGHT): boolean {
  if (!distance) return false;
  const allowed = clipBoxAxis(world, playerBox(p, height), axis, distance);
  p[axis] += allowed;
  return Math.abs(allowed - distance) > EPS;
}

/** The same swept grid collision is used by smaller bodies such as dropped items. */
export function clipBoxAxis(world: BlockQuery, box: AABB, axis: 'x' | 'y' | 'z', distance: number): number {
  if (!distance) return 0;
  let allowed = distance;
  const min = { ...box.min }, max = { ...box.max };
  if (distance > 0) max[axis] += distance; else min[axis] += distance;
  const other = (['x', 'y', 'z'] as const).filter(a => a !== axis);
  for (let y = Math.floor(min.y - 0.55 + EPS); y <= Math.floor(max.y - EPS); y++) {
    for (let z = Math.floor(min.z + EPS); z <= Math.floor(max.z - EPS); z++) {
      for (let x = Math.floor(min.x + EPS); x <= Math.floor(max.x - EPS); x++) {
        const id = world.getBlock(x, y, z);
        if (!isCollidable(id)) continue;
        const sup = world.supportAt?.(x, y, z);
        for (const { min: bmin, max: bmax } of blockBoxes(id, x, y, z, sup, world, true)) {
          if (other.some(a => box.max[a] <= bmin[a] + EPS || box.min[a] >= bmax[a] - EPS)) continue;
          if (distance > 0 && box.max[axis] <= bmin[axis] + EPS) allowed = Math.min(allowed, Math.max(0, bmin[axis] - box.max[axis] - EPS));
          if (distance < 0 && box.min[axis] >= bmax[axis] - EPS) allowed = Math.max(allowed, Math.min(0, bmax[axis] - box.min[axis] + EPS));
        }
      }
    }
  }
  return allowed;
}
