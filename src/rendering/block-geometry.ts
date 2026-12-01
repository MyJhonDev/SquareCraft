import * as THREE from 'three';
import { BLOCK_BY_ID, FACES, TEXTURES, faceTexture, blockTint, tileLayer } from '../blocks/registry';
import { architecturalQuads, isArchitecturalShape } from '../blocks/shapes';
import { chestQuads } from '../blocks/chest-shape';
import { bedQuads } from '../blocks/bed-shape';
import { torchQuads } from '../blocks/torch-shape';

/** Shared textured geometry for falling voxels, held blocks, and isometric 3D icons. */
export function blockGeometry(id: number): THREE.BufferGeometry {
  const block = BLOCK_BY_ID.get(id)!;
  const shape = block.shape;
  if (shape === 'chest' || shape === 'bedFoot' || shape === 'bedHead' || shape === 'torch' || isArchitecturalShape(shape)) {
    const quads = shape === 'chest' ? chestQuads()
      : shape === 'torch' ? torchQuads()
      : shape === 'bedFoot' || shape === 'bedHead' ? bedQuads(shape === 'bedHead' ? 'head' : 'icon')
      : architecturalQuads(block);
    const cy = shape === 'chest' ? 0.4375 : shape === 'torch' ? 0.3125 : (shape === 'bedFoot' || shape === 'bedHead') ? 0.28125 : 0.5;
    const g = new THREE.BufferGeometry(), positions: number[] = [], normals: number[] = [], uv: number[] = [], indices: number[] = [], tiles: number[] = [], colors: number[] = [], glow: number[] = [];
    for (const q of quads) {
      const base = positions.length / 3;
      const tex = shape === 'chest' ? TEXTURES.chest_normal
        : (shape === 'bedFoot' || shape === 'bedHead') ? TEXTURES.entity_bed_red
        : TEXTURES[faceTexture(block, q.face)];
      const tint = (shape === 'chest' || shape === 'bedFoot' || shape === 'bedHead') ? [1, 1, 1] : blockTint(block, q.face);
      const shade = shape === 'torch' ? (q.face === 'top' ? 1 : q.face === 'bottom' ? 0.65 : Math.abs(q.normal[0]) > 0.5 ? 0.82 : 0.92) : 1;
      const em = shape === 'torch' ? block.emissive * (q.face === 'top' ? 1 : q.face === 'bottom' ? 0.48 : Math.abs(q.normal[0]) > 0.5 ? 0.76 : 0.88) : block.emissive;
      for (let i = 0; i < 4; i++) {
        positions.push(q.points[i][0] - 0.5, q.points[i][1] - cy, q.points[i][2] - 0.5);
        normals.push(...q.normal);
        uv.push(...q.uv[i]);
        tiles.push(tileLayer(tex));
        colors.push(tint[0] * shade, tint[1] * shade, tint[2] * shade);
        glow.push(em);
      }
      indices.push(base, base + 1, base + 2, base, base + 2, base + 3);
    }
    const count = positions.length / 3;
    g.setAttribute('position', new THREE.Float32BufferAttribute(positions, 3));
    g.setAttribute('normal', new THREE.Float32BufferAttribute(normals, 3));
    g.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
    g.setAttribute('tile', new THREE.Float32BufferAttribute(tiles, 1));
    g.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
    g.setAttribute('emissive', new THREE.Float32BufferAttribute(glow, 1));
    for (const name of ['ao', 'skyLight', 'blockLight', 'windWeight']) {
      g.setAttribute(name, new THREE.Float32BufferAttribute(new Float32Array(count).fill(name === 'ao' || name === 'skyLight' ? 1 : 0), 1));
    }
    g.setIndex(indices);
    return g;
  }
  const [lx, ly, lz, hx, hy, hz] = block.bounds;
  const geometry = new THREE.BoxGeometry(hx - lx, hy - ly, hz - lz), colors: number[] = [], tiles: number[] = [], glow: number[] = [];
  geometry.translate((lx + hx - 1) / 2, (ly + hy - 1) / 2, (lz + hz - 1) / 2);
  if (block.shape === 'cactus') {
    const uvAttr = geometry.getAttribute('uv');
    for (let i = 0; i < uvAttr.count; i++) {
      const face = FACES[Math.floor(i / 4)];
      uvAttr.setXY(i, lx + (hx - lx) * uvAttr.getX(i), face === 'top' || face === 'bottom' ? lz + (hz - lz) * uvAttr.getY(i) : uvAttr.getY(i));
    }
  }
  for (let i = 0; i < 24; i++) {
    const face = FACES[Math.floor(i / 4)];
    colors.push(...blockTint(block, face));
    tiles.push(tileLayer(TEXTURES[faceTexture(block, face)]));
    glow.push(block.emissive);
  }
  geometry.setAttribute('color', new THREE.Float32BufferAttribute(colors, 3));
  geometry.setAttribute('tile', new THREE.Float32BufferAttribute(tiles, 1));
  geometry.setAttribute('emissive', new THREE.Float32BufferAttribute(glow, 1));
  geometry.setAttribute('blockLight', new THREE.Float32BufferAttribute(new Float32Array(24), 1));
  geometry.setAttribute('ao', new THREE.Float32BufferAttribute(new Float32Array(24).fill(1), 1));
  geometry.setAttribute('skyLight', new THREE.Float32BufferAttribute(new Float32Array(24).fill(1), 1));
  geometry.setAttribute('windWeight', new THREE.Float32BufferAttribute(new Float32Array(24), 1));
  return geometry;
}
