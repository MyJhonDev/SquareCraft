import fs from 'node:fs';
import path from 'node:path';
import * as THREE from 'three';

/**
 * Generates `public/assets/models/minecraft_-_cod.glb` from the vanilla
 * `public/assets/original/textures/entity/fish/cod.png` (32×32) texture with
 * articulated GLTF nodes (`body`, `head`, `tailFin`, `leftFin`, `rightFin`, `topFin`)
 * facing +Z so 100% of Squarecraft mobs load from `.glb` assets.
 */
const TEX_W = 32;
const TEX_H = 32;
const SCALE = 1 / 16;

function codBox(dx, dy, dz, u, v) {
  const geo = new THREE.BoxGeometry(Math.max(0.02, dx) * SCALE, Math.max(0.02, dy) * SCALE, Math.max(0.02, dz) * SCALE);
  const uv = geo.getAttribute('uv');
  // Inset by 0.02px to avoid texture bleeding with NearestFilter
  const eps = 0.02;
  const setFace = (face, x0, y0, x1, y1, flipX = false, flipY = false) => {
    const ax0 = x0 < x1 ? x0 + eps : x0 - eps;
    const ax1 = x0 < x1 ? x1 - eps : x1 + eps;
    const ay0 = y0 < y1 ? y0 + eps : y0 - eps;
    const ay1 = y0 < y1 ? y1 - eps : y1 + eps;
    const u0 = (flipX ? ax1 : ax0) / TEX_W;
    const u1 = (flipX ? ax0 : ax1) / TEX_W;
    // glTF 2.0 TEXCOORD_0 uses upper-left origin (flipY = false)
    const vTop = (flipY ? ay1 : ay0) / TEX_H;
    const vBot = (flipY ? ay0 : ay1) / TEX_H;
    const base = face * 4;
    uv.setXY(base + 0, u0, vTop);
    uv.setXY(base + 1, u1, vTop);
    uv.setXY(base + 2, u0, vBot);
    uv.setXY(base + 3, u1, vBot);
  };

  // Three.js BoxGeometry faces: 0:+X(left), 1:-X(right), 2:+Y(top), 3:-Y(bottom), 4:+Z(front), 5:-Z(back)
  setFace(0, u + dz + dx, v + dz, u + 2 * dz + dx, v + dz + dy);
  setFace(1, u, v + dz, u + dz, v + dz + dy);
  setFace(2, u + dz, v, u + dz + dx, v + dz, false, true);
  setFace(3, u + dz + dx, v, u + dz + 2 * dx, v + dz);
  setFace(4, u + dz, v + dz, u + dz + dx, u === 11 ? v + dz + dy : v + dz + dy);
  setFace(5, u + 2 * dz + dx, v + dz, u + 2 * dz + 2 * dx, v + dz + dy);
  return geo;
}

// Flat cutout fin plane (double-sided in material) in YZ or XY/XZ
function finQuadYZ(dy, dz, px0, py0, px1, py1, centerY, centerZ) {
  const geo = new THREE.PlaneGeometry(dz * SCALE, dy * SCALE);
  // Rotate PlaneGeometry (XY facing +Z) into YZ plane (+X normal; material is doubleSided)
  geo.rotateY(Math.PI / 2);
  geo.translate(0, centerY * SCALE, centerZ * SCALE);
  const uv = geo.getAttribute('uv');
  const u0 = (px0 + 0.02) / TEX_W;
  const u1 = (px1 - 0.02) / TEX_W;
  const v0 = (py0 + 0.02) / TEX_H;
  const v1 = (py1 - 0.02) / TEX_H;
  // After rotateY(+PI/2), local -X->+Z: vertex 0=(-w/2,+h/2)->(+Z,+Y), vertex 1=(+w/2,+h/2)->(-Z,+Y)
  uv.setXY(0, u0, v0);
  uv.setXY(1, u1, v0);
  uv.setXY(2, u0, v1);
  uv.setXY(3, u1, v1);
  return geo;
}

