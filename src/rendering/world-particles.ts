import * as THREE from 'three';
import { B, BLOCK_BY_ID, faceTexture, TEXTURES, textureURL } from '../blocks/registry';
import type { Settings } from '../persistence/settings';
import type { Vec3 } from '../utils/math';
import type { VoxelWorld } from '../world/world';

interface DebrisParticle {
  mesh: THREE.Mesh;
  velocity: Vec3;
  spin: Vec3;
  age: number;
  maxAge: number;
}

interface BillboardParticle {
  mesh: THREE.Mesh;
  velocity: Vec3;
  age: number;
  maxAge: number;
  baseScale: number;
  grow: number;
}

export class WorldParticles {
  private readonly debris: DebrisParticle[] = [];
  private readonly billboards: BillboardParticle[] = [];
  private readonly blockMaterials = new Map<string, THREE.MeshBasicMaterial>();
  private readonly textures: THREE.Texture[] = [];
  private readonly cubeGeo = new THREE.BoxGeometry(0.115, 0.115, 0.115);
  private readonly quadGeo = new THREE.PlaneGeometry(1, 1);
  private flameMat?: THREE.MeshBasicMaterial;
  private smokeMat?: THREE.MeshBasicMaterial;
  private explosionMat?: THREE.MeshBasicMaterial;
  private growthMat?: THREE.MeshBasicMaterial;
  private mode: Settings['particles'] = 'all';
  private sampleClock = 0;
  private ready = false;

  constructor(private readonly scene: THREE.Scene, private readonly camera: THREE.PerspectiveCamera) {
    // Give each cube face a 4x4 sub-texel crop so debris looks like authentic Minecraft block fragments!
    const uv = this.cubeGeo.getAttribute('uv') as THREE.BufferAttribute;
    for (let i = 0; i < uv.count; i++) {
      uv.setXY(i, 0.25 + uv.getX(i) * 0.35, 0.25 + uv.getY(i) * 0.35);
    }
  }

  async load(): Promise<void> {
    const base = import.meta.env?.BASE_URL ?? '/';
    const loader = new THREE.TextureLoader();
    const loadSprite = async (rel: string): Promise<THREE.Texture> => {
      const tex = await loader.loadAsync(`${base}assets/original/${rel}`);
      tex.colorSpace = THREE.SRGBColorSpace;
      tex.magFilter = THREE.NearestFilter;
      tex.minFilter = THREE.NearestFilter;
      tex.generateMipmaps = false;
      this.textures.push(tex);
      return tex;
    };

    const [flameTex, smokeTex, explosionTex, glintTex] = await Promise.all([
      loadSprite('textures/particle/flame.png'),
      loadSprite('textures/particle/generic_5.png'),
      loadSprite('textures/particle/explosion_6.png'),
      loadSprite('textures/particle/glint.png'),
    ]);

    this.flameMat = new THREE.MeshBasicMaterial({ map: flameTex, transparent: true, alphaTest: 0.2, depthWrite: false, side: THREE.DoubleSide });
    this.smokeMat = new THREE.MeshBasicMaterial({ map: smokeTex, color: 0x6b6b6b, transparent: true, opacity: 0.78, alphaTest: 0.1, depthWrite: false, side: THREE.DoubleSide });
    this.explosionMat = new THREE.MeshBasicMaterial({ map: explosionTex, color: 0xf4ece4, transparent: true, opacity: 0.9, alphaTest: 0.08, depthWrite: false, side: THREE.DoubleSide });
    this.growthMat = new THREE.MeshBasicMaterial({ map: glintTex, color: 0x4ef26d, transparent: true, alphaTest: 0.15, depthWrite: false, side: THREE.DoubleSide });
    this.ready = true;
  }

  configure(mode: Settings['particles']): void {
    this.mode = mode;
    if (mode === 'off') this.clear();
  }

