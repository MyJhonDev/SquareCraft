import * as THREE from 'three';
import type { MobKind } from '../entities/mob-types';

/**
 * Build a BoxGeometry with exact Minecraft ModelPart.Cube UV coordinates on a (texW × texH) sheet.
 * Three.js BoxGeometry face order: 0:+X, 1:-X, 2:+Y, 3:-Y, 4:+Z, 5:-Z.
 * In local mob space (+Z forward, +Y up, +X left/east, -X right/west):
 */
export function mcBoxGeometry(
  dx: number, dy: number, dz: number,
  u: number, v: number,
  texW = 64, texH = 32,
  scale = 1 / 16,
  inflate = 0,
): THREE.BufferGeometry {
  const geo = new THREE.BoxGeometry(dx * scale + inflate * 2, dy * scale + inflate * 2, dz * scale + inflate * 2);
  const uv = geo.getAttribute('uv') as THREE.BufferAttribute;

  const setFaceUV = (faceIndex: number, x0: number, y0: number, x1: number, y1: number, flipX = false, flipY = false) => {
    const u0 = (flipX ? x1 : x0) / texW;
    const u1 = (flipX ? x0 : x1) / texW;
    const vTop = 1 - (flipY ? y1 : y0) / texH;
    const vBot = 1 - (flipY ? y0 : y1) / texH;
    const base = faceIndex * 4;
    // BoxGeometry vertex order per face: (0,1), (1,1), (0,0), (1,0)
    uv.setXY(base + 0, u0, vTop);
    uv.setXY(base + 1, u1, vTop);
    uv.setXY(base + 2, u0, vBot);
    uv.setXY(base + 3, u1, vBot);
  };

  // +X (left side), -X (right side), +Y (top), -Y (bottom), +Z (front), -Z (back)
  setFaceUV(0, u + dz + dx, v + dz, u + 2 * dz + dx, v + dz + dy);
  setFaceUV(1, u, v + dz, u + dz, v + dz + dy);
  setFaceUV(2, u + dz, v, u + dz + dx, v + dz, false, true);
  setFaceUV(3, u + dz + dx, v, u + dz + 2 * dx, v + dz);
  setFaceUV(4, u + dz, v + dz, u + dz + dx, v + dz + dy);
  setFaceUV(5, u + 2 * dz + dx, v + dz, u + 2 * dz + 2 * dx, v + dz + dy);

  uv.needsUpdate = true;
  return geo;
}

export const PROCEDURAL_MOB_TEXTURES: Partial<Record<MobKind, string>> = {
  creeper: 'textures/entity/creeper/creeper.png',
  skeleton: 'textures/entity/skeleton/skeleton.png',
  cow: 'textures/entity/cow/cow.png',
  pig: 'textures/entity/pig/pig.png',
  chicken: 'textures/entity/chicken.png',
  cod: 'textures/entity/fish/cod.png',
  squid: 'textures/entity/squid/squid.png',
};

function addBox(
  parent: THREE.Object3D,
  mat: THREE.Material,
  dx: number, dy: number, dz: number,
  u: number, v: number,
  px: number, py: number, pz: number,
  texW = 64, texH = 32,
): THREE.Mesh {
  const mesh = new THREE.Mesh(mcBoxGeometry(dx, dy, dz, u, v, texW, texH), mat);
  mesh.position.set(px / 16, py / 16, pz / 16);
  mesh.castShadow = true;
  mesh.receiveShadow = true;
  parent.add(mesh);
  return mesh;
}

function pivotPart(
  root: THREE.Object3D,
  name: string,
  px: number, py: number, pz: number,
): THREE.Group {
  const g = new THREE.Group();
  g.name = name;
  g.position.set(px / 16, py / 16, pz / 16);
  root.add(g);
  return g;
}

