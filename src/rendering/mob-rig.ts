import * as THREE from 'three';
import type { GLTF } from 'three/addons/loaders/GLTFLoader.js';
import type { MobKind } from '../entities/mob-types';

export type MobJointName =
  | 'body'
  | 'head'
  | 'leftArm'
  | 'rightArm'
  | 'leftLeg'
  | 'rightLeg'
  | 'frontLeftLeg'
  | 'frontRightLeg'
  | 'backLeftLeg'
  | 'backRightLeg'
  | 'leftWing'
  | 'rightWing'
  | 'arms'
  | 'tailFin'
  | 'leftFin'
  | 'rightFin'
  | 'tentacle0'
  | 'tentacle1'
  | 'tentacle2'
  | 'tentacle3'
  | 'tentacle4'
  | 'tentacle5'
  | 'tentacle6'
  | 'tentacle7';

export const MOB_GLB_FILES: Record<MobKind, string> = {
  sheep: 'minecraft-sheep.glb',
  zombie: 'minecraft-zombie.glb',
  villager: 'minecraft-villager.glb',
  creeper: 'minecraft_creeper.glb',
  skeleton: 'minecraft_-_skeleton.glb',
  cow: 'minecraft_-_cow.glb',
  pig: 'minecraft_-_pig.glb',
  chicken: 'minecraft_-_chicken.glb',
  squid: 'minecraft_-_squid.glb',
  cod: 'minecraft_-_cod.glb',
};

export const MOB_TARGET_HEIGHT: Record<MobKind, number> = {
  sheep: 1.32,
  zombie: 1.95,
  villager: 1.95,
  creeper: 1.70,
  skeleton: 1.95,
  cow: 1.42,
  pig: 0.95,
  chicken: 0.74,
  squid: 1.35,
  cod: 0.34,
};

type VertexRange = readonly [start: number, endInclusive: number];

interface PartSpec {
  joint: MobJointName;
  meshMatch?: RegExp;
  ranges?: readonly VertexRange[];
  /** Pivot in raw GLTF scene world coordinates (before canonical centering/scaling/yawFix). */
  rawPivot: readonly [number, number, number];
  /** Optional rest yaw around Y (used for radial squid tentacles). */
  restYaw?: number;
}

interface RigSpec {
  yawFix: number;
  parts: readonly PartSpec[];
}

/**
 * Inspected anatomical joint definitions for every `.glb` in `public/assets/models/`.
 * After canonicalization, every mob stands with `min.y = 0`, scaled to `MOB_TARGET_HEIGHT[kind]`,
 * and faces `+Z` (matching `MobSystem` movement `sin(yaw), cos(yaw)`).
 */