  private materialForBlock(blockId: number): THREE.MeshBasicMaterial | null {
    const def = BLOCK_BY_ID.get(blockId);
    if (!def) return null;
    const texKey = faceTexture(def, 'front');
    const cached = this.blockMaterials.get(texKey);
    if (cached) return cached;
    if (!TEXTURES[texKey]) return null;
    const tex = new THREE.TextureLoader().load(textureURL(texKey));
    tex.colorSpace = THREE.SRGBColorSpace;
    tex.magFilter = THREE.NearestFilter;
    tex.minFilter = THREE.NearestFilter;
    tex.generateMipmaps = false;
    this.textures.push(tex);
    const tint = def.tint === 'grass' ? 0x7cbd56 : def.tint === 'foliage' ? 0x5ea844 : 0xffffff;
    const mat = new THREE.MeshBasicMaterial({ map: tex, color: tint, alphaTest: 0.35 });
    this.blockMaterials.set(texKey, mat);
    return mat;
  }

  spawnBlockBreak(blockId: number, x: number, y: number, z: number): void {
    if (!this.ready || this.mode === 'off') return;
    const mat = this.materialForBlock(blockId);
    if (!mat) return;
    const count = this.mode === 'reduced' ? 6 : 14;
    for (let i = 0; i < count && this.debris.length < 180; i++) {
      const ox = (Math.random() - 0.5) * 0.7;
      const oy = (Math.random() - 0.5) * 0.7;
      const oz = (Math.random() - 0.5) * 0.7;
      const mesh = new THREE.Mesh(this.cubeGeo, mat);
      mesh.position.set(x + 0.5 + ox, y + 0.5 + oy, z + 0.5 + oz);
      mesh.rotation.set(Math.random() * 6, Math.random() * 6, Math.random() * 6);
      this.scene.add(mesh);
      this.debris.push({
        mesh,
        velocity: { x: ox * 4.2 + (Math.random() - 0.5) * 1.4, y: 1.8 + Math.random() * 2.8, z: oz * 4.2 + (Math.random() - 0.5) * 1.4 },
        spin: { x: (Math.random() - 0.5) * 9, y: (Math.random() - 0.5) * 9, z: (Math.random() - 0.5) * 9 },
        age: 0,
        maxAge: 0.55 + Math.random() * 0.45,
      });
    }
  }

  private addBillboard(mat: THREE.MeshBasicMaterial | undefined, pos: Vec3, vel: Vec3, scale: number, maxAge: number, grow = 0): void {
    if (!mat || !this.ready || this.mode === 'off' || this.billboards.length >= 220) return;
    const mesh = new THREE.Mesh(this.quadGeo, mat);
    mesh.position.set(pos.x, pos.y, pos.z);
    mesh.scale.setScalar(scale);
    mesh.quaternion.copy(this.camera.quaternion);
    this.scene.add(mesh);
    this.billboards.push({ mesh, velocity: vel, age: 0, maxAge, baseScale: scale, grow });
  }

  spawnExplosion(origin: Vec3, radius = 3.5): void {
    if (!this.ready || this.mode === 'off') return;
    const count = this.mode === 'reduced' ? 10 : 24;
    for (let i = 0; i < count; i++) {
      const a = Math.random() * Math.PI * 2, elev = (Math.random() - 0.35) * Math.PI;
      const r = Math.random() * radius * 0.65;
      const dx = Math.cos(a) * Math.cos(elev), dy = Math.sin(elev), dz = Math.sin(a) * Math.cos(elev);
      this.addBillboard(
        this.explosionMat,
        { x: origin.x + dx * r, y: origin.y + dy * r, z: origin.z + dz * r },
        { x: dx * (2.5 + Math.random() * 3.5), y: dy * 2.5 + 1.2, z: dz * (2.5 + Math.random() * 3.5) },
        0.85 + Math.random() * 0.95,
        0.55 + Math.random() * 0.45,
        1.4,
      );
      if (i % 2 === 0) {
        this.addBillboard(
          this.flameMat,
          { x: origin.x + dx * r * 0.5, y: origin.y + dy * r * 0.5, z: origin.z + dz * r * 0.5 },
          { x: dx * 5.2, y: 2.5 + Math.random() * 3.5, z: dz * 5.2 },
          0.26,
          0.45 + Math.random() * 0.35,
          -0.2,
        );
      }
    }
  }

