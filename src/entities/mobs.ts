import { B, BLOCK_BY_ID,isWaterId } from '../blocks/registry';
import { SEA_LEVEL,WORLD_HEIGHT } from '../core/constants';
import { blockBoxes, clipBoxAxis, intersectsWorld, type AABB } from '../physics/collision';
import type { Player } from '../player/player';
import type { MobRenderer } from '../rendering/mob-renderer';
import { structureAnchors, villageIsViable, villageResidentSpots, type VillageResidentSpot } from '../terrain/structures';
import { clamp, hash3, seedHash, type Vec3 } from '../utils/math';
import type { VoxelWorld } from '../world/world';
import type { MobHit, MobIntent, MobKind, MobRenderState, MobSave, MobState } from './mob-types';

interface MobBody { radius: number; height: number; health: number; speed: number; view: number; hostile?: boolean; aquatic?: boolean }
interface RuntimeMob extends MobState {
  intent: MobIntent; grounded: boolean; decision: number; targetYaw: number;
  flee: number; hurt: number; attack: number; attackCooldown: number;
  walked: number; stepAt: number; fuse: number; hissed: boolean; grazeClock: number;
  waterEscapeYaw:number|null;waterEscapeCooldown:number;
}

const BODY: Record<MobKind, MobBody> = {
  sheep:    { radius: 0.44, height: 1.3,  health: 8,  speed: 1.75, view: 12 },
  cow:      { radius: 0.45, height: 1.4,  health: 10, speed: 1.65, view: 12 },
  pig:      { radius: 0.42, height: 0.95, health: 10, speed: 1.85, view: 12 },
  chicken:  { radius: 0.28, height: 0.72, health: 4,  speed: 1.9,  view: 10 },
  zombie:   { radius: 0.35, height: 1.9,  health: 20, speed: 2.35, view: 19, hostile: true },
  creeper:  { radius: 0.34, height: 1.7,  health: 20, speed: 2.25, view: 17, hostile: true },
  skeleton: { radius: 0.34, height: 1.95, health: 20, speed: 2.25, view: 18, hostile: true },
  villager: { radius: 0.35, height: 1.9,  health: 20, speed: 1.85, view: 14 },
  cod:      { radius: 0.25, height: 0.38, health: 3,  speed: 2.1,  view: 10, aquatic: true },
  squid:    { radius: 0.4,  height: 0.95, health: 10, speed: 1.6,  view: 12, aquatic: true },
};

const VILLAGE_FLOORS = new Set<number>([
  B.grass, B.dirt, B.gravel, B.cobble, B.stoneBricks, B.mossyCobble, B.mossyStoneBricks, B.crackedStoneBricks, B.chiseledStoneBricks,
  B.sand, B.sandstone, B.snow, B.moss, B.oakPlanks, B.birchPlanks, B.sprucePlanks, B.cherryPlanks, B.bricks, B.terracotta,
  B.whiteWool, B.redWool, B.yellowWool, B.blueWool, B.farmland, B.farmlandMoist,
]);
const SPOT_OFFSETS: readonly [number, number][] = [[0, 0], [1, 0], [-1, 0], [0, 1], [0, -1], [1, 1], [-1, 1], [1, -1], [-1, -1], [2, 0], [-2, 0], [0, 2], [0, -2]];
const MAX_AMBIENT_MOBS = 48;
const MAX_ENTITIES = 104;

export function mobBox(kind: MobKind, p: Vec3): AABB {
  const b = BODY[kind];
  return { min: { x: p.x - b.radius, y: p.y, z: p.z - b.radius }, max: { x: p.x + b.radius, y: p.y + b.height, z: p.z + b.radius } };
}

export function rayAABB(origin: Vec3, direction: Vec3, box: AABB, maxDistance: number): number | null {
  let near = 0, far = maxDistance;
  for (const axis of ['x', 'y', 'z'] as const) {
    const o = origin[axis], d = direction[axis], min = box.min[axis], max = box.max[axis];
    if (Math.abs(d) < 1e-8) { if (o < min || o > max) return null; continue; }
    let t1 = (min - o) / d, t2 = (max - o) / d;
    if (t1 > t2) [t1, t2] = [t2, t1];
    near = Math.max(near, t1); far = Math.min(far, t2);
    if (near > far) return null;
  }
  return near <= maxDistance ? near : null;
}

/** Place cod near the surface and squid several blocks down in deeper columns. */
export function aquaticSpawnY(sample:(y:number)=>number,kind:'cod'|'squid',depthRoll=.5):number|null{
  const roll=clamp(depthRoll,0,1);
  let top=-1;
  for(let y=SEA_LEVEL+5;y>=4;y--)if(isWaterId(sample(y))&&!isWaterId(sample(y+1))){top=y;break;}
  if(top<0)return null;
  let bottom=top;
  while(bottom>3&&isWaterId(sample(bottom-1)))bottom--;
  const depth=top-bottom+1;
  if(depth<2)return null;
  if(kind==='cod')return top-.4;
  if(depth<6)return null;
  return bottom+.35+roll*Math.min(4,depth-6);
}

