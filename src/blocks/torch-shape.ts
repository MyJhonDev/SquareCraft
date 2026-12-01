import type { Face } from './registry';
import type { ShapeQuad } from './chest-shape';

/**
 * True 3D Minecraft torch cuboid ([7/16, 0, 7/16]..[9/16, 10/16, 9/16]),
 * UV-mapped losslessly onto the 2×10 opaque region (x=7..9, y=6..16) of 16×16 torch.png.
 */
export function torchQuads(): ShapeQuad[] {
  const lo = [7 / 16, 0, 7 / 16], hi = [9 / 16, 10 / 16, 9 / 16];
  const rectangles: Record<Face, [number, number, number, number]> = {
    right: [7, 6, 2, 10],
    left: [7, 6, 2, 10],
    front: [7, 6, 2, 10],
    back: [7, 6, 2, 10],
    top: [7, 6, 2, 2],
    bottom: [7, 14, 2, 2],
  };
  const faces: Face[] = ['right', 'left', 'top', 'bottom', 'front', 'back'];
  const result: ShapeQuad[] = [];
  for (let axis = 0; axis < 3; axis++) {
    for (const sign of [1, -1]) {
      const a = (axis + 1) % 3, b = (axis + 2) % 3, p = [...lo];
      p[axis] = sign > 0 ? hi[axis] : lo[axis];
      const points = [p, p.slice(), p.slice(), p.slice()];
      points[1][a] = hi[a];
      points[2][a] = hi[a];
      points[2][b] = hi[b];
      points[3][b] = hi[b];
      const normal = [0, 0, 0];
      normal[axis] = sign;
      const face = faces[axis * 2 + (sign > 0 ? 0 : 1)];
      const [x, y, fw, fh] = rectangles[face];
      let uv = [
        [x / 16, 1 - (y + fh) / 16],
        [(x + fw) / 16, 1 - (y + fh) / 16],
        [(x + fw) / 16, 1 - y / 16],
        [x / 16, 1 - y / 16],
      ];
      if (axis === 0) uv = [uv[0], uv[3], uv[2], uv[1]];
      if (sign < 0) {
        points.reverse();
        uv = uv.slice().reverse();
      }
      result.push({ points, normal, uv, face });
    }
  }
  return result;
}