  spawnFizz(pos: Vec3): void {
    if (!this.ready || this.mode === 'off') return;
    for (let i = 0; i < 8; i++) {
      this.addBillboard(
        this.smokeMat,
        { x: pos.x + (Math.random() - 0.5) * 0.6, y: pos.y + Math.random() * 0.3, z: pos.z + (Math.random() - 0.5) * 0.6 },
        { x: (Math.random() - 0.5) * 0.6, y: 0.9 + Math.random() * 0.8, z: (Math.random() - 0.5) * 0.6 },
        0.22,
        0.55 + Math.random() * 0.35,
        0.45,
      );
    }
  }

  spawnBoneMeal(x: number, y: number, z: number): void {
    if (!this.ready || this.mode === 'off') return;
    for (let i = 0; i < 14; i++) {
      this.addBillboard(
        this.growthMat,
        { x: x + 0.15 + Math.random() * 0.7, y: y + 0.15 + Math.random() * 0.75, z: z + 0.15 + Math.random() * 0.7 },
        { x: (Math.random() - 0.5) * 0.45, y: 0.55 + Math.random() * 0.65, z: (Math.random() - 0.5) * 0.45 },
        0.18,
        0.65 + Math.random() * 0.35,
        -0.1,
      );
    }
  }

  private sampleAmbientEmitters(world: VoxelWorld, center: Vec3): void {
    const probes = this.mode === 'reduced' ? 12 : 28;
    const px = Math.floor(center.x), py = Math.floor(center.y), pz = Math.floor(center.z);
    for (let i = 0; i < probes; i++) {
      const x = px + Math.floor((Math.random() - 0.5) * 18);
      const y = py + Math.floor((Math.random() - 0.5) * 10);
      const z = pz + Math.floor((Math.random() - 0.5) * 18);
      if (y < 1 || !world.isLoaded(x, z)) continue;
      const id = world.getBlock(x, y, z);
      if (id === B.torch) {
        const sup = world.supportAt?.(x, y, z) ?? { x: 0, y: -1, z: 0 };
        const wall = sup.y === 0 && (sup.x !== 0 || sup.z !== 0);
        const fx = x + 0.5 - (wall ? sup.x * 0.18 : 0);
        const fy = y + (wall ? 0.80 : 0.68);
        const fz = z + 0.5 - (wall ? sup.z * 0.18 : 0);
        this.addBillboard(this.flameMat, { x: fx, y: fy, z: fz }, { x: (Math.random() - 0.5) * 0.08, y: 0.25 + Math.random() * 0.18, z: (Math.random() - 0.5) * 0.08 }, 0.15, 0.55, -0.08);
        this.addBillboard(this.smokeMat, { x: fx, y: fy + 0.06, z: fz }, { x: (Math.random() - 0.5) * 0.14, y: 0.48 + Math.random() * 0.25, z: (Math.random() - 0.5) * 0.14 }, 0.16, 0.75, 0.35);
      } else if (id === B.furnaceLit) {
        const fx = x + 0.5 + (Math.random() - 0.5) * 0.45;
        const fy = y + 0.25 + Math.random() * 0.35;
        const fz = z + 0.5 + (Math.random() > 0.5 ? 0.54 : -0.54);
        this.addBillboard(this.flameMat, { x: fx, y: fy, z: fz }, { x: 0, y: 0.22 + Math.random() * 0.15, z: 0 }, 0.16, 0.5, -0.05);
        this.addBillboard(this.smokeMat, { x: x + 0.5, y: y + 1.05, z: z + 0.5 }, { x: (Math.random() - 0.5) * 0.18, y: 0.55 + Math.random() * 0.25, z: (Math.random() - 0.5) * 0.18 }, 0.2, 0.85, 0.4);
      } else if (id === B.fire || id === B.lava) {
        if (world.getBlock(x, y + 1, z) === 0 && Math.random() < 0.45) {
          this.addBillboard(this.smokeMat, { x: x + Math.random(), y: y + 0.95, z: z + Math.random() }, { x: (Math.random() - 0.5) * 0.2, y: 0.65 + Math.random() * 0.35, z: (Math.random() - 0.5) * 0.2 }, 0.22, 0.8, 0.35);
        }
      }
    }
  }