const RIG_SPECS: Record<MobKind, RigSpec> = {
  sheep: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[0, 23]], rawPivot: [0, 2.42, -1.98] },
      { joint: 'head', ranges: [[24, 47]], rawPivot: [0, 5.0, 4.02] },
      { joint: 'frontRightLeg', ranges: [[48, 71]], rawPivot: [-3, -0.58, 3.02] },
      { joint: 'frontLeftLeg', ranges: [[72, 95]], rawPivot: [3, -0.58, 3.02] },
      { joint: 'backRightLeg', ranges: [[96, 119]], rawPivot: [-3, -0.58, -8.98] },
      { joint: 'backLeftLeg', ranges: [[120, 143]], rawPivot: [3, -0.58, -8.98] },
    ],
  },
  cow: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[0, 23]], rawPivot: [0, 0, 0] },
      { joint: 'head', ranges: [[24, 95]], rawPivot: [0, 3, 9] },
      { joint: 'frontRightLeg', ranges: [[96, 119]], rawPivot: [-4, -5, 7] },
      { joint: 'frontLeftLeg', ranges: [[120, 143]], rawPivot: [4, -5, 7] },
      { joint: 'backRightLeg', ranges: [[144, 167]], rawPivot: [-4, -5, -7] },
      { joint: 'backLeftLeg', ranges: [[168, 191]], rawPivot: [4, -5, -7] },
    ],
  },
  pig: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[24, 47]], rawPivot: [0, 2, -3] },
      { joint: 'head', ranges: [[0, 23], [48, 67]], rawPivot: [0, 4, 3] },
      { joint: 'frontRightLeg', ranges: [[68, 91]], rawPivot: [-3, -2, 2] },
      { joint: 'frontLeftLeg', ranges: [[92, 115]], rawPivot: [3, -2, 2] },
      { joint: 'backRightLeg', ranges: [[116, 139]], rawPivot: [-3, -2, -10] },
      { joint: 'backLeftLeg', ranges: [[140, 163]], rawPivot: [3, -2, -10] },
    ],
  },
  chicken: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[0, 23]], rawPivot: [0, 0.5, -2] },
      { joint: 'leftWing', ranges: [[24, 47]], rawPivot: [3, 3.5, -2] },
      { joint: 'rightWing', ranges: [[112, 135]], rawPivot: [-3, 3.5, -2] },
      { joint: 'head', ranges: [[48, 111]], rawPivot: [0, 2.0, 2.5] },
      { joint: 'rightLeg', ranges: [[136, 155]], rawPivot: [-1.5, -2.5, -1.0] },
      { joint: 'leftLeg', ranges: [[156, 175]], rawPivot: [1.5, -2.5, -1.0] },
    ],
  },
  skeleton: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[0, 23]], rawPivot: [0, 2, 0] },
      { joint: 'head', ranges: [[24, 47]], rawPivot: [0, 8, 0] },
      { joint: 'rightArm', ranges: [[48, 71]], rawPivot: [-5, 7, 0] },
      { joint: 'leftArm', ranges: [[72, 95]], rawPivot: [5, 7, 0] },
      { joint: 'leftLeg', ranges: [[96, 119]], rawPivot: [2, -4, 0] },
      { joint: 'rightLeg', ranges: [[120, 143]], rawPivot: [-2, -4, 0] },
    ],
  },
  squid: {
    yawFix: 0,
    parts: [
      { joint: 'body', ranges: [[0, 23]], rawPivot: [0, 8.13, 0] },
      { joint: 'tentacle0', ranges: [[24, 47]], rawPivot: [-3.5, 1.0, 3.5], restYaw: Math.atan2(-1, 1) },
      { joint: 'tentacle1', ranges: [[48, 71]], rawPivot: [0, 1.0, 5.0], restYaw: Math.atan2(0, 1) },
      { joint: 'tentacle2', ranges: [[72, 95]], rawPivot: [3.5, 1.0, 3.5], restYaw: Math.atan2(1, 1) },
      { joint: 'tentacle3', ranges: [[96, 119]], rawPivot: [-5.0, 1.0, 0], restYaw: Math.atan2(-1, 0) },
      { joint: 'tentacle4', ranges: [[120, 143]], rawPivot: [-3.5, 1.0, -3.5], restYaw: Math.atan2(-1, -1) },
      { joint: 'tentacle5', ranges: [[144, 167]], rawPivot: [0, 1.0, -5.0], restYaw: Math.atan2(0, -1) },
      { joint: 'tentacle6', ranges: [[168, 191]], rawPivot: [3.5, 1.0, -3.5], restYaw: Math.atan2(1, -1) },
      { joint: 'tentacle7', ranges: [[192, 215]], rawPivot: [5.0, 1.0, 0], restYaw: Math.atan2(1, 0) },
    ],
  },
  zombie: {
    // Raw GLTF faces -Z; yawFix = PI flips into +Z forward (so raw +X becomes canonical -X = right side)
    yawFix: Math.PI,
    parts: [
      { joint: 'body', meshMatch: /^Object_7$/, rawPivot: [0, 1.83, 0] },
      { joint: 'head', meshMatch: /^Object_(10|13)$/, rawPivot: [0, 2.435, 0] },
      { joint: 'rightArm', meshMatch: /^Object_16$/, rawPivot: [0.507, 2.232, 0] },
      { joint: 'leftArm', meshMatch: /^Object_19$/, rawPivot: [-0.507, 2.232, 0] },
      { joint: 'rightLeg', meshMatch: /^Object_22$/, rawPivot: [0.193, 1.218, 0] },
      { joint: 'leftLeg', meshMatch: /^Object_25$/, rawPivot: [-0.193, 1.218, 0] },
    ],
  },
  villager: {
    yawFix: Math.PI,
    parts: [
      { joint: 'body', meshMatch: /^Object_(13|16)$/, rawPivot: [0, 1.13, 0] },
      { joint: 'head', meshMatch: /^Object_(7|10)$/, rawPivot: [0, 1.5, 0] },
      { joint: 'arms', meshMatch: /^Object_(20|22|25)$/, rawPivot: [0, 1.38, 0] },
      { joint: 'rightLeg', meshMatch: /^Object_28$/, rawPivot: [0.125, 0.75, 0] },
      { joint: 'leftLeg', meshMatch: /^Object_31$/, rawPivot: [-0.125, 0.75, 0] },
    ],
  },
  creeper: {
    yawFix: Math.PI,
    parts: [
      { joint: 'body', meshMatch: /^Object_5$/, rawPivot: [0, 12, 0] },
      { joint: 'head', meshMatch: /^Object_8$/, rawPivot: [0, 18, 0] },
      // Raw z < 0 is front (-Z -> +Z after PI); raw x > 0 becomes -X (right) after PI
      { joint: 'frontRightLeg', meshMatch: /^Object_17$/, rawPivot: [2, 6, -4] },
      { joint: 'frontLeftLeg', meshMatch: /^Object_20$/, rawPivot: [-2, 6, -4] },
      { joint: 'backRightLeg', meshMatch: /^Object_11$/, rawPivot: [2, 6, 4] },
      { joint: 'backLeftLeg', meshMatch: /^Object_14$/, rawPivot: [-2, 6, 4] },
    ],
  },
  cod: {
    yawFix: 0,
    parts: [
      { joint: 'body', meshMatch: /^body(_mesh)?$/, rawPivot: [0, 0.125, 0] },
      { joint: 'head', meshMatch: /^head(_mesh)?$/, rawPivot: [0, 0.125, 0.21875] },
      { joint: 'tailFin', meshMatch: /^tailFin(_mesh)?$/, rawPivot: [0, 0.125, -0.21875] },
      { joint: 'leftFin', meshMatch: /^leftFin(_mesh)?$/, rawPivot: [0.0625, 0.0625, 0.125] },
      { joint: 'rightFin', meshMatch: /^rightFin(_mesh)?$/, rawPivot: [-0.0625, 0.0625, 0.125] },
    ],
  },
};