/** Authoritative simulation for passive, aquatic, and hostile mobs. */
export class MobSystem {
  private readonly entities = new Map<string, RuntimeMob>();
  private readonly spawned = new Set<string>();
  private readonly defeated = new Set<string>();
  private readonly villageViability = new Map<string, boolean>();
  private readonly seed: number;
  private spawnClock = 0.25;
  private nextId = 1;
  private time = 0;

  onDeath: (kind: MobKind, position: Vec3, state: MobState) => void = () => {};
  onStep: (blockId: number, position: Vec3) => void = () => {};
  onHurtPlayer: (amount: number, source: Vec3, kind: MobKind) => void = () => {};
  onCreeperHiss: (position: Vec3) => void = () => {};
  onCreeperExplode: (position: Vec3, radius: number) => void = () => {};
  onSkeletonShoot: (origin: Vec3, velocity: Vec3) => void = () => {};
  onDropItem: (itemId: number, position: Vec3) => void = () => {};

  constructor(private readonly world: VoxelWorld, private readonly renderer: MobRenderer, saved?: MobSave) {
    this.seed = seedHash(`${world.seed}:mobs`);
    for (const key of saved?.defeated ?? []) this.defeated.add(key);
    for (const mob of saved?.entities ?? []) this.restore(mob);
  }

  private restore(mob: MobState): void {
    const idNumber = Number(mob.id.replace(/\D+/g, ''));
    if (Number.isFinite(idNumber)) this.nextId = Math.max(this.nextId, idNumber + 1);
    const body = BODY[mob.kind] ?? BODY.sheep;
    this.spawned.add(mob.spawnKey);
    this.entities.set(mob.id, {
      ...mob,
      position: { ...mob.position },
      velocity: { ...mob.velocity },
      home: mob.home ? { ...mob.home } : undefined,
      health: clamp(mob.health, 1, body.health),
      intent: body.aquatic ? 'swim' : 'idle',
      grounded: false,
      decision: 0.4,
      targetYaw: mob.yaw,
      flee: 0,
      hurt: 0,
      attack: 0,
      attackCooldown: 0,
      walked: 0,
      stepAt: 1.5,
      fuse: 0,
      hissed: false,
      grazeClock: 8 + Math.random() * 14,
      waterEscapeYaw:null,
      waterEscapeCooldown:0,
    });
  }

  get(id: string): MobState | undefined {
    return this.entities.get(id);
  }

  shear(id: string): Vec3 | null {
    const mob = this.entities.get(id);
    if (!mob || mob.kind !== 'sheep' || mob.sheared) return null;
    mob.sheared = true;
    mob.grazeClock = 12 + Math.random() * 16;
    return { x: mob.position.x, y: mob.position.y + 0.65, z: mob.position.z };
  }

  private ambientCount(): number {
    let n = 0;
    for (const mob of this.entities.values()) if (mob.kind !== 'villager') n++;
    return n;
  }

  private evictDistantAmbient(anchor: Vec3): boolean {
    let victim: RuntimeMob | undefined, best = -1;
    for (const mob of this.entities.values()) {
      if (mob.kind === 'villager') continue;
      const d = Math.hypot(mob.position.x - anchor.x, mob.position.z - anchor.z);
      if (d > best) { best = d; victim = mob; }
    }
    if (!victim) return false;
    this.entities.delete(victim.id); this.spawned.delete(victim.spawnKey); return true;
  }

  private canStand(kind: MobKind, p: Vec3): boolean {
    if (!this.world.isLoaded(Math.floor(p.x), Math.floor(p.z))) return false;
    if (BODY[kind].aquatic) {
      return isWaterId(this.world.getBlock(Math.floor(p.x), Math.floor(p.y + 0.2), Math.floor(p.z)));
    }
    const floor = BLOCK_BY_ID.get(this.world.getBlock(Math.floor(p.x), Math.floor(p.y - 0.1), Math.floor(p.z)));
    if (!floor?.collidable || floor.fluid || intersectsWorld(this.world, mobBox(kind, p))) return false;
    for (let y = 0; y < Math.ceil(BODY[kind].height); y++) {
      const id = this.world.getBlock(Math.floor(p.x), Math.floor(p.y + y), Math.floor(p.z));
      if (id === B.water || id === B.lava || id === B.cactus || id === B.fire) return false;
    }
    return true;
  }

  private surfaceY(x: number, z: number): number | null {
    if (!this.world.isLoaded(x, z)) return null;
    for (let y = WORLD_HEIGHT - 3; y >= 2; y--) {
      const below = BLOCK_BY_ID.get(this.world.getBlock(x, y, z));
      if (!below?.collidable || below.fluid) continue;
      const feet = this.world.getBlock(x, y + 1, z), head = this.world.getBlock(x, y + 2, z);
      if (feet === B.water || feet === B.lava || head === B.water || head === B.lava) return null;
      if (!BLOCK_BY_ID.get(feet)?.collidable && !BLOCK_BY_ID.get(head)?.collidable) return y + 1.01;
      return null;
    }
    return null;
  }