function finQuadXZ(dx, dz, px0, py0, px1, py1, centerX, centerZ) {
  const geo = new THREE.PlaneGeometry(dx * SCALE, dz * SCALE);
  geo.rotateX(-Math.PI / 2);
  geo.translate(centerX * SCALE, 0, centerZ * SCALE);
  const uv = geo.getAttribute('uv');
  const u0 = (px0 + 0.02) / TEX_W;
  const u1 = (px1 - 0.02) / TEX_W;
  const v0 = (py0 + 0.02) / TEX_H;
  const v1 = (py1 - 0.02) / TEX_H;
  uv.setXY(0, u0, v0);
  uv.setXY(1, u1, v0);
  uv.setXY(2, u0, v1);
  uv.setXY(3, u1, v1);
  return geo;
}

function mergeGeometries(geos) {
  const pos = [], norm = [], uv = [], idx = [];
  let vertOffset = 0;
  for (const g of geos) {
    const p = g.getAttribute('position');
    const n = g.getAttribute('normal');
    const u = g.getAttribute('uv');
    const ix = g.getIndex();
    for (let i = 0; i < p.count; i++) {
      pos.push(p.getX(i), p.getY(i), p.getZ(i));
      norm.push(n.getX(i), n.getY(i), n.getZ(i));
      uv.push(u.getX(i), u.getY(i));
    }
    for (let i = 0; i < ix.count; i++) idx.push(ix.getX(i) + vertOffset);
    vertOffset += p.count;
  }
  return {
    positions: new Float32Array(pos),
    normals: new Float32Array(norm),
    uvs: new Float32Array(uv),
    indices: new Uint16Array(idx),
  };
}

// Build articulated Cod parts (+Z = forward nose, -Z = tail, y=0 at belly bottom)
const bodyGeo = codBox(2, 4, 7, 0, 0);
bodyGeo.translate(0, 2 * SCALE, 0);
const topFinGeo = finQuadYZ(1.2, 6, 26, 0, 32, 1, 4.6, 0.2);
const bodyMerged = mergeGeometries([bodyGeo, topFinGeo]);

// Head + nose pivoted at neck (0, 2*SCALE, 3.5*SCALE)
const headBox = codBox(2, 4, 3, 11, 0);
headBox.translate(0, 0, 1.5 * SCALE);
const noseBox = codBox(2, 3, 1, 0, 0);
noseBox.translate(0, -0.5 * SCALE, 3.5 * SCALE);
const headMerged = mergeGeometries([headBox, noseBox]);

// Tail fin pivoted at rear of body (0, 2*SCALE, -3.5*SCALE)
const tailMerged = mergeGeometries([finQuadYZ(4, 4, 26, 7, 30, 11, 0, -2)]);

// Left & right pectoral fins
const leftFinMerged = mergeGeometries([finQuadXZ(2, 2, 26, 4, 28, 6, 1, 0)]);
const rightFinMerged = mergeGeometries([finQuadXZ(2, 2, 24, 1, 26, 3, -1, 0)]);

const parts = [
  { name: 'body', data: bodyMerged, translation: [0, 0, 0] },
  { name: 'head', data: headMerged, translation: [0, 2 * SCALE, 3.5 * SCALE] },
  { name: 'tailFin', data: tailMerged, translation: [0, 2 * SCALE, -3.5 * SCALE] },
  { name: 'leftFin', data: leftFinMerged, translation: [1 * SCALE, 1 * SCALE, 2 * SCALE], rotation: [0, 0, -0.3826834, 0.9238795] },
  { name: 'rightFin', data: rightFinMerged, translation: [-1 * SCALE, 1 * SCALE, 2 * SCALE], rotation: [0, 0, 0.3826834, 0.9238795] },
];

const pngBytes = fs.readFileSync(path.resolve('public/assets/original/textures/entity/fish/cod.png'));

// Assemble binary buffer & glTF 2.0 JSON
const chunks = [];
let byteLength = 0;
const bufferViews = [];
const accessors = [];
const meshes = [];

function pushBufferView(buf, target) {
  const pad = (4 - (byteLength % 4)) % 4;
  if (pad) { chunks.push(Buffer.alloc(pad)); byteLength += pad; }
  const view = { buffer: 0, byteOffset: byteLength, byteLength: buf.byteLength };
  if (target) view.target = target;
  const idx = bufferViews.length;
  bufferViews.push(view);
  chunks.push(buf);
  byteLength += buf.byteLength;
  return idx;
}

