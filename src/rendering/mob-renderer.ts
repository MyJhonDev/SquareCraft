import * as THREE from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import type { MobKind, MobRenderState } from '../entities/mob-types';
import {
  buildArticulatedMobTemplate,
  MOB_GLB_FILES,
  type MobJointName,
} from './mob-rig';

interface JointBinding {
  node: THREE.Object3D;
  basePos: THREE.Vector3;
  baseRot: THREE.Euler;
}

interface Visual {
  root: THREE.Group;
  inner: THREE.Group;
  kind: MobKind;
  phase: number;
  walkCycle: number;
  stride: number;
  joints: Partial<Record<MobJointName, JointBinding>>;
  woolMeshes: THREE.Mesh[];
  materials: THREE.MeshStandardMaterial[];
}

const ALL_MOB_KINDS = Object.keys(MOB_GLB_FILES) as MobKind[];

/** Rendering adapter for mob simulation. Every mob loads from `public/assets/models/*.glb`. */
export class MobRenderer {
  private readonly templates = new Map<MobKind, THREE.Group>();
  private readonly visuals = new Map<string, Visual>();
  private readonly textures: THREE.Texture[] = [];
  private readonly loader = new GLTFLoader();
  private ready = false;

  constructor(private readonly scene: THREE.Scene) {}

  async load(): Promise<void> {
    const base = import.meta.env.BASE_URL ?? '/';
    const texLoader = new THREE.TextureLoader();
    const bowTex = await texLoader.loadAsync(`${base}assets/original/textures/item/bow.png`);
    bowTex.colorSpace = THREE.SRGBColorSpace;
    bowTex.magFilter = THREE.NearestFilter;
    bowTex.minFilter = THREE.NearestFilter;
    bowTex.generateMipmaps = false;
    this.textures.push(bowTex);

    await Promise.all(
      ALL_MOB_KINDS.map(async kind => {
        const gltf = await this.loader.loadAsync(`${base}assets/models/${MOB_GLB_FILES[kind]}`);
        const template = buildArticulatedMobTemplate(kind, gltf, kind === 'skeleton' ? bowTex : undefined);
        this.templates.set(kind, template);
      }),
    );
    this.ready = true;
  }

  private create(state: MobRenderState): Visual | undefined {
    const template = this.templates.get(state.kind);
    if (!this.ready || !template) return;

    const source = template.clone(true);
    const inner = new THREE.Group();
    const root = new THREE.Group();
    const materials: THREE.MeshStandardMaterial[] = [];
    const matCloneMap = new Map<THREE.Material, THREE.MeshStandardMaterial>();
    const joints: Partial<Record<MobJointName, JointBinding>> = {};
    const woolMeshes: THREE.Mesh[] = [];

    source.traverse(node => {
      if (node.name.startsWith('joint:')) {
        const jointName = node.name.slice(6) as MobJointName;
        joints[jointName] = {
          node,
          basePos: node.position.clone(),
          baseRot: node.rotation.clone(),
        };
      }
      const mesh = node as THREE.Mesh;
      if (!mesh.isMesh) return;
      const srcMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
      let cloned = matCloneMap.get(srcMat);
      if (!cloned) {
        cloned = (srcMat as THREE.MeshStandardMaterial).clone();
        matCloneMap.set(srcMat, cloned);
        materials.push(cloned);
      }
      mesh.material = cloned;
      if (mesh.userData.isWool) woolMeshes.push(mesh);
    });

    inner.add(source);
    root.add(inner);
    this.scene.add(root);

    const visual: Visual = {
      root,
      inner,
      kind: state.kind,
      phase: Math.random() * Math.PI * 2,
      walkCycle: Math.random() * Math.PI * 2,
      stride: 0,
      joints,
      woolMeshes,
      materials,
    };
    this.visuals.set(state.id, visual);
    return visual;
  }

