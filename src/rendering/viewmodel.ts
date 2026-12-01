import * as THREE from 'three';
import { B, BLOCK_BY_ID, canHoldInOffhand, itemInfo, iconURL } from '../blocks/registry';
import type { Inventory } from '../inventory/inventory';
import type { Player } from '../player/player';
import type { CameraMode } from '../player/perspective';
import type { VoxelMaterials } from './materials';
import type { PlayerAvatar } from './player-avatar';
import { blockGeometry } from './block-geometry';
import { mcBoxGeometry } from './mob-models';
import { damp } from '../utils/math';

export class Viewmodel {
  readonly overlayScene = new THREE.Scene();
  readonly overlayCamera = new THREE.PerspectiveCamera(70, 1, 0.02, 4);
  readonly first = new THREE.Group();
  readonly external = new THREE.Group();
  readonly externalOffhand = new THREE.Group();
  private readonly hand = new THREE.Group();
  private readonly held = new THREE.Group();
  private readonly left = new THREE.Group();
  private readonly offHeld = new THREE.Group();
  private leftArm?: THREE.Mesh;
  private readonly ambient = new THREE.HemisphereLight(0xdce9ff, 0x535043, 1);
  private readonly keyLight = new THREE.DirectionalLight(0xfff2df, 1);
  private arm?: THREE.Mesh;
  private current = 0;
  private models = new Map<number, THREE.Object3D>();
  private textures: THREE.Texture[] = [];
  private bowPullTextures: THREE.Texture[] = [];
  private bowMaterial?: THREE.MeshStandardMaterial;
  private loading = new Map<number, Promise<THREE.Object3D>>();
  onError: (error: Error) => void = error => console.error(error);
  private swing = 0;
  private motion = 0;
  private blockWeight = 0;
  private serial = 0;
  private offhand = 0;
  private offSerial = 0;
  private mode: 'mine' | 'place' | 'attack' = 'place';

  constructor(readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera, readonly materials: VoxelMaterials, readonly avatar: PlayerAvatar) {
    scene.add(camera, this.external, this.externalOffhand);
    this.overlayScene.add(this.overlayCamera, this.ambient, this.keyLight);
    this.keyLight.position.set(-2, 3, 4);
    this.overlayCamera.add(this.first);
    this.first.add(this.hand, this.held, this.left, this.offHeld);
    this.first.visible = this.external.visible = this.externalOffhand.visible = false;
  }

  prepare(): void {
    const rig = this.avatar.rig!;
    this.arm = new THREE.Mesh(this.avatar.armGeometry(), new THREE.MeshStandardMaterial({ map: rig.material.map, roughness: rig.material.roughness, side: THREE.FrontSide }));
    this.hand.add(this.arm);
    this.leftArm = new THREE.Mesh(this.avatar.armGeometry(true), new THREE.MeshStandardMaterial({ map: rig.material.map, roughness: rig.material.roughness, side: THREE.FrontSide }));
    this.left.add(this.leftArm);
    this.hand.position.set(0.46, -0.45, -0.9);
    this.hand.rotation.set(2.5, -0.3, -0.3);
    this.left.position.set(-0.46, -0.45, -0.9);
    this.left.rotation.set(2.5, 0.3, 0.3);
  }

  resize(width: number, height: number): void {
    this.overlayCamera.aspect = Math.max(0.1, width / Math.max(1, height));
    this.overlayCamera.updateProjectionMatrix();
  }

  lighting(light: { sky: number; block: number }, skyIntensity: number, warmHeld: boolean): void {
    const sky = light.sky / 15, emitted = Math.max(light.block / 15, warmHeld ? 0.8 : 0);
    this.ambient.intensity = 0.16 + skyIntensity * sky * 0.65 + emitted * 0.7;
    this.keyLight.intensity = 0.14 + skyIntensity * sky * 0.35 + emitted * 0.65;
    this.keyLight.color.set(warmHeld ? '#ffc27c' : '#fff2df');
  }

  action(mode: 'mine' | 'place' | 'attack'): void {
    this.mode = mode;
    this.swing = 1;
  }

  private model(id: number): Promise<THREE.Object3D> {
    const cached = this.models.get(id); if (cached) return Promise.resolve(cached);
    const loading = this.loading.get(id); if (loading) return loading;
    const promise = this.buildModel(id).finally(() => this.loading.delete(id));
    this.loading.set(id, promise);
    return promise;
  }

  private async loadPixelTex(url: string): Promise<THREE.Texture> {
    const texture = await new THREE.TextureLoader().loadAsync(url);
    texture.magFilter = texture.minFilter = THREE.NearestFilter;
    texture.colorSpace = THREE.SRGBColorSpace;
    this.textures.push(texture);
    return texture;
  }

