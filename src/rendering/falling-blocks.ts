import * as THREE from 'three';
import { B, BLOCKS } from '../blocks/registry';
import type { FallingBlock, PrimedTNT } from '../world/simulation';
import type { VoxelMaterials } from './materials';
import { blockGeometry } from './block-geometry';

export class FallingBlockRenderer {
  private meshes = new Map<number, THREE.InstancedMesh>();
  private tntMesh: THREE.InstancedMesh;
  private tntFlashMesh: THREE.InstancedMesh;
  private tntFlashMaterial: THREE.MeshBasicMaterial;
  private transform = new THREE.Object3D();

  constructor(readonly scene: THREE.Scene, materials: VoxelMaterials) {
    for (const b of BLOCKS.filter(b => b.falling)) {
      const mesh = new THREE.InstancedMesh(blockGeometry(b.id), materials.opaque, 256);
      mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
      mesh.count = 0; mesh.frustumCulled = false; mesh.castShadow = true; mesh.receiveShadow = true;
      this.meshes.set(b.id, mesh); scene.add(mesh);
    }
    const tntGeo = blockGeometry(B.tnt);
    this.tntMesh = new THREE.InstancedMesh(tntGeo, materials.opaque, 64);
    this.tntMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tntMesh.count = 0; this.tntMesh.frustumCulled = false; this.tntMesh.castShadow = true;
    this.tntFlashMaterial = new THREE.MeshBasicMaterial({ color: 0xffffff });
    this.tntFlashMesh = new THREE.InstancedMesh(tntGeo, this.tntFlashMaterial, 64);
    this.tntFlashMesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);
    this.tntFlashMesh.count = 0; this.tntFlashMesh.frustumCulled = false;
    scene.add(this.tntMesh, this.tntFlashMesh);
  }

  update(blocks: readonly FallingBlock[], primedTnt: readonly PrimedTNT[] = []): void {
    for (const mesh of this.meshes.values()) mesh.count = 0;
    this.transform.scale.setScalar(1);
    for (const f of blocks) {
      const mesh = this.meshes.get(f.id);
      if (!mesh || mesh.count >= 256) continue;
      this.transform.position.set(f.position.x, f.position.y + 0.5, f.position.z);
      this.transform.updateMatrix();
      mesh.setMatrixAt(mesh.count++, this.transform.matrix);
    }
    for (const mesh of this.meshes.values()) if (mesh.count) mesh.instanceMatrix.needsUpdate = true;

    this.tntMesh.count = 0;
    this.tntFlashMesh.count = 0;
    for (const t of primedTnt) {
      if (this.tntMesh.count + this.tntFlashMesh.count >= 64) break;
      const flash = Math.floor(t.fuse * 5) % 2 === 0 || (t.fuse < 0.6 && Math.floor(t.fuse * 14) % 2 === 0);
      const swell = t.fuse < 0.7 ? 1 + (0.7 - t.fuse) * 0.25 : 1;
      this.transform.position.set(t.position.x, t.position.y + 0.5 * swell, t.position.z);
      this.transform.scale.setScalar(swell);
      this.transform.updateMatrix();
      const target = flash ? this.tntFlashMesh : this.tntMesh;
      target.setMatrixAt(target.count++, this.transform.matrix);
    }
    this.tntMesh.instanceMatrix.needsUpdate = true;
    this.tntFlashMesh.instanceMatrix.needsUpdate = true;
  }

  dispose(): void {
    for (const mesh of this.meshes.values()) {
      this.scene.remove(mesh); mesh.geometry.dispose(); mesh.dispose();
    }
    this.meshes.clear();
    this.scene.remove(this.tntMesh, this.tntFlashMesh);
    this.tntMesh.geometry.dispose();
    this.tntMesh.dispose();
    this.tntFlashMesh.dispose();
    this.tntFlashMaterial.dispose();
  }
}