  sync(states: readonly MobRenderState[], dt: number, time: number): void {
    const active = new Set(states.map(state => state.id));
    for (const [id, visual] of this.visuals) {
      if (!active.has(id)) this.remove(id, visual);
    }

    const stepDt = Math.min(0.1, Math.max(0, dt));

    for (const state of states) {
      const visual = this.visuals.get(state.id) ?? this.create(state);
      if (!visual) continue;

      const targetStride = Math.min(1, state.speed / 2.0);
      visual.stride += (targetStride - visual.stride) * Math.min(1, stepDt * 12 || 1);
      const freqScale = state.kind === 'chicken' || state.kind === 'pig' ? 4.4 : 3.2;
      visual.walkCycle += stepDt * (1.2 + state.speed * freqScale);
      const cycle = stepDt > 0 ? visual.walkCycle : time * 8 + visual.phase;
      const walk = Math.sin(cycle) * 0.72 * visual.stride;

      visual.root.position.set(state.position.x, state.position.y, state.position.z);
      visual.root.rotation.y = state.yaw;

      // Reset inner wrapper transforms each frame before applying mob-specific motion
      visual.inner.position.set(0, Math.abs(Math.sin(cycle)) * 0.028 * visual.stride, 0);
      visual.inner.rotation.set(0, 0, state.hurt > 0 ? Math.sin(time * 52) * 0.09 : 0);
      visual.inner.scale.set(1, 1, 1);

      const setRot = (name: MobJointName, rx = 0, ry = 0, rz = 0) => {
        const j = visual.joints[name];
        if (!j) return;
        j.node.rotation.set(j.baseRot.x + rx, j.baseRot.y + ry, j.baseRot.z + rz);
      };

      const idleLookYaw = Math.sin(time * 0.85 + visual.phase) * 0.16 * (1 - visual.stride * 0.7);
      const idleBreath = Math.sin(time * 2.2 + visual.phase) * 0.035;

      // Creeper pre-explosion swelling
      const fuse = state.fuse ?? 0;
      if (state.kind === 'creeper' && fuse > 0) {
        const swell = 1 + fuse * fuse * 0.28 + Math.sin(time * 30) * 0.025 * fuse;
        visual.inner.scale.set(swell, 1 + fuse * 0.15, swell);
      }

      // Sheared sheep hides only the outer wool coat (`Sheep Fur`), keeping true anatomy
      if (state.kind === 'sheep' && visual.woolMeshes.length > 0) {
        const showWool = !state.sheared;
        for (const m of visual.woolMeshes) m.visible = showWool;
      }

      if (state.kind === 'zombie') {
        setRot('leftLeg', walk);
        setRot('rightLeg', -walk);
        const lunge = state.attack > 0 ? Math.sin((1 - state.attack) * Math.PI) * 0.68 : 0;
        const sway = Math.sin(time * 2.4 + visual.phase) * 0.05;
        // Outstretched zombie arms pointing forward (+Z) with shambling sway & attack slam
        setRot('leftArm', -1.42 - walk * 0.14 - lunge + idleBreath, 0, -0.05 - sway);
        setRot('rightArm', -1.42 + walk * 0.14 - lunge - idleBreath, 0, 0.05 + sway);
        setRot('head', Math.sin(time * 1.9 + visual.phase) * 0.06 - lunge * 0.15, idleLookYaw, sway * 0.5);
      } else if (state.kind === 'skeleton') {
        setRot('leftLeg', walk);
        setRot('rightLeg', -walk);
        const aiming = state.intent === 'attack' || state.intent === 'chase';
        const draw = state.attack > 0 ? Math.sin((1 - state.attack) * Math.PI) * 0.32 : 0;
        if (aiming) {
          // Classic two-handed bow aim pose
          setRot('rightArm', -1.48 - draw, -0.08, 0.03);
          setRot('leftArm', -1.40 + draw * 0.25, 0.36, -0.04);
          setRot('head', -0.04, idleLookYaw * 0.35);
        } else {
          setRot('rightArm', -walk * 0.55 + idleBreath, 0, 0.04);
          setRot('leftArm', walk * 0.55 - idleBreath, 0, -0.04);
          setRot('head', idleBreath * 0.8, idleLookYaw);
        }
      } else if (state.kind === 'villager') {
        setRot('leftLeg', walk * 0.78);
        setRot('rightLeg', -walk * 0.78);
        setRot('arms', -0.03 + Math.sin(cycle * 2) * 0.035 * visual.stride + idleBreath * 0.6);
        setRot('head', Math.sin(time * 1.6 + visual.phase) * 0.05, idleLookYaw * 1.15);
      } else if (state.kind === 'creeper') {
        const legSwing = walk * 0.82;
        setRot('frontLeftLeg', legSwing);
        setRot('backRightLeg', legSwing);
        setRot('frontRightLeg', -legSwing);
        setRot('backLeftLeg', -legSwing);
        const hissShake = fuse > 0 ? Math.sin(time * 38) * 0.06 * fuse : 0;
        setRot('head', idleBreath * 0.7, idleLookYaw + hissShake, hissShake * 0.5);
      } else if (state.kind === 'sheep' || state.kind === 'cow' || state.kind === 'pig') {
        const amp = state.kind === 'pig' ? 0.92 : 0.78;
        const legSwing = walk * amp;
        // Authentic diagonal quadruped gait
        setRot('frontLeftLeg', legSwing);
        setRot('backRightLeg', legSwing);
        setRot('frontRightLeg', -legSwing);
        setRot('backLeftLeg', -legSwing);

        // Occasional calm grass-grazing dip when standing still on Sheep/Cow, or snout sniff on Pig
        let headPitch = idleBreath + Math.sin(cycle * 2) * 0.04 * visual.stride;
        if ((state.kind === 'sheep' || state.kind === 'cow') && visual.stride < 0.12 && state.intent !== 'flee') {
          const grazeWave = Math.sin(time * 0.45 + visual.phase * 1.7);
          if (grazeWave > 0.68) {
            const nibble = Math.sin(time * 15 + visual.phase) * 0.06;
            headPitch = 0.52 * Math.min(1, (grazeWave - 0.68) * 4) + nibble;
          }
        } else if (state.kind === 'pig' && state.intent === 'flee') {
          headPitch = -0.16;
        }
        setRot('head', headPitch, idleLookYaw);
      } else if (state.kind === 'chicken') {
        setRot('leftLeg', walk * 1.25);
        setRot('rightLeg', -walk * 1.25);
        // Wing flapping: full slow-fall flutter when airborne, panicked flutter when fleeing
        const flap = !state.grounded
          ? 0.25 + Math.abs(Math.sin(time * 19 + visual.phase)) * 0.85
          : state.intent === 'flee'
            ? 0.15 + Math.abs(Math.sin(time * 22 + visual.phase)) * 0.55
            : Math.max(0, Math.sin(time * 3.5 + visual.phase) - 0.82) * 0.9;
        setRot('leftWing', 0, 0, flap);
        setRot('rightWing', 0, 0, -flap);
        // Classic chicken head-bobbing synchronized with steps
        const bob = Math.sin(cycle * 2) * 0.14 * visual.stride;
        setRot('head', bob + idleBreath, idleLookYaw * 1.2);
      } else if (state.kind === 'squid') {
        // Jet-propulsion tentacle pulse: smooth wide intake -> brisk inward thrust
        const raw = Math.sin(time * 3.1 + visual.phase);
        const pulse = (raw > 0 ? Math.pow(raw, 0.7) : -Math.pow(-raw, 1.3)) * 0.34 + 0.32;
        for (let i = 0; i < 8; i++) {
          const ripple = Math.sin(time * 3.1 + visual.phase + i * 0.35) * 0.04;
          setRot(`tentacle${i}` as MobJointName, -(pulse + ripple));
        }
        // Pitch forward along swim direction & elongate mantle subtly during jet thrust
        const thrust = Math.max(0, -raw);
        visual.inner.rotation.x = 0.42 + visual.stride * 0.35 + Math.sin(time * 1.8 + visual.phase) * 0.08;
        visual.inner.scale.set(1 - thrust * 0.05, 1 + thrust * 0.08, 1 - thrust * 0.05);
      } else if (state.kind === 'cod') {
        const swimFreq = state.grounded ? 22 : 12 + state.speed * 3;
        const wag = Math.sin(time * swimFreq + visual.phase);
        if (state.grounded) {
          // Stranded fish flops on its side on dry blocks
          visual.inner.rotation.z = Math.PI * 0.5;
          visual.inner.position.y = 0.06 + Math.abs(wag) * 0.07;
        } else {
          visual.inner.position.y = Math.sin(time * 2.6 + visual.phase) * 0.025;
        }
        visual.inner.rotation.y = wag * 0.14;
        setRot('head', 0, -wag * 0.10);
        setRot('tailFin', 0, wag * 0.52);
        const finFlutter = Math.sin(time * 9 + visual.phase) * 0.22;
        setRot('leftFin', 0, 0, -finFlutter);
        setRot('rightFin', 0, 0, finFlutter);
      }

      // Damage flash (red) & Creeper fuse strobe (white)
      const fuseFlash = state.kind === 'creeper' && fuse > 0 && Math.floor(time * 16) % 2 === 0;
      for (const material of visual.materials) {
        if (state.hurt > 0) {
          material.emissive.setHex(0xb92b27);
          material.emissiveIntensity = Math.min(1, state.hurt * 2.8);
        } else if (fuseFlash) {
          material.emissive.setHex(0xffffff);
          material.emissiveIntensity = Math.min(0.95, 0.35 + fuse * 0.65);
        } else {
          material.emissiveIntensity = 0;
        }
      }
    }
  }

  private remove(id: string, visual: Visual): void {
    this.scene.remove(visual.root);
    for (const material of visual.materials) material.dispose();
    this.visuals.delete(id);
  }

  clear(): void {
    for (const [id, visual] of [...this.visuals]) this.remove(id, visual);
  }

  dispose(): void {
    this.clear();
    for (const template of this.templates.values()) {
      template.traverse(node => {
        const mesh = node as THREE.Mesh;
        if (!mesh.isMesh) return;
        mesh.geometry.dispose();
        const mats = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
        for (const m of mats) m.dispose();
      });
    }
    for (const t of this.textures) t.dispose();
    this.textures.length = 0;
    this.templates.clear();
  }
}