  private groundFloorY(x: number, z: number, naturalHeight: number): number | null {
    if (!this.world.isLoaded(x, z)) return null;
    const minY = Math.max(2, naturalHeight - 4), maxY = Math.min(WORLD_HEIGHT - 4, naturalHeight + 4);
    for (let y = minY; y <= maxY; y++) {
      const below = BLOCK_BY_ID.get(this.world.getBlock(x, y, z));
      if (!below?.collidable || below.fluid || below.id === B.oakLeaves || below.id === B.birchLeaves || below.id === B.spruceLeaves || below.id === B.cherryLeaves) continue;
      const feet = this.world.getBlock(x, y + 1, z), head = this.world.getBlock(x, y + 2, z);
      if (feet === B.water || feet === B.lava || head === B.water || head === B.lava) continue;
      if (!BLOCK_BY_ID.get(feet)?.collidable && !BLOCK_BY_ID.get(head)?.collidable) return y + 1.01;
    }
    return this.surfaceY(x, z);
  }

  private add(kind: MobKind, spawnKey: string, p: Vec3, home?: Vec3): boolean {
    if (this.spawned.has(spawnKey) || this.defeated.has(spawnKey)) return false;
    if (kind === 'villager') {
      if (this.entities.size >= MAX_ENTITIES && !this.evictDistantAmbient(p)) return false;
    } else if (this.ambientCount() >= MAX_AMBIENT_MOBS || this.entities.size >= MAX_ENTITIES) return false;
    if (!this.canStand(kind, p)) return false;
    for (const other of this.entities.values()) {
      if (Math.hypot(other.position.x - p.x, other.position.z - p.z) < (kind === 'villager' ? 0.95 : 1.35)) return false;
    }
    const id = `mob-${this.nextId++}`, yaw = hash3(Math.floor(p.x), Math.floor(p.y), Math.floor(p.z), this.seed) * Math.PI * 2;
    this.restore({ id, spawnKey, kind, position: p, velocity: { x: 0, y: 0, z: 0 }, yaw, health: BODY[kind].health, age: 0, home });
    return true;
  }

  private viableVillage(x: number, z: number): boolean {
    const key = `${x},${z}`, cached = this.villageViability.get(key); if (cached !== undefined) return cached;
    const viable = villageIsViable(this.world.generator, x, z); this.villageViability.set(key, viable); return viable;
  }

  private villageSpawn(villageX: number, villageZ: number, slot: number, spot?: VillageResidentSpot): Vec3 | null {
    if (spot && this.world.isLoaded(spot.x, spot.z)) {
      for (const [ox, oz] of SPOT_OFFSETS) {
        const x = spot.x + ox, z = spot.z + oz;
        if (!this.world.isLoaded(x, z)) continue;
        const natural = this.world.generator.column(x, z).height;
        const lo = Math.max(1, Math.min(natural, spot.expectedFloorY) - 3);
        const hi = Math.min(WORLD_HEIGHT - 4, Math.max(natural, spot.expectedFloorY) + 4);
        for (let floor = lo; floor <= hi; floor++) {
          if (!VILLAGE_FLOORS.has(this.world.getBlock(x, floor, z))) continue;
          const position = { x: x + 0.5, y: floor + 1.01, z: z + 0.5 };
          if (this.canStand('villager', position)) return position;
        }
      }
    }
    for (let attempt = 0; attempt < 56; attempt++) {
      const sample = slot * 53 + attempt, angle = hash3(villageX, sample, villageZ, this.seed) * Math.PI * 2;
      const radius = 3 + hash3(villageX, sample + 101, villageZ, this.seed) * 24;
      const x = Math.floor(villageX + Math.cos(angle) * radius), z = Math.floor(villageZ + Math.sin(angle) * radius);
      if (!this.world.isLoaded(x, z)) continue;
      const natural = this.world.generator.column(x, z).height;
      for (let floor = Math.max(1, natural - 4); floor <= Math.min(WORLD_HEIGHT - 4, natural + 6); floor++) {
        if (!VILLAGE_FLOORS.has(this.world.getBlock(x, floor, z))) continue;
        const position = { x: x + 0.5, y: floor + 1.01, z: z + 0.5 };
        if (this.canStand('villager', position)) return position;
      }
    }
    return null;
  }

  private waterSpawnY(x:number,z:number,kind:'cod'|'squid',depthRoll:number):number|null{
    if(!this.world.isLoaded(x,z))return null;
    return aquaticSpawnY(y=>this.world.getBlock(x,y,z),kind,depthRoll);
  }