  update(dt: number, world?: VoxelWorld, playerPos?: Vec3): void {
    if (!this.ready || this.mode === 'off') return;

    if (world && playerPos) {
      this.sampleClock -= dt;
      if (this.sampleClock <= 0) {
        this.sampleClock = 0.085;
        this.sampleAmbientEmitters(world, playerPos);
      }
    }

    for (let i = this.debris.length - 1; i >= 0; i--) {
      const p = this.debris[i];
      p.age += dt;
      if (p.age >= p.maxAge) {
        this.scene.remove(p.mesh);
        this.debris.splice(i, 1);
        continue;
      }
      p.velocity.y -= 20 * dt;
      const nx = p.mesh.position.x + p.velocity.x * dt;
      const ny = p.mesh.position.y + p.velocity.y * dt;
      const nz = p.mesh.position.z + p.velocity.z * dt;
      if (world && p.velocity.y < 0 && BLOCK_BY_ID.get(world.getBlock(Math.floor(nx), Math.floor(ny - 0.05), Math.floor(nz)))?.collidable) {
        p.velocity.y *= -0.32;
        p.velocity.x *= 0.65;
        p.velocity.z *= 0.65;
      } else {
        p.mesh.position.set(nx, ny, nz);
      }
      p.mesh.rotation.x += p.spin.x * dt;
      p.mesh.rotation.y += p.spin.y * dt;
      p.mesh.rotation.z += p.spin.z * dt;
      const fade = p.age > p.maxAge * 0.7 ? 1 - (p.age - p.maxAge * 0.7) / (p.maxAge * 0.3) : 1;
      p.mesh.scale.setScalar(Math.max(0.01, fade));
    }

    for (let i = this.billboards.length - 1; i >= 0; i--) {
      const b = this.billboards[i];
      b.age += dt;
      if (b.age >= b.maxAge) {
        this.scene.remove(b.mesh);
        this.billboards.splice(i, 1);
        continue;
      }
      b.mesh.position.x += b.velocity.x * dt;
      b.mesh.position.y += b.velocity.y * dt;
      b.mesh.position.z += b.velocity.z * dt;
      b.mesh.quaternion.copy(this.camera.quaternion);
      const t = b.age / b.maxAge;
      const s = Math.max(0.02, b.baseScale * (1 + b.grow * t) * (t > 0.75 ? 1 - (t - 0.75) * 3.2 : 1));
      b.mesh.scale.setScalar(s);
    }
  }

  clear(): void {
    for (const p of this.debris) this.scene.remove(p.mesh);
    this.debris.length = 0;
    for (const b of this.billboards) this.scene.remove(b.mesh);
    this.billboards.length = 0;
  }

  dispose(): void {
    this.clear();
    this.cubeGeo.dispose();
    this.quadGeo.dispose();
    for (const m of this.blockMaterials.values()) m.dispose();
    this.blockMaterials.clear();
    this.flameMat?.dispose();
    this.smokeMat?.dispose();
    this.explosionMat?.dispose();
    this.growthMat?.dispose();
    for (const t of this.textures) t.dispose();
    this.textures.length = 0;
  }
}