function prepareMobMaterial(rawMat: THREE.Material): THREE.MeshStandardMaterial {
  const src = rawMat as THREE.MeshStandardMaterial;
  const mat = src.isMeshStandardMaterial ? src.clone() : new THREE.MeshStandardMaterial();
  if (mat.map) {
    mat.map.colorSpace = THREE.SRGBColorSpace;
    mat.map.magFilter = THREE.NearestFilter;
    mat.map.minFilter = THREE.NearestFilter;
    mat.map.generateMipmaps = false;
    mat.map.needsUpdate = true;
  }
  mat.metalness = 0;
  mat.roughness = 1;
  // Crisp cutout alpha instead of translucent sorting so ribs/legs/fins write clean depth & shadows
  mat.transparent = false;
  mat.alphaTest = 0.35;
  mat.depthWrite = true;
  mat.side = THREE.DoubleSide;
  return mat;
}

function inRanges(v: number, ranges: readonly VertexRange[]): boolean {
  for (const [a, b] of ranges) if (v >= a && v <= b) return true;
  return false;
}

function extractSubGeometry(
  source: THREE.BufferGeometry,
  ranges: readonly VertexRange[] | undefined,
  toCanonical: (v: THREE.Vector3) => void,
  rotateNormal: (n: THREE.Vector3) => void,
  pivotCanonical: THREE.Vector3,
  restYaw: number,
): THREE.BufferGeometry | null {
  const posAttr = source.getAttribute('position');
  const normAttr = source.getAttribute('normal');
  const uvAttr = source.getAttribute('uv');
  const indexAttr = source.getIndex();
  const triVerts: number[] = [];

  if (indexAttr) {
    for (let i = 0; i < indexAttr.count; i += 3) {
      const a = indexAttr.getX(i), b = indexAttr.getX(i + 1), c = indexAttr.getX(i + 2);
      if (!ranges || (inRanges(a, ranges) && inRanges(b, ranges) && inRanges(c, ranges))) {
        triVerts.push(a, b, c);
      }
    }
  } else {
    for (let i = 0; i < posAttr.count; i += 3) {
      if (!ranges || (inRanges(i, ranges) && inRanges(i + 1, ranges) && inRanges(i + 2, ranges))) {
        triVerts.push(i, i + 1, i + 2);
      }
    }
  }
  if (triVerts.length === 0) return null;

  const remap = new Map<number, number>();
  const positions: number[] = [];
  const normals: number[] = [];
  const uvs: number[] = [];
  const indices: number[] = [];
  const p = new THREE.Vector3();
  const n = new THREE.Vector3();
  const cosY = Math.cos(-restYaw);
  const sinY = Math.sin(-restYaw);

  for (const oldIdx of triVerts) {
    let nextIdx = remap.get(oldIdx);
    if (nextIdx === undefined) {
      nextIdx = remap.size;
      remap.set(oldIdx, nextIdx);

      p.fromBufferAttribute(posAttr, oldIdx);
      toCanonical(p);
      p.sub(pivotCanonical);
      if (restYaw !== 0) {
        const rx = p.x * cosY + p.z * sinY;
        const rz = -p.x * sinY + p.z * cosY;
        p.x = rx;
        p.z = rz;
      }
      positions.push(p.x, p.y, p.z);

      if (normAttr) {
        n.fromBufferAttribute(normAttr, oldIdx);
        rotateNormal(n);
        if (restYaw !== 0) {
          const nx = n.x * cosY + n.z * sinY;
          const nz = -n.x * sinY + n.z * cosY;
          n.x = nx;
          n.z = nz;
        }
        n.normalize();
        normals.push(n.x, n.y, n.z);
      }

      if (uvAttr) {
        uvs.push(uvAttr.getX(oldIdx), uvAttr.getY(oldIdx));
      }
    }
    indices.push(nextIdx);
  }

  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
  if (normals.length > 0) out.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
  else out.computeVertexNormals();
  if (uvs.length > 0) out.setAttribute('uv', new THREE.Float32BufferAttribute(uvs, 2));
  out.setIndex(indices);
  out.computeBoundingBox();
  out.computeBoundingSphere();
  return out;
}

