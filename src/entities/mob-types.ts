import type { Vec3 } from '../utils/math';

export type MobKind =
  | 'sheep'
  | 'zombie'
  | 'villager'
  | 'creeper'
  | 'skeleton'
  | 'cow'
  | 'pig'
  | 'chicken'
  | 'cod'
  | 'squid';

export type MobIntent = 'idle' | 'wander' | 'flee' | 'chase' | 'attack' | 'swim';

/** Serializable simulation state. Three.js objects deliberately never enter the save. */
export interface MobState {
  id: string;
  spawnKey: string;
  kind: MobKind;
  position: Vec3;
  velocity: Vec3;
  yaw: number;
  health: number;
  age: number;
  home?: Vec3;
  sheared?: boolean;
}

export interface MobSave {
  entities: MobState[];
  defeated: string[];
}

export interface MobRenderState extends MobState {
  intent: MobIntent;
  grounded: boolean;
  speed: number;
  hurt: number;
  attack: number;
  fuse?: number;
}

export interface MobHit { id: string; kind: MobKind; distance: number; position: Vec3 }