  private async buildModel(id: number): Promise<THREE.Object3D> {
    const block = BLOCK_BY_ID.get(id);
    if (id === B.shield) {
      const tex = await this.loadPixelTex(iconURL(id));
      const mat = new THREE.MeshStandardMaterial({ map: tex, roughness: 0.75, alphaTest: 0.35 });
      const group = new THREE.Group();
      const plate = new THREE.Mesh(mcBoxGeometry(12, 22, 1, 0, 0, 64, 64, 1 / 24), mat);
      plate.position.set(0, 0.18, -0.05);
      const grip = new THREE.Mesh(mcBoxGeometry(2, 6, 6, 26, 0, 64, 64, 1 / 24), mat);
      grip.position.set(0, 0.18, 0.08);
      plate.castShadow = grip.castShadow = true;
      group.add(plate, grip);
      this.models.set(id, group);
      return group;
    }

    if (id === B.bow) {
      const base = import.meta.env.BASE_URL ?? '/';
      const [t0, p0, p1, p2] = await Promise.all([
        this.loadPixelTex(iconURL(id)),
        this.loadPixelTex(`${base}assets/original/textures/item/bow_pulling_0.png`),
        this.loadPixelTex(`${base}assets/original/textures/item/bow_pulling_1.png`),
        this.loadPixelTex(`${base}assets/original/textures/item/bow_pulling_2.png`),
      ]);
      this.bowPullTextures = [t0, p0, p1, p2];
      const geometry = new THREE.PlaneGeometry(0.72, 0.72);
      geometry.translate(0.18, 0.22, 0);
      this.bowMaterial = new THREE.MeshStandardMaterial({ map: t0, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 });
      const mesh = new THREE.Mesh(geometry, this.bowMaterial);
      mesh.rotation.z = 0.45;
      mesh.castShadow = true;
      this.models.set(id, mesh);
      return mesh;
    }

    let mesh: THREE.Mesh;
    if (block && (block.render !== 'cross' || block.shape === 'torch')) {
      mesh = new THREE.Mesh(
        blockGeometry(id),
        block.render === 'blend' ? this.materials.blend : block.render === 'cutout' || block.shape === 'torch' ? this.materials.cutout : this.materials.opaque,
      );
      if (block.shape === 'torch') {
        mesh.scale.setScalar(0.62); mesh.rotation.set(0.12, -0.42, 0.08); mesh.position.set(0, 0.22, 0);
      } else {
        mesh.scale.setScalar(0.32); mesh.rotation.set(0.08, -0.35, 0.04); mesh.position.y = 0.17;
      }
    } else {
      const texture = await this.loadPixelTex(iconURL(id));
      const itemTool=itemInfo(id).tool,toolType=itemTool?.type??'';
      const tool=['pickaxe','axe','shovel','hoe'].includes(toolType),size=itemTool?0.7:0.48;
      const geometry = new THREE.PlaneGeometry(size,size);
      // Pickaxes, axes and shovels are held with the grip near the lower-right
      // hand and the working head pointing forward/up toward the crosshair.
      geometry.translate(tool?0.14:itemTool?0.22:0,tool?0.16:itemTool?0.22:0.23,0);
      const material = new THREE.MeshStandardMaterial({ map: texture, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.7 });
      mesh = new THREE.Mesh(geometry, material);
      mesh.rotation.z = tool?Math.PI*0.5:itemTool?0.55:0;
      mesh.position.y = 0;
    }
    mesh.castShadow = true;
    this.models.set(id, mesh);
    return mesh;
  }

