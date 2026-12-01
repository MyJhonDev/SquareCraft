import * as THREE from 'three';
import { B, BLOCK_BY_ID } from '../blocks/registry';
import type { MobSystem } from './mobs';
import { mobBox, rayAABB } from './mobs';
import type { Player } from '../player/player';
import type { Vec3 } from '../utils/math';
import type { VoxelWorld } from '../world/world';
import { voxelRaycast } from '../world/raycast';

export interface ArrowProjectile {
  position: Vec3;
  velocity: Vec3;
  owner: 'player' | 'mob';
  damage: number;
  stuck: boolean;
  age: number;
  mesh?: THREE.Group;
}

function buildArrowGeometry(): THREE.BufferGeometry {
  const p1 = new THREE.PlaneGeometry(0.55, 0.16);
  const p2 = new THREE.PlaneGeometry(0.55, 0.16);
  p2.rotateX(Math.PI / 2);
  // UV crop to top shaft row (0..16, 0..5) of 32x32 arrow.png
  for (const g of [p1, p2]) {
    const uv = g.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, uv.getX(i) * (16 / 32), 1 - (1 - uv.getY(i)) * (5 / 32));
    }
  }
  const merged = new THREE.BufferGeometry();
  const posA = p1.getAttribute('position').array as Float32Array;
  const posB = p2.getAttribute('position').array as Float32Array;
  const uvA = p1.getAttribute('uv').array as Float32Array;
  const uvB = p2.getAttribute('uv').array as Float32Array;
  const idxA = p1.getIndex()!.array;
  const idxB = p2.getIndex()!.array;
  const pos = new Float32Array(posA.length + posB.length);
  pos.set(posA, 0); pos.set(posB, posA.length);
  const uv = new Float32Array(uvA.length + uvB.length);
  uv.set(uvA, 0); uv.set(uvB, uvA.length);
  const idx = new Uint16Array(idxA.length + idxB.length);
  idx.set(idxA, 0);
  for (let i = 0; i < idxB.length; i++) idx[idxA.length + i] = idxB[i] + 4;
  merged.setAttribute('position', new THREE.BufferAttribute(pos, 3));
  merged.setAttribute('uv', new THREE.BufferAttribute(uv, 2));
  merged.setIndex(new THREE.BufferAttribute(idx, 1));
  merged.computeVertexNormals();
  p1.dispose(); p2.dispose();
  return merged;
}

export class ProjectileSystem {
  readonly arrows: ArrowProjectile[] = [];
  private material: THREE.MeshStandardMaterial | null = null;
  private geometry: THREE.BufferGeometry | null = null;
  private texture: THREE.Texture | null = null;

  onHitMob: (mobId: string, damage: number, origin: Vec3) => void = () => {};
  onHitPlayer: (damage: number, origin: Vec3, velocity: Vec3) => boolean = () => false; // return true if blocked by shield
  onStickBlock: (position: Vec3) => void = () => {};
  onPickupArrow: () => boolean = () => false;

  constructor(private readonly scene: THREE.Scene | null = null) {}

  async load(): Promise<void> {
    if (!this.scene) return;
    const base = import.meta.env.BASE_URL ?? '/';
    const loader = new THREE.TextureLoader();
    this.texture = await loader.loadAsync(`${base}assets/original/textures/entity/projectiles/arrow.png`);
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.texture.magFilter = THREE.NearestFilter;
    this.texture.minFilter = THREE.NearestFilter;
    this.texture.generateMipmaps = false;
    this.geometry = buildArrowGeometry();
    this.material = new THREE.MeshStandardMaterial({
      map: this.texture,
      alphaTest: 0.35,
      side: THREE.DoubleSide,
      roughness: 0.85,
    });
  }

  spawn(origin: Vec3, velocity: Vec3, owner: 'player' | 'mob', damage = 6): ArrowProjectile {
    let group: THREE.Group | undefined;
    if (this.scene && this.geometry && this.material) {
      group = new THREE.Group();
      const mesh = new THREE.Mesh(this.geometry, this.material);
      mesh.rotation.y = Math.PI / 2;
      group.add(mesh);
      group.position.set(origin.x, origin.y, origin.z);
      this.orientGroup(group, velocity);
      this.scene.add(group);
    }
    const arrow: ArrowProjectile = {
      position: { ...origin },
      velocity: { ...velocity },
      owner,
      damage,
      stuck: false,
      age: 0,
      mesh: group,
    };
    this.arrows.push(arrow);
    return arrow;
  }