  private spawn(player: Player, dayTime: number): void {
    if (this.world.dimension !== 'overworld') return;
    const night = dayTime < 0.23 || dayTime > 0.77, chunks = [...this.world.chunks.values()];
    const villages = new Map<string, ReturnType<typeof structureAnchors>[number]>();
    for (const chunk of chunks) {
      const center = { x: chunk.cx * 16 + 8, z: chunk.cz * 16 + 8 };
      if (Math.hypot(center.x - player.position.x, center.z - player.position.z) > 84) continue;
      for (const village of structureAnchors(this.world.generator, chunk.cx * 16, chunk.cz * 16, 16)) {
        if (village.kind === 'village' && this.viableVillage(village.x, village.z)) villages.set(village.id, village);
      }
    }
    for (const village of villages.values()) {
      const spots = villageResidentSpots(this.world.generator, village.x, village.z);
      for (let slot = 0; slot < spots.length; slot++) {
        const key = `villager:${village.x}:${village.z}:${slot}`;
        if (this.spawned.has(key) || this.defeated.has(key)) continue;
        const spot = spots[slot];
        const position = this.villageSpawn(village.x, village.z, slot, spot);
        if (position) this.add('villager', key, position, { x: spot.homeX + 0.5, y: position.y, z: spot.homeZ + 0.5 });
      }
    }

    for (const chunk of chunks) {
      const center = { x: chunk.cx * 16 + 8, z: chunk.cz * 16 + 8 };
      const distance = Math.hypot(center.x - player.position.x, center.z - player.position.z);
      if (distance < 11 || distance > 64) continue;

      for (let slot = 0; slot < 2; slot++) {
        const sx = chunk.cx * 16 + 2 + Math.floor(hash3(chunk.cx, slot, chunk.cz, this.seed) * 12);
        const sz = chunk.cz * 16 + 2 + Math.floor(hash3(chunk.cx, slot + 8, chunk.cz, this.seed) * 12);
        const column = this.world.generator.column(sx, sz);
        const ySurf = this.surfaceY(sx, sz) ?? (column.height + 1.01);
        const p = { x: sx + 0.5, y: ySurf, z: sz + 0.5 };
        const passive = hash3(chunk.cx, slot + 23, chunk.cz, this.seed);
        const fertile = ['Pradaria', 'Floresta', 'Bosque de cerejeiras', 'Savana'].includes(column.biome);

        if (column.height > 27 && fertile && passive < 0.36) {
          const speciesRoll = hash3(chunk.cx, slot + 61, chunk.cz, this.seed);
          const kind: MobKind = speciesRoll < 0.30 ? 'sheep' : speciesRoll < 0.56 ? 'cow' : speciesRoll < 0.80 ? 'pig' : 'chicken';
          this.add(kind, `${kind}:${chunk.cx}:${chunk.cz}:${slot}`, p);
        }

        // Aquatic life in rivers & lakes/oceans
        if(column.height<=27&&passive<.34){
          const aqKind:MobKind=hash3(chunk.cx,slot+79,chunk.cz,this.seed)<.68?'cod':'squid';
          const depthRoll=hash3(chunk.cx,slot+149,chunk.cz,this.seed);
          const wy=this.waterSpawnY(sx,sz,aqKind,depthRoll);
          if(wy!==null)this.add(aqKind,`${aqKind}:${chunk.cx}:${chunk.cz}:${slot}`,{x:sx+.5,y:wy,z:sz+.5});
          else if(aqKind==='squid'){
            const codY=this.waterSpawnY(sx,sz,'cod',depthRoll);
            if(codY!==null)this.add('cod',`cod:${chunk.cx}:${chunk.cz}:${slot}`,{x:sx+.5,y:codY,z:sz+.5});
          }
        }

        // Hostile surface spawns at night
        const hostileRoll = hash3(chunk.cx, slot + 41, chunk.cz, this.seed);
        if (night && column.height > 27 && hostileRoll < 0.34) {
          const hKind: MobKind = hostileRoll < 0.13 ? 'zombie' : hostileRoll < 0.24 ? 'skeleton' : 'creeper';
          this.add(hKind, `${hKind}:${chunk.cx}:${chunk.cz}:${slot}`, p);
        }
      }
      if (this.ambientCount() >= MAX_AMBIENT_MOBS || this.entities.size >= MAX_ENTITIES) break;
    }
  }

