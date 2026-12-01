const FADE_Y_TWO = 0.173 * 0.173 * 0.173 * (0.173 * (0.173 * 6 - 15) + 10);
const FY0_TWO = 0.173;
const FY1_TWO = 0.173 - 1;
const SY1_TWO = 668265263;

function gradHash(h: number, x: number, y: number, z: number): number {
  h = Math.imul(h ^ (h >>> 13), 1274126177);
  h = Math.imul(h ^ (h >>> 16), 2246822519);
  const g = (h ^ (h >>> 13)) >>> 28;
  const a = g < 8 ? x : y;
  const b = g < 4 ? y : g === 12 || g === 14 ? x : z;
  return ((g & 1) ? -a : a) + ((g & 2) ? -b : b);
}

/** Deterministic gradient noise. Only world geometry uses procedural generation. */
export class Noise {
  private readonly seedInt: number;
  constructor(readonly seed: number) {
    this.seedInt = seed | 0;
  }

  sample(x: number, y: number, z: number): number {
    const ix = Math.floor(x), iy = Math.floor(y), iz = Math.floor(z);
    const fx0 = x - ix, fy0 = y - iy, fz0 = z - iz;
    const fx1 = fx0 - 1, fy1 = fy0 - 1, fz1 = fz0 - 1;
    const u = fx0 * fx0 * fx0 * (fx0 * (fx0 * 6 - 15) + 10);
    const v = fy0 * fy0 * fy0 * (fy0 * (fy0 * 6 - 15) + 10);
    const w = fz0 * fz0 * fz0 * (fz0 * (fz0 * 6 - 15) + 10);

    const sx0 = this.seedInt ^ Math.imul(ix | 0, 374761393);
    const sx1 = this.seedInt ^ Math.imul((ix + 1) | 0, 374761393);
    const sy0 = Math.imul(iy | 0, 668265263);
    const sy1 = Math.imul((iy + 1) | 0, 668265263);
    const sz0 = Math.imul(iz | 0, 1442695041);
    const sz1 = Math.imul((iz + 1) | 0, 1442695041);

    const g000 = gradHash(sx0 ^ sy0 ^ sz0, fx0, fy0, fz0);
    const g100 = gradHash(sx1 ^ sy0 ^ sz0, fx1, fy0, fz0);
    const g010 = gradHash(sx0 ^ sy1 ^ sz0, fx0, fy1, fz0);
    const g110 = gradHash(sx1 ^ sy1 ^ sz0, fx1, fy1, fz0);
    const g001 = gradHash(sx0 ^ sy0 ^ sz1, fx0, fy0, fz1);
    const g101 = gradHash(sx1 ^ sy0 ^ sz1, fx1, fy0, fz1);
    const g011 = gradHash(sx0 ^ sy1 ^ sz1, fx0, fy1, fz1);
    const g111 = gradHash(sx1 ^ sy1 ^ sz1, fx1, fy1, fz1);

    const x00 = g000 + (g100 - g000) * u;
    const x10 = g010 + (g110 - g010) * u;
    const x01 = g001 + (g101 - g001) * u;
    const x11 = g011 + (g111 - g011) * u;
    const y0 = x00 + (x10 - x00) * v;
    const y1 = x01 + (x11 - x01) * v;
    return y0 + (y1 - y0) * w;
  }

  two(x: number, z: number): number {
    const ix = Math.floor(x), iz = Math.floor(z);
    const fx0 = x - ix, fz0 = z - iz;
    const fx1 = fx0 - 1, fz1 = fz0 - 1;
    const u = fx0 * fx0 * fx0 * (fx0 * (fx0 * 6 - 15) + 10);
    const w = fz0 * fz0 * fz0 * (fz0 * (fz0 * 6 - 15) + 10);

    const sx0 = this.seedInt ^ Math.imul(ix | 0, 374761393);
    const sx1 = this.seedInt ^ Math.imul((ix + 1) | 0, 374761393);
    const sz0 = Math.imul(iz | 0, 1442695041);
    const sz1 = Math.imul((iz + 1) | 0, 1442695041);

    const s00 = sx0 ^ sz0, s10 = sx1 ^ sz0, s01 = sx0 ^ sz1, s11 = sx1 ^ sz1;
    const g000 = gradHash(s00, fx0, FY0_TWO, fz0);
    const g100 = gradHash(s10, fx1, FY0_TWO, fz0);
    const g010 = gradHash(s00 ^ SY1_TWO, fx0, FY1_TWO, fz0);
    const g110 = gradHash(s10 ^ SY1_TWO, fx1, FY1_TWO, fz0);
    const g001 = gradHash(s01, fx0, FY0_TWO, fz1);
    const g101 = gradHash(s11, fx1, FY0_TWO, fz1);
    const g011 = gradHash(s01 ^ SY1_TWO, fx0, FY1_TWO, fz1);
    const g111 = gradHash(s11 ^ SY1_TWO, fx1, FY1_TWO, fz1);

    const x00 = g000 + (g100 - g000) * u;
    const x10 = g010 + (g110 - g010) * u;
    const x01 = g001 + (g101 - g001) * u;
    const x11 = g011 + (g111 - g011) * u;
    const y0 = x00 + (x10 - x00) * FADE_Y_TWO;
    const y1 = x01 + (x11 - x01) * FADE_Y_TWO;
    return y0 + (y1 - y0) * w;
  }

  fbm2(x: number, z: number, octaves = 4): number {
    let value = 0, amplitude = 1, sum = 0;
    for (let i = 0; i < octaves; i++) {
      value += this.two(x, z) * amplitude;
      sum += amplitude;
      x = x * 2.03 + 13.7;
      z = z * 2.03 + 9.3;
      amplitude *= 0.5;
    }
    return value / sum;
  }
}