  private orientGroup(group: THREE.Group, v: Vec3): void {
    const horiz = Math.hypot(v.x, v.z);
    if (horiz < 1e-4 && Math.abs(v.y) < 1e-4) return;
    group.rotation.order = 'YXZ';
    group.rotation.y = Math.atan2(v.x, v.z);
    group.rotation.x = -Math.atan2(v.y, horiz);
  }

  update(dt: number, world: VoxelWorld, mobs: MobSystem, player: Player): void {
    for (let i = this.arrows.length - 1; i >= 0; i--) {
      const a = this.arrows[i];
      a.age += dt;
      if (a.age > 35) {
        this.removeAt(i);
        continue;
      }

      if (a.stuck) {
        // Player can pick up their own stuck arrows by walking over them
        if (a.owner === 'player' && a.age > 0.35) {
          const dist = Math.hypot(a.position.x - player.position.x, a.position.y - (player.position.y + 0.9), a.position.z - player.position.z);
          if (dist < 1.35 && this.onPickupArrow()) {
            this.removeAt(i);
            continue;
          }
        }
        // Drop if supporting block broke
        if (!BLOCK_BY_ID.get(world.getBlock(Math.floor(a.position.x), Math.floor(a.position.y), Math.floor(a.position.z)))?.collidable &&
            !BLOCK_BY_ID.get(world.getBlock(Math.floor(a.position.x + a.velocity.x * 0.05), Math.floor(a.position.y + a.velocity.y * 0.05), Math.floor(a.position.z + a.velocity.z * 0.05)))?.collidable) {
          a.stuck = false;
          a.velocity = { x: 0, y: -0.5, z: 0 };
        }
        continue;
      }

      const inWater = world.getBlock(Math.floor(a.position.x), Math.floor(a.position.y), Math.floor(a.position.z)) === B.water;
      const drag = inWater ? 0.42 : 0.99;
      a.velocity.x *= Math.pow(drag, dt * 20);
      a.velocity.z *= Math.pow(drag, dt * 20);
      a.velocity.y = (a.velocity.y - 20 * dt) * Math.pow(drag, dt * 20);

      const stepLen = Math.hypot(a.velocity.x, a.velocity.y, a.velocity.z) * dt;
      if (stepLen > 1e-5) {
        const dir = {
          x: (a.velocity.x * dt) / stepLen,
          y: (a.velocity.y * dt) / stepLen,
          z: (a.velocity.z * dt) / stepLen,
        };

        // Check mob hit
        if (a.owner === 'player') {
          const mobHit = mobs.raycast(a.position, dir, stepLen + 0.25);
          if (mobHit) {
            this.onHitMob(mobHit.id, a.damage, a.position);
            this.removeAt(i);
            continue;
          }
        } else {
          // Mob arrow hitting player
          const pBox = player.box;
          const pDist = rayAABB(a.position, dir, pBox, stepLen + 0.25);
          if (pDist !== null) {
            const blocked = this.onHitPlayer(a.damage, a.position, a.velocity);
            if (blocked) {
              // Bounce arrow off shield!
              a.velocity.x *= -0.35;
              a.velocity.z *= -0.35;
              a.velocity.y = 2.2;
              a.owner = 'player';
            } else {
              this.removeAt(i);
              continue;
            }
          }
        }

        // Check voxel collision
        const blockHit = voxelRaycast(world, a.position, dir, stepLen + 0.06);
        if (blockHit && BLOCK_BY_ID.get(blockHit.id)?.collidable) {
          a.position = { ...blockHit.point };
          a.stuck = true;
          if (a.mesh) a.mesh.position.set(a.position.x, a.position.y, a.position.z);
          this.onStickBlock(a.position);
          // Ignited/impact on TNT? Keep normal unless flaming, clean stick!
          continue;
        }
      }

      a.position.x += a.velocity.x * dt;
      a.position.y += a.velocity.y * dt;
      a.position.z += a.velocity.z * dt;
      if (a.mesh) {
        a.mesh.position.set(a.position.x, a.position.y, a.position.z);
        this.orientGroup(a.mesh, a.velocity);
      }
    }
  }

  private removeAt(index: number): void {
    const [removed] = this.arrows.splice(index, 1);
    if (removed?.mesh && this.scene) this.scene.remove(removed.mesh);
  }

  clear(): void {
    while (this.arrows.length) this.removeAt(this.arrows.length - 1);
  }

  dispose(): void {
    this.clear();
    this.geometry?.dispose();
    this.material?.dispose();
    this.texture?.dispose();
  }
}