  update(dt: number, player: Player, dayTime: number): void {
    this.time += dt;
    this.spawnClock -= dt;
    if (this.spawnClock <= 0) { this.spawnClock = 1.6; this.spawn(player, dayTime); }

    for (const mob of [...this.entities.values()]) {
      mob.age += dt;
      mob.decision -= dt;
      mob.flee = Math.max(0, mob.flee - dt);
      mob.hurt = Math.max(0, mob.hurt - dt);
      mob.attack = Math.max(0, mob.attack - dt);
      mob.attackCooldown = Math.max(0, mob.attackCooldown - dt);
      mob.waterEscapeCooldown=Math.max(0,mob.waterEscapeCooldown-dt);

      const dx = player.position.x - mob.position.x;
      const dz = player.position.z - mob.position.z;
      const dy = player.position.y - mob.position.y;
      const distance = Math.hypot(dx, dz);
      const body = BODY[mob.kind];
      const canCreeperSeePlayer = mob.kind === 'creeper'
        && player.rules.damage
        && distance < body.view
        && dy > -5 && dy < 3
        && this.hasLineOfSight(
          { x: mob.position.x, y: mob.position.y + BODY.creeper.height * 0.9, z: mob.position.z },
          player.eye ?? { x: player.position.x, y: player.position.y + 1.62, z: player.position.z },
        );

      // Aquatic swimming AI (cod & squid)
      if (body.aquatic) {
        const inWater = isWaterId(this.world.getBlock(Math.floor(mob.position.x), Math.floor(mob.position.y + 0.2), Math.floor(mob.position.z)));
        if (mob.decision <= 0) {
          const roll = hash3(Math.floor(mob.age * 2), Math.floor(mob.position.x), Math.floor(mob.position.z), this.seed ^ mob.id.length);
          mob.decision = 1.4 + roll * 2.6;
          mob.targetYaw += ((roll * 7) % 2 - 1) * Math.PI * 0.85;
          mob.velocity.y = inWater ? (roll - 0.48) * 1.3 : -4;
        }
        if (mob.flee > 0) mob.targetYaw = Math.atan2(-dx, -dz);
        mob.yaw = this.turn(mob.yaw, mob.targetYaw, dt * 3.2);
        const swimSpeed = inWater ? body.speed * (mob.flee > 0 ? 1.5 : 0.75) : 0.3;
        mob.velocity.x += (Math.sin(mob.yaw) * swimSpeed - mob.velocity.x) * Math.min(1, dt * 5);
        mob.velocity.z += (Math.cos(mob.yaw) * swimSpeed - mob.velocity.z) * Math.min(1, dt * 5);
        const aboveWater = !isWaterId(this.world.getBlock(Math.floor(mob.position.x), Math.floor(mob.position.y + 0.75), Math.floor(mob.position.z)));
        if (inWater && aboveWater && mob.velocity.y > 0) mob.velocity.y = -0.35;
        if (!inWater) mob.velocity.y -= dt * 16;
        this.move(mob, dt);
        if (Math.hypot(mob.position.x - player.position.x, mob.position.z - player.position.z) > 84) {
          this.entities.delete(mob.id); this.spawned.delete(mob.spawnKey);
        }
        continue;
      }

      // Sheep grass grazing -> regrows sheared wool!
      if (mob.kind === 'sheep' && mob.sheared) {
        mob.grazeClock -= dt;
        if (mob.grazeClock <= 0) {
          const gx = Math.floor(mob.position.x), gy = Math.floor(mob.position.y - 0.1), gz = Math.floor(mob.position.z);
          if (this.world.getBlock(gx, gy, gz) === B.grass) {
            this.world.setBlock?.(gx, gy, gz, B.dirt);
            this.world.flushVisibleEdit?.(gx, gz);
            mob.sheared = false;
            mob.grazeClock = 14 + Math.random() * 14;
          } else {
            mob.grazeClock = 2;
          }
        }
      }

      // Chickens periodically lay eggs
      if (mob.kind === 'chicken') {
        mob.grazeClock -= dt;
        if (mob.grazeClock <= 0) {
          mob.grazeClock = 95 + Math.random() * 90;
          this.onDropItem(B.egg, { x: mob.position.x, y: mob.position.y + 0.25, z: mob.position.z });
        }
      }

      let moving = false,escapingWater=false;

      if (mob.kind === 'zombie' && player.rules.damage && distance < body.view && Math.abs(dy) < 5) {
        mob.intent = distance < 1.45 ? 'attack' : 'chase';
        mob.targetYaw = Math.atan2(dx, dz);
        moving = mob.intent === 'chase';
      } else if (mob.kind === 'creeper' && canCreeperSeePlayer) {
        mob.targetYaw = Math.atan2(dx, dz);
        if (distance < 3.0 || (mob.fuse > 0 && distance < 6.2)) {
          mob.intent = 'attack';
          if (!mob.hissed) {
            mob.hissed = true;
            this.onCreeperHiss(mob.position);
          }
          mob.fuse = Math.min(1, mob.fuse + dt / 1.5);
          moving = false;
          if (mob.fuse >= 1) {
            const blastCenter = { x: mob.position.x, y: mob.position.y + 0.85, z: mob.position.z };
            this.kill(mob, false);
            this.onCreeperExplode(blastCenter, 3.2);
            continue;
          }
        } else {
          mob.fuse = Math.max(0, mob.fuse - dt * 1.2);
          if (mob.fuse === 0) mob.hissed = false;
          mob.intent = 'chase';
          moving = true;
        }
      } else if (mob.kind === 'skeleton' && player.rules.damage && distance < body.view && Math.abs(dy) < 6) {
        mob.targetYaw = Math.atan2(dx, dz);
        mob.intent = distance < 11.5 ? 'attack' : 'chase';
        moving = distance > 8.5;
        if (distance <= 14 && mob.attackCooldown === 0) {
          mob.attack = 0.45;
          mob.attackCooldown = 2.1;
          const origin = { x: mob.position.x + Math.sin(mob.yaw) * 0.45, y: mob.position.y + 1.52, z: mob.position.z + Math.cos(mob.yaw) * 0.45 };
          const targetY = player.position.y + 1.35 + distance * 0.08;
          const len = Math.max(0.001, Math.hypot(dx, targetY - origin.y, dz));
          const speed = 22;
          this.onSkeletonShoot(origin, {
            x: (dx / len) * speed,
            y: ((targetY - origin.y) / len) * speed,
            z: (dz / len) * speed,
          });
        }
      } else {
        if (mob.kind === 'creeper') {
          mob.fuse = Math.max(0, mob.fuse - dt * 1.4);
          if (mob.fuse === 0) mob.hissed = false;
          if (!canCreeperSeePlayer && mob.intent !== 'flee') mob.intent = 'idle';
        }
        if (mob.flee > 0) {
          mob.intent = 'flee';
          mob.targetYaw = Math.atan2(-dx, -dz);
          moving = true;
        } else {
          if (mob.home && Math.hypot(mob.position.x - mob.home.x, mob.position.z - mob.home.z) > 16) {
            mob.intent = 'wander';
            mob.targetYaw = Math.atan2(mob.home.x - mob.position.x, mob.home.z - mob.position.z);
            moving = true;
          } else if (mob.decision <= 0) {
            const roll = hash3(Math.floor(mob.age * 2), Math.floor(mob.position.x), Math.floor(mob.position.z), this.seed ^ mob.id.length);
            mob.decision = 1.5 + roll * 3.5;
            mob.intent = roll < 0.3 ? 'idle' : 'wander';
            mob.targetYaw += ((roll * 9) % 2 - 1) * Math.PI;
          }
          moving = moving || mob.intent === 'wander';
        }
      }

      if(!body.aquatic){
        const fluid=this.bodyFluid(mob.kind,mob.position);
        if(fluid===B.water||fluid===B.lava){
          if(mob.waterEscapeCooldown===0){
            mob.waterEscapeYaw=this.nearestDryYaw(mob.kind,mob.position);
            mob.waterEscapeCooldown=mob.waterEscapeYaw===null?1.2:.4;
          }
          escapingWater=true;
          if(mob.waterEscapeYaw!==null){mob.intent='wander';mob.targetYaw=mob.waterEscapeYaw;moving=true;}
          else{mob.intent='idle';moving=false;}
        }else if(mob.waterEscapeYaw!==null){mob.waterEscapeYaw=null;mob.waterEscapeCooldown=0;}
      }

      mob.yaw = this.turn(mob.yaw, mob.targetYaw, dt * 3.4);
      const speed = moving ? body.speed * (mob.intent === 'flee' ? 1.35 : 1) : 0;
      const forward = { x: Math.sin(mob.yaw), z: Math.cos(mob.yaw) };
      const ahead = { x: mob.position.x + forward.x * 0.65, y: mob.position.y, z: mob.position.z + forward.z * 0.65 };
      if (moving && mob.grounded && !escapingWater && !this.hasGround(ahead, mob.kind)) {
        mob.targetYaw += Math.PI * (0.65 + hash3(Math.floor(mob.age), 7, mob.id.length, this.seed) * 0.7);
        mob.intent = 'idle';
        moving = false;
      }

      mob.velocity.x += (forward.x * (moving ? speed : 0) - mob.velocity.x) * Math.min(1, dt * 7);
      mob.velocity.z += (forward.z * (moving ? speed : 0) - mob.velocity.z) * Math.min(1, dt * 7);
      const inWater = this.world.getBlock(Math.floor(mob.position.x), Math.floor(mob.position.y + 0.45), Math.floor(mob.position.z)) === B.water;
      mob.velocity.y += inWater ? dt * 8 : -dt * 24;
      const maxFall = mob.kind === 'chicken' ? -3.6 : -22;
      mob.velocity.y = Math.max(maxFall, Math.min(inWater ? 2.2 : 12, mob.velocity.y));

      const before = { ...mob.position };
      this.move(mob, dt);
      const travelled = Math.hypot(mob.position.x - before.x, mob.position.z - before.z);
      mob.walked += travelled;
      if (mob.grounded && mob.walked >= mob.stepAt) {
        const floor = this.world.getBlock(Math.floor(mob.position.x), Math.floor(mob.position.y - 0.08), Math.floor(mob.position.z));
        this.onStep(floor, mob.position);
        mob.stepAt = mob.walked + 1.5;
      }

      if (mob.kind === 'zombie' && mob.intent === 'attack' && mob.attackCooldown === 0 && distance < 1.55 && Math.abs(dy) < 2) {
        mob.attack = 0.38;
        mob.attackCooldown = 1.05;
        if (this.onHurtPlayer !== MobSystem.prototype.onHurtPlayer) {
          this.onHurtPlayer(3, mob.position, 'zombie');
        } else {
          player.damage(2);
        }
      }

      if (mob.position.y < -5) this.kill(mob, false);
      const despawnRadius = mob.kind === 'villager' ? 128 : 92;
      if (Math.hypot(mob.position.x - player.position.x, mob.position.z - player.position.z) > despawnRadius) {
        this.entities.delete(mob.id);
        this.spawned.delete(mob.spawnKey);
      }
    }
  }