function buildSkeletonBow(bowTexture: THREE.Texture): THREE.Group {
  const group = new THREE.Group();
  group.name = 'skeletonBow';
  const mat = new THREE.MeshStandardMaterial({
    map: bowTexture,
    alphaTest: 0.4,
    transparent: false,
    side: THREE.DoubleSide,
    roughness: 0.85,
    metalness: 0,
  });
  // Slight multi-slice thickness so the bow reads as a crisp 3D voxel weapon from all angles
  for (const offset of [-0.014, 0, 0.014]) {
    const slice = new THREE.Mesh(new THREE.PlaneGeometry(0.54, 0.54), mat);
    slice.position.z = offset;
    slice.castShadow = true;
    group.add(slice);
  }
  // Positioned at Skeleton's right hand (-X arm tip), pointing forward (+Z) when arm aims
  group.position.set(0, -0.56, 0.14);
  group.rotation.set(Math.PI * 0.5, Math.PI * 0.5, -Math.PI * 0.25);
  return group;
}

/**
 * Builds an articulated canonical template scene from a loaded `.glb` asset.
 * Every returned joint child is named `joint:<MobJointName>` so cloned instances bind in O(N).
 */
export function buildArticulatedMobTemplate(
  kind: MobKind,
  gltf: GLTF,
  bowTexture?: THREE.Texture,
): THREE.Group {
  const spec = RIG_SPECS[kind];
  gltf.scene.updateMatrixWorld(true);

  const worldMeshes: Array<{ name: string; geo: THREE.BufferGeometry; mat: THREE.MeshStandardMaterial; isWool: boolean }> = [];
  const materialCache = new Map<THREE.Material, THREE.MeshStandardMaterial>();
  const rawBounds = new THREE.Box3();
  const tempPos = new THREE.Vector3();

  gltf.scene.traverse(obj => {
    const mesh = obj as THREE.Mesh;
    if (!mesh.isMesh) return;
    const baked = mesh.geometry.clone();
    baked.applyMatrix4(mesh.matrixWorld);
    const pos = baked.getAttribute('position');
    for (let i = 0; i < pos.count; i++) {
      tempPos.fromBufferAttribute(pos, i);
      rawBounds.expandByPoint(tempPos);
    }
    const rawMat = Array.isArray(mesh.material) ? mesh.material[0] : mesh.material;
    let stdMat = materialCache.get(rawMat);
    if (!stdMat) {
      stdMat = prepareMobMaterial(rawMat);
      materialCache.set(rawMat, stdMat);
    }
    const isWool = kind === 'sheep' && /fur/i.test(`${mesh.name} ${mesh.parent?.name ?? ''}`);
    worldMeshes.push({ name: mesh.name, geo: baked, mat: stdMat, isWool });
  });

  const rawBodyBounds = new THREE.Box3();
  const bodyPart = spec.parts.find(p => p.joint === 'body');
  if (bodyPart) {
    for (const wm of worldMeshes) {
      if (wm.isWool) continue;
      if (bodyPart.meshMatch && !bodyPart.meshMatch.test(wm.name)) continue;
      const pos = wm.geo.getAttribute('position');
      for (let i = 0; i < pos.count; i++) {
        if (bodyPart.ranges && !inRanges(i, bodyPart.ranges)) continue;
        tempPos.fromBufferAttribute(pos, i);
        rawBodyBounds.expandByPoint(tempPos);
      }
    }
  }
  const rawCenter = (rawBodyBounds.isEmpty() ? rawBounds : rawBodyBounds).getCenter(new THREE.Vector3());
  const rawHeight = Math.max(0.001, rawBounds.max.y - rawBounds.min.y);
  const scale = MOB_TARGET_HEIGHT[kind] / rawHeight;
  const cosYaw = Math.cos(spec.yawFix);
  const sinYaw = Math.sin(spec.yawFix);

  const toCanonical = (v: THREE.Vector3): void => {
    v.x = (v.x - rawCenter.x) * scale;
    v.y = (v.y - rawBounds.min.y) * scale;
    v.z = (v.z - rawCenter.z) * scale;
    if (spec.yawFix !== 0) {
      const rx = v.x * cosYaw + v.z * sinYaw;
      const rz = -v.x * sinYaw + v.z * cosYaw;
      v.x = rx;
      v.z = rz;
    }
  };

  const rotateNormal = (n: THREE.Vector3): void => {
    if (spec.yawFix !== 0) {
      const nx = n.x * cosYaw + n.z * sinYaw;
      const nz = -n.x * sinYaw + n.z * cosYaw;
      n.x = nx;
      n.z = nz;
    }
  };

  const templateRoot = new THREE.Group();
  templateRoot.name = `mob-template:${kind}`;

  for (const part of spec.parts) {
    const pivot = new THREE.Vector3(part.rawPivot[0], part.rawPivot[1], part.rawPivot[2]);
    toCanonical(pivot);
    const restYaw = part.restYaw ?? 0;

    const jointGroup = new THREE.Group();
    jointGroup.name = `joint:${part.joint}`;
    jointGroup.position.copy(pivot);
    jointGroup.rotation.y = restYaw;

    for (const wm of worldMeshes) {
      if (part.meshMatch && !part.meshMatch.test(wm.name)) continue;
      const subGeo = extractSubGeometry(wm.geo, part.ranges, toCanonical, rotateNormal, pivot, restYaw);
      if (!subGeo) continue;
      const subMesh = new THREE.Mesh(subGeo, wm.mat);
      subMesh.name = `${part.joint}:${wm.name}`;
      subMesh.castShadow = true;
      subMesh.receiveShadow = true;
      subMesh.frustumCulled = true;
      if (wm.isWool) subMesh.userData.isWool = true;
      jointGroup.add(subMesh);
    }

    if (kind === 'skeleton' && part.joint === 'rightArm' && bowTexture) {
      jointGroup.add(buildSkeletonBow(bowTexture));
    }

    templateRoot.add(jointGroup);
  }

  for (const wm of worldMeshes) wm.geo.dispose();
  return templateRoot;
}
