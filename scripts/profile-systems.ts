// CPU-side benchmarks for terrain generation, lighting, meshing, block updates
// and furnaces. Run with `npm run profile`.
import { performance } from 'node:perf_hooks';
import { TerrainGenerator } from '../src/terrain/generator';
import { regionalLighting } from '../src/world/skylight';
import { meshChunk } from '../src/world/mesher';
import { B } from '../src/blocks/registry';
import { padIndex } from '../src/core/constants';
import { BlockUpdateQueue } from '../src/world/block-updates';
import { stepFurnace, type ContainerData } from '../src/containers/containers';

const results: Record<string, number | string> = {};

/** Records the median wall-clock time of `fn` over `runs` executions, in ms. */
function measure(name: string, fn: () => void, runs = 5): void {
  const times: number[] = [];
  for (let i = 0; i < runs; i++) {
    const start = performance.now();
    fn();
    times.push(performance.now() - start);
  }
  times.sort((a, b) => a - b);
  results[name] = Number(times[Math.floor(times.length / 2)].toFixed(2));
}

// A 3x3 chunk neighbourhood with 25 torches placed in the centre chunk.
const generator = new TerrainGenerator('Fronteira benchmark', 4);
const neighbors = Array.from({ length: 9 }, (_, i) => {
  const dx = i % 3 - 1;
  const dz = Math.floor(i / 3) - 1;
  return { dx, dz, data: generator.generate(dx, dz) };
});
const center = neighbors.find((n) => n.dx === 0 && n.dz === 0)!.data;
for (let z = 2; z < 15; z += 3) {
  for (let x = 2; x < 15; x += 3) {
    center[padIndex(x, 80, z)] = B.torch;
  }
}

measure('generate_overworld_ms', () => {
  generator.generate(0, 0);
});

const nether = new TerrainGenerator('Fronteira benchmark', 4, 'nether');
measure('generate_nether_ms', () => {
  nether.generate(0, 0);
});

measure('regional_sky_and_25_torches_ms', () => {
  regionalLighting(neighbors);
});
const light = regionalLighting(neighbors);
measure('mesh_with_vertex_light_ms', () => {
  meshChunk(center, undefined, [], light.sky, light.block);
});

measure('10000_updates_budget96_ms', () => {
  const queue = new BlockUpdateQueue();
  for (let i = 0; i < 10000; i++) queue.enqueue(i, 80, 8);
  queue.step(() => {}, 96);
});

const furnaces = Array.from({ length: 1000 }, (_, i): ContainerData => ({
  dimension: 'overworld',
  x: i,
  y: 80,
  z: 0,
  kind: 'furnace',
  slots: [{ id: 104, count: 64 }, { id: 103, count: 64 }, null],
  burn: 0,
  fuelDuration: 0,
  progress: 0,
  recipeInput: 0,
  active: false,
}));
measure('1000_furnaces_one_tick_ms', () => {
  for (const furnace of furnaces) stepFurnace(furnace, 0.1);
});

results.note = 'CPU only: GPU frame rate, shaders, mobile, rain and audio have to be profiled in the browser.';
console.log(JSON.stringify(results, null, 2));