  /** Trace only through collidable voxel shapes, so plants/fluids don't hide a player. */
  private hasLineOfSight(origin:Vec3,target:Vec3):boolean{
    const delta={x:target.x-origin.x,y:target.y-origin.y,z:target.z-origin.z};
    const distance=Math.hypot(delta.x,delta.y,delta.z);
    if(distance<1e-6)return true;
    const direction={x:delta.x/distance,y:delta.y/distance,z:delta.z/distance};
    let x=Math.floor(origin.x),y=Math.floor(origin.y),z=Math.floor(origin.z),travelled=0;
    const sx=Math.sign(direction.x),sy=Math.sign(direction.y),sz=Math.sign(direction.z);
    const txDelta=direction.x===0?Infinity:Math.abs(1/direction.x);
    const tyDelta=direction.y===0?Infinity:Math.abs(1/direction.y);
    const tzDelta=direction.z===0?Infinity:Math.abs(1/direction.z);
    let tx=direction.x===0?Infinity:((direction.x>0?x+1:x)-origin.x)/direction.x;
    let ty=direction.y===0?Infinity:((direction.y>0?y+1:y)-origin.y)/direction.y;
    let tz=direction.z===0?Infinity:((direction.z>0?z+1:z)-origin.z)/direction.z;

    while(travelled<=distance){
      const id=this.world.getBlock(x,y,z),block=BLOCK_BY_ID.get(id);
      if(block?.collidable&&!block.fluid){
        const support=this.world.supportAt?.(x,y,z);
        for(const box of blockBoxes(id,x,y,z,support,this.world,true)){
          const hit=rayAABB(origin,direction,box,distance);
          if(hit!==null&&hit<distance-.12)return false;
        }
      }
      if(tx<=ty&&tx<=tz){x+=sx;travelled=tx;tx+=txDelta;}
      else if(ty<=tz){y+=sy;travelled=ty;ty+=tyDelta;}
      else{z+=sz;travelled=tz;tz+=tzDelta;}
    }
    return true;
  }