  update(
    player: Player | undefined,
    inventory: Inventory | undefined,
    mode: CameraMode,
    dt: number,
    time: number,
    mining: boolean,
    bowPull = 0,
    shieldBlocking = false,
  ): void {
    const visible = !!player && player.mode !== 'spectator';
    this.first.visible = visible && mode === 'first';
    this.external.visible = visible && mode !== 'first';
    this.externalOffhand.visible = visible && mode !== 'first';
    if (!player) return;

    const rawOff = inventory?.offhand?.id ?? 0;
    const offhand = rawOff && canHoldInOffhand(rawOff) ? rawOff : 0;
    this.left.visible = this.offHeld.visible = offhand > 0;
    if (offhand !== this.offhand) {
      this.offhand = offhand;
      const serial = ++this.offSerial;
      this.offHeld.clear();
      this.externalOffhand.clear();
      if (offhand) {
        void this.model(offhand).then(obj => {
          if (serial === this.offSerial) {
            this.offHeld.add(obj.clone());
            this.externalOffhand.add(obj.clone());
          }
        }).catch(error => this.onError(error instanceof Error ? error : new Error(String(error))));
      }
    }

    const id = inventory?.current?.id ?? 0;
    if (id !== this.current) {
      this.current = id;
      const serial = ++this.serial;
      this.held.clear();
      this.external.clear();
      if (id) {
        void this.model(id).then(obj => {
          if (serial === this.serial) this.held.add(obj);
        }).catch(error => this.onError(error instanceof Error ? error : new Error(String(error))));
      }
    }
    const model = this.models.get(id);
    if (model) {
      if (mode === 'first' && model.parent !== this.held) this.held.add(model);
      else if (mode !== 'first' && model.parent !== this.external) this.external.add(model);
    }

    // Update bow pulling stage texture dynamically!
    if (id === B.bow && this.bowMaterial && this.bowPullTextures.length === 4) {
      const stage = bowPull <= 0 ? 0 : bowPull < 0.45 ? 1 : bowPull < 0.85 ? 2 : 3;
      if (this.bowMaterial.map !== this.bowPullTextures[stage]) {
        this.bowMaterial.map = this.bowPullTextures[stage];
        this.bowMaterial.needsUpdate = true;
      }
    }

    this.swing = Math.max(0, this.swing - dt * 4);
    this.motion = damp(this.motion, Math.min(1, Math.hypot(player.velocity.x, player.velocity.z) / 4.3), 10, dt);
    this.blockWeight = damp(this.blockWeight, shieldBlocking ? 1 : 0, 14, dt);

    const bob = Math.sin(player.distanceWalked * 3.4) * 0.013 * this.motion * (player.sprinting ? 1.5 : 1);
    const minePhase=((time*2.8)%1+1)%1,mineStroke=mining?Math.sin(minePhase*Math.PI):0;
    const swing = mining ? mineStroke : Math.sin(this.swing * Math.PI) * (this.mode === 'place' ? 0.16 : 0.42);
    const horizontal = Math.min(1, this.overlayCamera.aspect / 1.55), size = Math.min(1, this.overlayCamera.aspect / 1.15), idle = Math.sin(time * 1.7) * 0.008;

    const mainShieldBlock = id === B.shield ? this.blockWeight : 0;
    const offShieldBlock = offhand === B.shield ? this.blockWeight : 0;
    const bowShake = bowPull >= 0.95 ? Math.sin(time * 42) * 0.005 : 0;

    this.hand.position.set(
      0.46 * horizontal - mainShieldBlock * 0.18 - bowPull * 0.08 + bowShake,
      -0.45 + bob - (player.crouching ? 0.02 : 0) + mainShieldBlock * 0.16 + bowPull * 0.08 + mineStroke * 0.035,
      -0.9 - (player.bodyWet ? 0.04 : 0) + bowPull * 0.12 + mainShieldBlock * 0.08 - mineStroke * 0.11,
    );
    this.hand.rotation.set(2.5 + swing * 0.55 - bowPull * 0.25, -0.3 + idle + mainShieldBlock * 0.45, -0.3 + swing * 0.18);
    this.hand.scale.setScalar(Math.min(1, Math.sqrt(this.overlayCamera.aspect)));

    this.held.position.copy(this.hand.position);
    this.held.position.z -= 0.04 + mineStroke * 0.025;
    if (id === B.shield) {
      this.held.rotation.set(0.08 - mainShieldBlock * 0.12, -0.38 + mainShieldBlock * 0.42, 0.05);
    } else {
      this.held.rotation.set(-swing * 0.55 - bowPull * 0.15, bowPull * 0.18, -swing * 0.28);
    }
    this.held.scale.setScalar(size);

    this.left.position.set(
      -0.46 * horizontal + offShieldBlock * 0.22,
      -0.45 - bob + offShieldBlock * 0.18,
      -0.9 + offShieldBlock * 0.10,
    );
    this.left.rotation.set(2.5 - idle, 0.3 - offShieldBlock * 0.45, 0.3);
    this.left.scale.copy(this.hand.scale);

    this.offHeld.position.copy(this.left.position);
    this.offHeld.position.z -= 0.04;
    if (offhand === B.shield) {
      this.offHeld.rotation.set(0.08 - offShieldBlock * 0.12, 0.38 - offShieldBlock * 0.42, -0.05);
    } else {
      this.offHeld.rotation.set(0, 0, 0);
    }
    this.offHeld.scale.setScalar(size);

    const wrist = this.avatar.wrist();
    if (wrist) {
      this.external.position.copy(wrist.position);
      this.external.quaternion.copy(wrist.quaternion);
      this.external.rotateX(-0.4);
    }
    const leftWrist = this.avatar.wrist(true);
    if (leftWrist) {
      this.externalOffhand.position.copy(leftWrist.position);
      this.externalOffhand.quaternion.copy(leftWrist.quaternion);
      this.externalOffhand.rotateX(-0.4);
    }
  }

  dispose(): void {
    ++this.serial; ++this.offSerial;
    this.overlayCamera.remove(this.first);
    this.scene.remove(this.external, this.externalOffhand);
    for (const arm of [this.arm, this.leftArm]) {
      arm?.geometry.dispose();
      (arm?.material as THREE.Material)?.dispose();
    }
    for (const [id, model] of this.models) {
      model.traverse(node => {
        const m = node as THREE.Mesh;
        if (!m.isMesh) return;
        m.geometry.dispose();
        const b = BLOCK_BY_ID.get(id);
        if (!b || (b.render === 'cross' && b.shape !== 'torch')) (m.material as THREE.Material).dispose();
      });
    }
    for (const texture of this.textures) texture.dispose();
    this.models.clear();
    this.overlayScene.clear();
  }
}