function minMaxVec3(arr) {
  const min = [Infinity, Infinity, Infinity], max = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < arr.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      if (arr[i + k] < min[k]) min[k] = arr[i + k];
      if (arr[i + k] > max[k]) max[k] = arr[i + k];
    }
  }
  return { min, max };
}

for (const part of parts) {
  const { positions, normals, uvs, indices } = part.data;
  const posBv = pushBufferView(Buffer.from(positions.buffer), 34962);
  const normBv = pushBufferView(Buffer.from(normals.buffer), 34962);
  const uvBv = pushBufferView(Buffer.from(uvs.buffer), 34962);
  const idxBv = pushBufferView(Buffer.from(indices.buffer), 34963);
  const mm = minMaxVec3(positions);

  const posAcc = accessors.length;
  accessors.push({ bufferView: posBv, componentType: 5126, count: positions.length / 3, type: 'VEC3', min: mm.min, max: mm.max });
  const normAcc = accessors.length;
  accessors.push({ bufferView: normBv, componentType: 5126, count: normals.length / 3, type: 'VEC3' });
  const uvAcc = accessors.length;
  accessors.push({ bufferView: uvBv, componentType: 5126, count: uvs.length / 2, type: 'VEC2' });
  const idxAcc = accessors.length;
  accessors.push({ bufferView: idxBv, componentType: 5123, count: indices.length, type: 'SCALAR' });

  meshes.push({
    name: `${part.name}_mesh`,
    primitives: [{
      attributes: { POSITION: posAcc, NORMAL: normAcc, TEXCOORD_0: uvAcc },
      indices: idxAcc,
      material: 0,
    }],
  });
}

const imgBv = pushBufferView(pngBytes);
const binPad = (4 - (byteLength % 4)) % 4;
if (binPad) { chunks.push(Buffer.alloc(binPad)); byteLength += binPad; }
const binBuffer = Buffer.concat(chunks);

const nodes = [
  { name: 'CodRoot', children: [1, 2, 3, 4, 5] },
  ...parts.map((p, i) => ({
    name: p.name,
    mesh: i,
    translation: p.translation,
    ...(p.rotation ? { rotation: p.rotation } : {}),
  })),
];

const gltfJson = {
  asset: { version: '2.0', generator: 'Squarecraft Cod GLB Builder' },
  scene: 0,
  scenes: [{ name: 'Scene', nodes: [0] }],
  nodes,
  meshes,
  materials: [{
    name: 'cod_material',
    alphaMode: 'MASK',
    alphaCutoff: 0.35,
    doubleSided: true,
    pbrMetallicRoughness: {
      baseColorTexture: { index: 0 },
      metallicFactor: 0,
      roughnessFactor: 1,
    },
  }],
  textures: [{ sampler: 0, source: 0 }],
  samplers: [{ magFilter: 9728, minFilter: 9728, wrapS: 33071, wrapT: 33071 }],
  images: [{ bufferView: imgBv, mimeType: 'image/png', name: 'cod' }],
  accessors,
  bufferViews,
  buffers: [{ byteLength: binBuffer.byteLength }],
};

let jsonBuf = Buffer.from(JSON.stringify(gltfJson), 'utf8');
const jsonPad = (4 - (jsonBuf.byteLength % 4)) % 4;
if (jsonPad) jsonBuf = Buffer.concat([jsonBuf, Buffer.alloc(jsonPad, 0x20)]);

const totalLength = 12 + 8 + jsonBuf.byteLength + 8 + binBuffer.byteLength;
const header = Buffer.alloc(12);
header.writeUInt32LE(0x46546c67, 0); // 'glTF'
header.writeUInt32LE(2, 4);
header.writeUInt32LE(totalLength, 8);

const jsonHeader = Buffer.alloc(8);
jsonHeader.writeUInt32LE(jsonBuf.byteLength, 0);
jsonHeader.writeUInt32LE(0x4e4f534a, 4); // 'JSON'

const binHeader = Buffer.alloc(8);
binHeader.writeUInt32LE(binBuffer.byteLength, 0);
binHeader.writeUInt32LE(0x004e4942, 4); // 'BIN\0'

const outPath = path.resolve('public/assets/models/minecraft_-_cod.glb');
fs.writeFileSync(outPath, Buffer.concat([header, jsonHeader, jsonBuf, binHeader, binBuffer]));
console.log(`Wrote ${outPath} (${totalLength} bytes)`);