export function buildProceduralMobScene(kind: MobKind, texture: THREE.Texture, bowTexture?: THREE.Texture): THREE.Group {
  const root = new THREE.Group();
  const mat = new THREE.MeshStandardMaterial({
    map: texture,
    roughness: 1,
    metalness: 0,
    alphaTest: 0.35,
  });

  if (kind === 'creeper') {
    const head = pivotPart(root, 'head', 0, 18, 0);
    addBox(head, mat, 8, 8, 8, 0, 0, 0, 4, 0);
    addBox(root, mat, 8, 12, 4, 16, 16, 0, 12, 0);
    // 4 articulated Creeper feet
    const fl = pivotPart(root, 'leftLeg', 2.5, 6, 4);
    addBox(fl, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const fr = pivotPart(root, 'rightLeg', -2.5, 6, 4);
    addBox(fr, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const bl = pivotPart(root, 'leftArm', 2.5, 6, -4);
    addBox(bl, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const br = pivotPart(root, 'rightArm', -2.5, 6, -4);
    addBox(br, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    return root;
  }

  if (kind === 'skeleton') {
    const head = pivotPart(root, 'head', 0, 24, 0);
    addBox(head, mat, 8, 8, 8, 0, 0, 0, 4, 0);
    addBox(root, mat, 8, 12, 4, 16, 16, 0, 18, 0);
    const leftArm = pivotPart(root, 'leftArm', 5, 23, 0);
    addBox(leftArm, mat, 2, 12, 2, 40, 16, 0, -5, 0);
    const rightArm = pivotPart(root, 'rightArm', -5, 23, 0);
    addBox(rightArm, mat, 2, 12, 2, 40, 16, 0, -5, 0);
    if (bowTexture) {
      const bowMat = new THREE.MeshStandardMaterial({ map: bowTexture, alphaTest: 0.4, side: THREE.DoubleSide, roughness: 0.8 });
      const bowMesh = new THREE.Mesh(new THREE.PlaneGeometry(0.55, 0.55), bowMat);
      bowMesh.position.set(0, -0.52, 0.16);
      bowMesh.rotation.set(Math.PI * 0.5, 0, Math.PI * 0.25);
      rightArm.add(bowMesh);
    }
    const leftLeg = pivotPart(root, 'leftLeg', 2, 12, 0);
    addBox(leftLeg, mat, 2, 12, 2, 0, 16, 0, -6, 0);
    const rightLeg = pivotPart(root, 'rightLeg', -2, 12, 0);
    addBox(rightLeg, mat, 2, 12, 2, 0, 16, 0, -6, 0);
    return root;
  }

  if (kind === 'cow') {
    const head = pivotPart(root, 'head', 0, 19, 8);
    addBox(head, mat, 8, 8, 6, 0, 0, 0, 0, 3);
    addBox(head, mat, 1, 3, 1, 22, 0, 4.5, 4, 3);
    addBox(head, mat, 1, 3, 1, 22, 0, -4.5, 4, 3);
    const body = addBox(root, mat, 12, 18, 10, 18, 4, 0, 17, 0);
    body.rotation.x = Math.PI / 2;
    const fl = pivotPart(root, 'leftLeg', 4, 12, 6);
    addBox(fl, mat, 4, 12, 4, 0, 16, 0, -6, 0);
    const fr = pivotPart(root, 'rightLeg', -4, 12, 6);
    addBox(fr, mat, 4, 12, 4, 0, 16, 0, -6, 0);
    const bl = pivotPart(root, 'leftArm', 4, 12, -6);
    addBox(bl, mat, 4, 12, 4, 0, 16, 0, -6, 0);
    const br = pivotPart(root, 'rightArm', -4, 12, -6);
    addBox(br, mat, 4, 12, 4, 0, 16, 0, -6, 0);
    return root;
  }

  if (kind === 'pig') {
    const head = pivotPart(root, 'head', 0, 12, 6);
    addBox(head, mat, 8, 8, 8, 0, 0, 0, 0, 4);
    addBox(head, mat, 4, 3, 1, 16, 16, 0, -1.5, 8.5);
    const body = addBox(root, mat, 10, 16, 8, 28, 8, 0, 10, 0);
    body.rotation.x = Math.PI / 2;
    const fl = pivotPart(root, 'leftLeg', 3, 6, 5);
    addBox(fl, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const fr = pivotPart(root, 'rightLeg', -3, 6, 5);
    addBox(fr, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const bl = pivotPart(root, 'leftArm', 3, 6, -5);
    addBox(bl, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    const br = pivotPart(root, 'rightArm', -3, 6, -5);
    addBox(br, mat, 4, 6, 4, 0, 16, 0, -3, 0);
    return root;
  }

  if (kind === 'chicken') {
    const head = pivotPart(root, 'head', 0, 9, 4);
    addBox(head, mat, 4, 6, 3, 0, 0, 0, 3, 1.5);
    addBox(head, mat, 4, 2, 2, 14, 0, 0, 3, 4); // beak
    addBox(head, mat, 2, 2, 2, 14, 4, 0, 1, 3.2); // red wattle
    const body = addBox(root, mat, 6, 8, 6, 0, 9, 0, 8, 0);
    body.rotation.x = Math.PI / 2;
    const leftWing = pivotPart(root, 'leftArm', 3.5, 11, 0);
    addBox(leftWing, mat, 1, 4, 6, 24, 13, 0.5, -2, 0);
    const rightWing = pivotPart(root, 'rightArm', -3.5, 11, 0);
    addBox(rightWing, mat, 1, 4, 6, 24, 13, -0.5, -2, 0);
    const leftLeg = pivotPart(root, 'leftLeg', 1.5, 5, 1);
    addBox(leftLeg, mat, 3, 5, 3, 26, 0, 0, -2.5, 0);
    const rightLeg = pivotPart(root, 'rightLeg', -1.5, 5, 1);
    addBox(rightLeg, mat, 3, 5, 3, 26, 0, 0, -2.5, 0);
    return root;
  }

  if (kind === 'cod') {
    const head = pivotPart(root, 'head', 0, 3, 3.5);
    addBox(head, mat, 2, 4, 3, 11, 0, 0, 0, 1.5, 32, 32);
    addBox(root, mat, 2, 4, 7, 0, 0, 0, 3, 0, 32, 32);
    // Dorsal + tail fins
    addBox(root, mat, 0.4, 2, 6, 20, -6, 0, 6, 0, 32, 32);
    const tail = pivotPart(root, 'leftLeg', 0, 3, -3.5);
    addBox(tail, mat, 0.4, 4, 4, 22, 3, 0, 0, -2, 32, 32);
    return root;
  }

  // squid
  const head = pivotPart(root, 'head', 0, 14, 0);
  addBox(head, mat, 12, 16, 12, 0, 0, 0, 6, 0);
  for (let i = 0; i < 8; i++) {
    const angle = (i / 8) * Math.PI * 2;
    const tentacle = pivotPart(root, i % 2 === 0 ? 'leftLeg' : 'rightLeg', Math.cos(angle) * 4.5, 8, Math.sin(angle) * 4.5);
    tentacle.rotation.y = -angle;
    addBox(tentacle, mat, 2, 12, 2, 48, 0, 0, -6, 0);
  }
  return root;
}