  private bodyFluid(kind:MobKind,p:Vec3):number|null{
    const radius=BODY[kind].radius,minX=Math.floor(p.x-radius+.05),maxX=Math.floor(p.x+radius-.05),minZ=Math.floor(p.z-radius+.05),maxZ=Math.floor(p.z+radius-.05);
    const feet=Math.floor(p.y+.1),head=Math.floor(p.y+Math.min(.65,BODY[kind].height*.55));
    for(let y=feet;y<=head;y++)for(let z=minZ;z<=maxZ;z++)for(let x=minX;x<=maxX;x++){
      const id=this.world.getBlock(x,y,z);
      if(id===B.water||id===B.lava)return id;
    }
    return null;
  }

  private nearestDryYaw(kind:MobKind,p:Vec3):number|null{
    for(let radius=1;radius<=8;radius++){
      let best:{x:number;z:number;score:number}|null=null;
      for(let step=0;step<16;step++){
        const angle=step*Math.PI/8,x=Math.floor(p.x+Math.sin(angle)*radius),z=Math.floor(p.z+Math.cos(angle)*radius),y=this.surfaceY(x,z);
        if(y===null)continue;
        const candidate={x:x+.5,y,z:z+.5};
        if(!this.canStand(kind,candidate))continue;
        const score=Math.hypot(candidate.x-p.x,candidate.z-p.z)+Math.abs(y-p.y)*1.6;
        if(!best||score<best.score)best={x:candidate.x,z:candidate.z,score};
      }
      if(best)return Math.atan2(best.x-p.x,best.z-p.z);
    }
    return null;
  }

  private hasGround(p: Vec3, kind: MobKind): boolean {
    // Land animals and hostile mobs choose another direction instead of stepping
    // into water or lava; shallow rivers used to pass the ground probe below.
    if(!BODY[kind].aquatic&&this.bodyFluid(kind,p)!==null)return false;
    const box = mobBox(kind, p);
    for (let drop = 0.08; drop <= 1.15; drop += 0.35) {
      const probe = { min: { ...box.min, y: box.min.y - drop }, max: { ...box.max, y: box.min.y - 0.01 } };
      if (intersectsWorld(this.world, probe)) return true;
    }
    return false;
  }

  private move(mob: RuntimeMob, dt: number): void {
    let box = mobBox(mob.kind, mob.position);
    const dx = mob.velocity.x * dt, dz = mob.velocity.z * dt;
    const moveHorizontal = (axis: 'x' | 'z', distance: number) => {
      box = mobBox(mob.kind, mob.position);
      let allowed = clipBoxAxis(this.world, box, axis, distance);
      if (Math.abs(allowed - distance) > 0.0001 && mob.grounded) {
        const rise = clipBoxAxis(this.world, box, 'y', 1.01);
        if (rise > 0.49) {
          const raised = { ...mob.position, y: mob.position.y + rise };
          const raisedAllowed = clipBoxAxis(this.world, mobBox(mob.kind, raised), axis, distance);
          if (Math.abs(raisedAllowed) > Math.abs(allowed) + 0.02) {
            mob.position.y = raised.y;
            allowed = raisedAllowed;
          }
        }
      }
      mob.position[axis] += allowed;
      if (Math.abs(allowed - distance) > 0.0001) { mob.velocity[axis] = 0; mob.targetYaw += Math.PI * 0.55; }
    };
    moveHorizontal('x', dx); moveHorizontal('z', dz);
    box = mobBox(mob.kind, mob.position);
    const vertical = clipBoxAxis(this.world, box, 'y', mob.velocity.y * dt);
    mob.position.y += vertical;
    mob.grounded = mob.velocity.y < 0 && Math.abs(vertical - mob.velocity.y * dt) > 0.0001;
    if (Math.abs(vertical - mob.velocity.y * dt) > 0.0001) mob.velocity.y = 0;
  }

