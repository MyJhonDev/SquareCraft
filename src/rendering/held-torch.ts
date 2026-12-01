import * as THREE from 'three';
import { B, textureURL } from '../blocks/registry';
import { torchQuads } from '../blocks/torch-shape';
import type { Inventory } from '../inventory/inventory';
import type { Player } from '../player/player';

export interface HeldLightSpec {
  color: number;
  intensity: number;
  distance: number;
  flicker: number;
}

const HELD_LIGHT_SPECS: Record<number, HeldLightSpec> = {
  [B.torch]:          { color: 0xffbb70, intensity: 5.8, distance: 13.5, flicker: 0.08 },
  [B.glowstone]:      { color: 0xffe29a, intensity: 6.8, distance: 15.5, flicker: 0.01 },
  [B.shroomlight]:    { color: 0xffd084, intensity: 6.6, distance: 15.0, flicker: 0.02 },
  [B.lavaBucket]:     { color: 0xff7e30, intensity: 6.5, distance: 14.5, flicker: 0.09 },
  [B.lava]:           { color: 0xff7e30, intensity: 6.5, distance: 14.5, flicker: 0.09 },
  [B.furnaceLit]:     { color: 0xff9d52, intensity: 5.2, distance: 12.5, flicker: 0.06 },
  [B.fire]:           { color: 0xff9d52, intensity: 5.5, distance: 13.0, flicker: 0.09 },
};

export function heldLightSpecForInventory(inventory: Inventory | undefined): HeldLightSpec | null {
  if (!inventory) return null;
  const mainSpec = inventory.current ? HELD_LIGHT_SPECS[inventory.current.id] : undefined;
  const offSpec = inventory.offhand ? HELD_LIGHT_SPECS[inventory.offhand.id] : undefined;
  if (mainSpec && offSpec) return mainSpec.intensity >= offSpec.intensity ? mainSpec : offSpec;
  return mainSpec ?? offSpec ?? null;
}

export class HeldTorch {
  readonly light = new THREE.PointLight(0xffbb70, 0, 14, 1.55);
  private readonly group = new THREE.Group();
  private texture?: THREE.Texture;
  private material?: THREE.MeshBasicMaterial;
  private geometries: THREE.BufferGeometry[] = [];
  private clock = 0;

  constructor(readonly scene: THREE.Scene, readonly camera: THREE.PerspectiveCamera) {
    scene.add(this.light, this.group);
    // Point-light shadows render six depth faces and can stall mobile GPUs when a torch is equipped.
    // The light still illuminates nearby geometry, but the player-held light is intentionally unshadowed.
    this.light.castShadow = false;
    this.light.shadow.mapSize.set(256, 256);
    this.light.shadow.bias = -0.0005;
    this.light.shadow.normalBias = 0.03;
    this.light.shadow.camera.near = 0.15;
    this.light.shadow.camera.far = 16;
  }

  async load(): Promise<void> {
    this.texture = await new THREE.TextureLoader().loadAsync(textureURL('torch'));
    this.texture.magFilter = this.texture.minFilter = THREE.NearestFilter;
    this.texture.colorSpace = THREE.SRGBColorSpace;
    this.material = new THREE.MeshBasicMaterial({ map: this.texture, vertexColors: true });
    const geometry = new THREE.BufferGeometry(), positions: number[] = [], normals: number[] = [], uv: number[] = [], colors: number[] = [], indices: number[] = [];
    for (const q of torchQuads()) {
      const base = positions.length / 3, shade = q.face === 'top' ? 1 : q.face === 'bottom' ? 0.68 : Math.abs(q.normal[0]) > 0.5 ? 0.84 : 0.93;
      for (let i = 0; i < 4; i++) {
        positions.push((q.points[i][0] - 0.5) * 0.62, (q.points[i][1] - 0.25) * 0.62, (q.points[i][2] - 0.5) * 0.62);
        normals.push(...q.normal); uv.push(...q.uv[i]); colors.push(shade, shade, shade);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    geometry.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    geometry.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    geometry.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    geometry.setIndex(indices);
    this.geometries.push(geometry);
    this.group.add(new THREE.Mesh(geometry, this.material));
    this.group.visible = false;
  }

  update(
    player: Player | undefined,
    inventory: Inventory | undefined,
    wrist?: { position: THREE.Vector3; quaternion: THREE.Quaternion },
    showMesh = true,
    dt = 0.016,
  ): void {
    this.clock += dt;
    const active = !!player && player.mode !== 'spectator';
    const spec = active ? heldLightSpecForInventory(inventory) : null;
    const offhandTorch = active && inventory?.offhand?.id === B.torch;
    this.group.visible = offhandTorch && showMesh;

    if (!spec || !player || (player.headSubmerged && inventory?.current?.id !== B.glowstone && inventory?.current?.id !== B.shroomlight)) {
      this.light.intensity = 0;
      this.light.castShadow = false;
      return;
    }

    const flicker = 1 + (Math.sin(this.clock * 11.3) * 0.6 + Math.sin(this.clock * 23.7) * 0.4) * spec.flicker;
    this.light.color.setHex(spec.color);
    this.light.distance = spec.distance;
    this.light.intensity = spec.intensity * flicker;
    this.light.castShadow = false;

    if (offhandTorch) {
      this.group.quaternion.copy(this.camera.quaternion);
      this.group.position.set(-0.36, -0.37, -0.62).applyQuaternion(this.camera.quaternion).add(this.camera.position);
      this.group.rotation.z += 0.12;
      if (wrist) {
        this.group.position.copy(wrist.position);
        this.group.quaternion.copy(wrist.quaternion);
        this.group.rotateX(-0.4);
      }
    }
    this.light.position.set(player.position.x, player.position.y + Math.min(1.3, player.height - 0.15), player.position.z);
  }

  dispose(): void {
    this.scene.remove(this.group, this.light);
    for (const g of this.geometries) g.dispose();
    this.material?.dispose();
    this.texture?.dispose();
    this.light.shadow.map?.dispose();
  }
}
