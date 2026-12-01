import { B, BLOCK_BY_ID } from '../blocks/registry';
import { isArchitecturalShape, shapeVisualBoxes } from '../blocks/shapes';
import type { Vec3 } from '../utils/math';
import type { BlockQuery, AABB } from '../physics/collision';
import { blockBox } from '../physics/collision';

export interface VoxelHit { x: number; y: number; z: number; id: number; normal: Vec3; distance: number; point: Vec3; bounds?: AABB }

function rayBoxHit(origin: Vec3, direction: Vec3, box: AABB, reach: number, defaultNormal: Vec3): { distance: number; normal: Vec3 } | null {
  let near = 0, far = reach, face = { ...defaultNormal };
  for (const axis of ['x', 'y', 'z'] as const) {
    if (direction[axis] === 0) {
      if (origin[axis] < box.min[axis] || origin[axis] > box.max[axis]) return null;
      continue;
    }
    const a = (box.min[axis] - origin[axis]) / direction[axis];
    const b = (box.max[axis] - origin[axis]) / direction[axis];
    const enter = Math.min(a, b);
    if (enter > near) {
      near = enter;
      face = { x: 0, y: 0, z: 0 };
      face[axis] = -Math.sign(direction[axis]);
    }
    far = Math.min(far, Math.max(a, b));
  }
  return near <= far && far >= 0 && near <= reach ? { distance: near, normal: face } : null;
}

/** Amanatides-Woo grid traversal: cost is proportional to reach, not world size. */
export function voxelRaycast(world: BlockQuery, origin: Vec3, direction: Vec3, reach: number, includeFluids = false): VoxelHit | null {
  let x = Math.floor(origin.x), y = Math.floor(origin.y), z = Math.floor(origin.z), distance = 0;
  const sx = Math.sign(direction.x), sy = Math.sign(direction.y), sz = Math.sign(direction.z);
  const dx = direction.x === 0 ? Infinity : Math.abs(1 / direction.x);
  const dy = direction.y === 0 ? Infinity : Math.abs(1 / direction.y);
  const dz = direction.z === 0 ? Infinity : Math.abs(1 / direction.z);
  let tx = direction.x === 0 ? Infinity : ((direction.x > 0 ? x + 1 : x) - origin.x) / direction.x;
  let ty = direction.y === 0 ? Infinity : ((direction.y > 0 ? y + 1 : y) - origin.y) / direction.y;
  let tz = direction.z === 0 ? Infinity : ((direction.z > 0 ? z + 1 : z) - origin.z) / direction.z;
  let normal: Vec3 = { x: 0, y: 0, z: 0 };
  while (distance <= reach) {
    const id = world.getBlock(x, y, z);
    if (id && (includeFluids || (id !== B.water && id !== B.lava)) && BLOCK_BY_ID.has(id)) {
      const def = BLOCK_BY_ID.get(id)!;
      if (def.shape === 'cube') {
        const point = { x: origin.x + direction.x * distance, y: origin.y + direction.y * distance, z: origin.z + direction.z * distance };
        return { x, y, z, id, normal, distance, point };
      }
      const sup = world.supportAt?.(x, y, z);
      if (isArchitecturalShape(def.shape)) {
        const neighbors = def.shape === 'fence' ? {
          xm: world.getBlock(x - 1, y, z), xp: world.getBlock(x + 1, y, z),
          zm: world.getBlock(x, y, z - 1), zp: world.getBlock(x, y, z + 1),
        } : undefined;
        const subBoxes = shapeVisualBoxes(def, sup, neighbors);
        let best: { distance: number; normal: Vec3 } | null = null;
        for (const sb of subBoxes) {
          const aabb: AABB = { min: { x: x + sb[0], y: y + sb[1], z: z + sb[2] }, max: { x: x + sb[3], y: y + sb[4], z: z + sb[5] } };
          const hit = rayBoxHit(origin, direction, aabb, reach, normal);
          if (hit && (!best || hit.distance < best.distance)) best = hit;
        }
        if (best) {
          const point = { x: origin.x + direction.x * best.distance, y: origin.y + direction.y * best.distance, z: origin.z + direction.z * best.distance };
          return { x, y, z, id, normal: best.normal, distance: best.distance, point, bounds: blockBox(id, x, y, z, sup, world) };
        }
      } else {
        const box = blockBox(id, x, y, z, sup, world);
        const hit = rayBoxHit(origin, direction, box, reach, normal);
        if (hit) {
          const point = { x: origin.x + direction.x * hit.distance, y: origin.y + direction.y * hit.distance, z: origin.z + direction.z * hit.distance };
          return { x, y, z, id, normal: hit.normal, distance: hit.distance, point, bounds: box };
        }
      }
    }
    if (tx <= ty && tx <= tz) { x += sx; distance = tx; tx += dx; normal = { x: -sx, y: 0, z: 0 }; }
    else if (ty <= tz) { y += sy; distance = ty; ty += dy; normal = { x: 0, y: -sy, z: 0 }; }
    else { z += sz; distance = tz; tz += dz; normal = { x: 0, y: 0, z: -sz }; }
  }
  return null;
}