  private turn(current: number, target: number, amount: number): number {
    const delta = ((target - current + Math.PI) % (Math.PI * 2) + Math.PI * 2) % (Math.PI * 2) - Math.PI;
    return current + clamp(delta, -amount, amount);
  }

  raycast(origin: Vec3, direction: Vec3, reach: number, blockDistance = reach): MobHit | null {
    let best: MobHit | null = null;
    for (const mob of this.entities.values()) {
      const distance = rayAABB(origin, direction, mobBox(mob.kind, mob.position), Math.min(reach, blockDistance));
      if (distance === null || (best && distance >= best.distance)) continue;
      best = { id: mob.id, kind: mob.kind, distance, position: { ...mob.position } };
    }
    return best;
  }

  damage(id: string, amount: number, source: Vec3): boolean {
    const mob = this.entities.get(id);
    if (!mob || amount <= 0) return false;
    mob.health -= amount;
    mob.hurt = 0.28;
    mob.flee = BODY[mob.kind].hostile ? 0 : 3.2;
    const dx = mob.position.x - source.x, dz = mob.position.z - source.z, length = Math.max(0.001, Math.hypot(dx, dz));
    mob.velocity.x += (dx / length) * 3.2;
    mob.velocity.z += (dz / length) * 3.2;
    mob.velocity.y = Math.max(mob.velocity.y, 2.8);
    if (mob.health <= 0) this.kill(mob, true);
    return true;
  }

  damageExplosion(origin: Vec3, radius: number, maxDamage = 26): void {
    for (const mob of [...this.entities.values()]) {
      const d = Math.hypot(mob.position.x - origin.x, mob.position.y + 0.7 - origin.y, mob.position.z - origin.z);
      if (d > radius * 1.8) continue;
      const factor = Math.max(0, 1 - d / (radius * 1.8));
      this.damage(mob.id, Math.max(1, Math.round(maxDamage * factor * factor)), origin);
    }
  }

  private kill(mob: RuntimeMob, defeated: boolean): void {
    if (!this.entities.delete(mob.id)) return;
    if (defeated) this.defeated.add(mob.spawnKey);
    this.spawned.delete(mob.spawnKey);
    if (defeated) this.onDeath(mob.kind, { x: mob.position.x, y: mob.position.y + BODY[mob.kind].height * 0.45, z: mob.position.z }, mob);
  }

  private renderStates(): MobRenderState[] {
    return [...this.entities.values()].map(m => ({
      ...m,
      position: { ...m.position },
      velocity: { ...m.velocity },
      home: m.home ? { ...m.home } : undefined,
      speed: Math.hypot(m.velocity.x, m.velocity.z),
      fuse: m.fuse,
    }));
  }

  render(dt: number, time = this.time): void { this.renderer.sync(this.renderStates(), dt, time); }

  synchronize(states: readonly MobState[], defeated: readonly string[] = []): void {
    this.defeated.clear();
    for (const key of defeated) this.defeated.add(key);
    const active = new Set(states.map(state => state.id));
    for (const [id, mob] of this.entities) if (!active.has(id)) { this.entities.delete(id); this.spawned.delete(mob.spawnKey); }
    for (const state of states) {
      const current = this.entities.get(state.id);
      if (current) {
        current.position = { ...state.position };
        current.velocity = { ...state.velocity };
        current.yaw = state.yaw;
        current.health = state.health;
        current.age = state.age;
        current.sheared = state.sheared;
        current.home = state.home ? { ...state.home } : undefined;
        this.spawned.add(state.spawnKey);
      } else this.restore(state);
    }
  }

  serialize(): MobSave {
    return {
      entities: [...this.entities.values()].map(({
        intent: _, grounded: __, decision: ___, targetYaw: ____, flee: _____, hurt: ______,
        attack: _______, attackCooldown: ________, walked: _________, stepAt: __________,
        fuse: ___________, hissed: ____________, grazeClock: _____________, waterEscapeYaw: ______________, waterEscapeCooldown: ________________, ...state
      }) => ({
        ...state,
        position: { ...state.position },
        velocity: { ...state.velocity },
        home: state.home ? { ...state.home } : undefined,
      })),
      defeated: [...this.defeated],
    };
  }

  get count(): number { return this.entities.size; }
  dispose(): void { this.entities.clear(); this.spawned.clear(); this.villageViability.clear(); this.renderer.clear(); }
}
