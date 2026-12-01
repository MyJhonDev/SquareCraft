import * as THREE from 'three';
import {
  DEFAULT_WATER_SETTINGS,
  PREVIEW_SKY_FRAG,
  PREVIEW_SKY_VERT,
  PREVIEW_WATER_FRAG,
  PREVIEW_WATER_VERT,
  hexToRawRGB,
  normalizeWaterSettings,
  sunDirFromElevation,
  type WaterSettings,
} from '../rendering/water-shader';

export function isMobileWaterDevice(device?: string): boolean {
  if (device === 'touch') return true;
  if (typeof navigator !== 'undefined' && /Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent ?? '')) {
    return true;
  }
  if (typeof window !== 'undefined' && typeof window.matchMedia === 'function') {
    if (window.matchMedia('(pointer: coarse)').matches) return true;
    if (window.matchMedia('(max-width: 900px)').matches) return true;
  }
  return false;
}

export type PreviewCameraPreset = 'padrao' | 'rasante' | 'alta';

const clamp = (v: number, a: number, b: number) => Math.min(b, Math.max(a, v));
const hash2 = (x: number, z: number) => {
  const h = Math.sin(x * 127.1 + z * 311.7) * 43758.5453;
  return h - Math.floor(h);
};
const lerp = (a: number, b: number, t: number) => a + (b - a) * t;
function vnoise(x: number, z: number): number {
  const xi = Math.floor(x), zi = Math.floor(z), xf = x - xi, zf = z - zi;
  const u = xf * xf * (3 - 2 * xf), v = zf * zf * (3 - 2 * zf);
  return lerp(lerp(hash2(xi, zi), hash2(xi + 1, zi), u), lerp(hash2(xi, zi + 1), hash2(xi + 1, zi + 1), u), v);
}
const fbm = (x: number, z: number) => 0.6 * vnoise(x / 7, z / 7) + 0.3 * vnoise(x / 3.5, z / 3.5) + 0.1 * vnoise(x / 1.8, z / 1.8);

export class WaterPreview {
  private canvas?: HTMLCanvasElement;
  private renderer?: THREE.WebGLRenderer;
  private scene?: THREE.Scene;
  private camera?: THREE.PerspectiveCamera;
  private directionalLight?: THREE.DirectionalLight;
  private skyMesh?: THREE.Mesh;
  private terrainMesh?: THREE.InstancedMesh;
  private waterMesh?: THREE.Mesh<THREE.PlaneGeometry, THREE.ShaderMaterial>;
  private rt?: THREE.WebGLRenderTarget;
  private resizeObserver?: ResizeObserver;
  private rafId = 0;
  private lastTick = 0;
  private fpsFrames = 0;
  private fpsStamp = 0;
  private fpsEl?: HTMLElement | null;

  autoRotate = true;
  wireframe = false;
  private theta = 0.6;
  private elev = 0.32;
  private radius = 34;
  private timeScale = DEFAULT_WATER_SETTINGS.tScale;
  private readonly sunDir = sunDirFromElevation(DEFAULT_WATER_SETTINGS.sunEl);

  private readonly uniforms = {
    uTime: { value: 0 },
    uSun: { value: this.sunDir },
    tScene: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 0.3 },
    uFar: { value: 1500 },
    uAmp: { value: DEFAULT_WATER_SETTINGS.amp },
    uFreq: { value: DEFAULT_WATER_SETTINGS.freq },
    uSpeed: { value: DEFAULT_WATER_SETTINGS.speed },
    uShape: { value: DEFAULT_WATER_SETTINGS.shape },
    uPull: { value: DEFAULT_WATER_SETTINGS.pull },
    uFreqS: { value: DEFAULT_WATER_SETTINGS.freqS },
    uAmpD: { value: DEFAULT_WATER_SETTINGS.ampD },
    uSpdS: { value: DEFAULT_WATER_SETTINGS.spdS },
    uDir: { value: DEFAULT_WATER_SETTINGS.dir },
    uOct: { value: DEFAULT_WATER_SETTINGS.oct },
    uVOct: { value: DEFAULT_WATER_SETTINGS.vOct },
    uAbs: { value: new THREE.Vector3(DEFAULT_WATER_SETTINGS.absR, DEFAULT_WATER_SETTINGS.absG, DEFAULT_WATER_SETTINGS.absB) },
    uDeep: { value: hexToRawRGB(DEFAULT_WATER_SETTINGS.deepColor) },
    uCaus: { value: DEFAULT_WATER_SETTINGS.caus },
    uFoam: { value: DEFAULT_WATER_SETTINGS.foam },
    uCrest: { value: DEFAULT_WATER_SETTINGS.crest },
    uRefr: { value: DEFAULT_WATER_SETTINGS.refr },
    uProjInv: { value: new THREE.Matrix4() },
    uCamWorld: { value: new THREE.Matrix4() },
  };

  mount(host: HTMLElement, settings: WaterSettings, fpsElement?: HTMLElement | null): void {
    this.fpsEl = fpsElement;
    this.sync(settings);
    if (typeof document === 'undefined' || typeof WebGL2RenderingContext === 'undefined') return;
    if (!this.renderer) {
      try {
        this.initScene();
      } catch {
        return;
      }
    }
    if (!this.canvas || !this.renderer) return;
    host.innerHTML = '';
    host.appendChild(this.canvas);
    this.resize(host);

    this.resizeObserver?.disconnect();
    if (typeof ResizeObserver !== 'undefined') {
      this.resizeObserver = new ResizeObserver(() => this.resize(host));
      this.resizeObserver.observe(host);
    }

    if (!this.rafId) {
      this.lastTick = performance.now();
      this.fpsStamp = this.lastTick;
      this.fpsFrames = 0;
      const step = () => {
        this.rafId = requestAnimationFrame(step);
        this.renderFrame();
      };
      this.rafId = requestAnimationFrame(step);
    }
  }

  unmount(): void {
    if (this.rafId) {
      cancelAnimationFrame(this.rafId);
      this.rafId = 0;
    }
    this.resizeObserver?.disconnect();
    this.resizeObserver = undefined;
    this.canvas?.remove();
    this.fpsEl = null;
  }

  sync(raw: WaterSettings): void {
    const w = normalizeWaterSettings(raw);
    this.timeScale = w.tScale;
    const u = this.uniforms;
    u.uAmp.value = w.amp;
    u.uFreq.value = w.freq;
    u.uSpeed.value = w.speed;
    u.uShape.value = w.shape;
    u.uPull.value = w.pull;
    u.uFreqS.value = w.freqS;
    u.uAmpD.value = w.ampD;
    u.uSpdS.value = w.spdS;
    u.uDir.value = w.dir;
    u.uOct.value = w.oct;
    u.uVOct.value = w.vOct;
    u.uCrest.value = w.crest;
    u.uFoam.value = w.foam;
    u.uCaus.value = w.caus;
    u.uRefr.value = w.refr;
    u.uAbs.value.set(w.absR, w.absG, w.absB);
    hexToRawRGB(w.deepColor, u.uDeep.value);
    sunDirFromElevation(w.sunEl, this.sunDir);
    this.directionalLight?.position.copy(this.sunDir).multiplyScalar(100);
  }

  setCameraPreset(preset: PreviewCameraPreset): void {
    this.autoRotate = false;
    if (preset === 'padrao') {
      this.elev = 0.32;
      this.radius = 34;
    } else if (preset === 'rasante') {
      this.elev = 0.09;
      this.radius = 20;
    } else if (preset === 'alta') {
      this.elev = 1.15;
      this.radius = 48;
    }
  }

  toggleAutoRotate(): boolean {
    this.autoRotate = !this.autoRotate;
    return this.autoRotate;
  }

  toggleWireframe(): boolean {
    this.wireframe = !this.wireframe;
    if (this.waterMesh) this.waterMesh.material.wireframe = this.wireframe;
    return this.wireframe;
  }

  private initScene(): void {
    const canvas = document.createElement('canvas');
    canvas.className = 'water-preview-canvas';
    const renderer = new THREE.WebGLRenderer({ canvas, antialias: true, powerPreference: 'high-performance' });
    renderer.outputColorSpace = THREE.LinearSRGBColorSpace;
    renderer.toneMapping = THREE.NoToneMapping;
    renderer.setPixelRatio(Math.min(window.devicePixelRatio || 1, 1.75));

    const scene = new THREE.Scene();
    const camera = new THREE.PerspectiveCamera(55, 1, 0.3, 1500);
    const hemi = new THREE.HemisphereLight(0xffffff, 0xffffff, 0.75);
    hemi.color.setRGB(0.86, 0.925, 1.0, THREE.LinearSRGBColorSpace);
    hemi.groundColor.setRGB(0.42, 0.35, 0.275, THREE.LinearSRGBColorSpace);
    scene.add(hemi);

    const dl = new THREE.DirectionalLight(0xffffff, 0.95);
    dl.color.setRGB(1.0, 0.945, 0.84, THREE.LinearSRGBColorSpace);
    dl.position.copy(this.sunDir).multiplyScalar(100);
    scene.add(dl);

    const sky = new THREE.Mesh(
      new THREE.SphereGeometry(800, 24, 16),
      new THREE.ShaderMaterial({
        vertexShader: PREVIEW_SKY_VERT,
        fragmentShader: PREVIEW_SKY_FRAG,
        uniforms: { uSun: this.uniforms.uSun },
        side: THREE.BackSide,
        depthWrite: false,
        depthTest: false,
      }),
    );
    sky.renderOrder = -10;
    sky.frustumCulled = false;
    scene.add(sky);

    // Exact 64x64 procedural island/lagoon voxel terrain from Água realista – voxel.html
    const N = 64, HALF = N / 2;
    const H: number[][] = [];
    for (let i = 0; i < N; i++) {
      H[i] = [];
      for (let j = 0; j < N; j++) {
        const x = i - HALF, z = j - HALF, r = Math.hypot(x, z);
        const ring = 5 * Math.exp(-Math.pow((r - 20) / 7, 2));
        const pit = 5 * Math.exp(-Math.pow(r / 13, 2));
        H[i][j] = Math.round((fbm(x, z) - 0.5) * 4 + ring - pit + 0.5 - 0.15 * Math.max(r - 30, 0));
      }
    }
    const hAt = (i: number, j: number) => (i < 0 || j < 0 || i >= N || j >= N ? -12 : H[i][j]);
    const SAND: [number, number, number] = [0.86, 0.78, 0.55];
    const GRASS: [number, number, number] = [0.36, 0.6, 0.22];
    const DIRT: [number, number, number] = [0.45, 0.32, 0.2];
    const STONE: [number, number, number] = [0.5, 0.5, 0.52];
    const GRAVEL: [number, number, number] = [0.55, 0.52, 0.48];
    const blocks: [number, number, number, [number, number, number]][] = [];
    for (let i = 0; i < N; i++) {
      for (let j = 0; j < N; j++) {
        const top = H[i][j];
        const low = Math.min(top, hAt(i - 1, j), hAt(i + 1, j), hAt(i, j - 1), hAt(i, j + 1));
        for (let y = top; y >= Math.min(low, top - 1); y--) {
          const d = top - y;
          let c: [number, number, number];
          if (y <= 0) c = d === 0 ? SAND : GRAVEL;
          else if (top <= 1) c = SAND;
          else if (d === 0) c = top >= 6 ? STONE : GRASS;
          else if (d <= 2) c = DIRT;
          else c = STONE;
          blocks.push([i - HALF, y, j - HALF, c]);
        }
      }
    }
    const terrain = new THREE.InstancedMesh(new THREE.BoxGeometry(1, 1, 1), new THREE.MeshLambertMaterial(), blocks.length);
    const dummy = new THREE.Object3D();
    const col = new THREE.Color();
    blocks.forEach((b, k) => {
      dummy.position.set(b[0], b[1], b[2]);
      dummy.updateMatrix();
      terrain.setMatrixAt(k, dummy.matrix);
      const j = 0.93 + hash2(b[0] * 3.1, b[2] * 1.7 + b[1]) * 0.14;
      col.setRGB(b[3][0] * j, b[3][1] * j, b[3][2] * j, THREE.LinearSRGBColorSpace);
      terrain.setColorAt(k, col);
    });
    scene.add(terrain);

    const waterGeo = new THREE.PlaneGeometry(500, 500, 260, 260);
    waterGeo.rotateX(-Math.PI / 2);
    const waterMat = new THREE.ShaderMaterial({
      vertexShader: PREVIEW_WATER_VERT,
      fragmentShader: PREVIEW_WATER_FRAG,
      uniforms: this.uniforms,
      wireframe: this.wireframe,
    });
    const water = new THREE.Mesh(waterGeo, waterMat);
    water.frustumCulled = false;
    scene.add(water);

    // Orbit & zoom controls on canvas
    const ptrs = new Map<number, { x: number; y: number }>();
    let pd = 0;
    const pinch = () => {
      if (ptrs.size < 2) return 0;
      const [a, b] = [...ptrs.values()];
      return Math.hypot(a.x - b.x, a.y - b.y);
    };
    canvas.addEventListener('pointerdown', e => {
      try { canvas.setPointerCapture(e.pointerId); } catch { /* synthetic */ }
      ptrs.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.autoRotate = false;
      pd = pinch();
      e.stopPropagation();
    });
    canvas.addEventListener('pointermove', e => {
      const p = ptrs.get(e.pointerId);
      if (!p) return;
      const dx = e.clientX - p.x, dy = e.clientY - p.y;
      p.x = e.clientX;
      p.y = e.clientY;
      if (ptrs.size === 1) {
        this.theta -= dx * 0.006;
        this.elev = clamp(this.elev + dy * 0.005, 0.05, 1.45);
      } else {
        const d = pinch();
        if (pd && d) this.radius = clamp((this.radius * pd) / d, 10, 70);
        pd = d;
      }
      e.stopPropagation();
    });
    for (const evt of ['pointerup', 'pointercancel'] as const) {
      canvas.addEventListener(evt, e => {
        ptrs.delete(e.pointerId);
        pd = pinch();
      });
    }
    canvas.addEventListener(
      'wheel',
      e => {
        e.preventDefault();
        e.stopPropagation();
        this.radius = clamp(this.radius * (1 + e.deltaY * 0.001), 10, 70);
      },
      { passive: false },
    );

    this.canvas = canvas;
    this.renderer = renderer;
    this.scene = scene;
    this.camera = camera;
    this.directionalLight = dl;
    this.skyMesh = sky;
    this.terrainMesh = terrain;
    this.waterMesh = water;
  }

  private resize(host: HTMLElement): void {
    if (!this.renderer || !this.camera) return;
    const w = Math.max(240, Math.floor(host.clientWidth || 420));
    const h = Math.max(200, Math.floor(host.clientHeight || 360));
    this.renderer.setSize(w, h, false);
    this.camera.aspect = w / h;
    this.camera.updateProjectionMatrix();
    const draw = this.renderer.getDrawingBufferSize(new THREE.Vector2());
    const rw = Math.max(1, draw.x), rh = Math.max(1, draw.y);
    this.uniforms.uRes.value.set(rw, rh);
    if (!this.rt || this.rt.width !== rw || this.rt.height !== rh) {
      if (this.rt) {
        this.rt.depthTexture?.dispose();
        this.rt.dispose();
      }
      const rt = new THREE.WebGLRenderTarget(rw, rh, {
        minFilter: THREE.LinearFilter,
        magFilter: THREE.LinearFilter,
        format: THREE.RGBAFormat,
      });
      rt.depthTexture = new THREE.DepthTexture(rw, rh, THREE.UnsignedIntType);
      this.rt = rt;
      this.uniforms.tScene.value = rt.texture;
      this.uniforms.tDepth.value = rt.depthTexture;
    }
  }

  private renderFrame(): void {
    if (!this.renderer || !this.scene || !this.camera || !this.waterMesh || !this.skyMesh || !this.rt) return;
    const now = performance.now();
    const dt = Math.min((now - this.lastTick) / 1000, 0.05);
    this.lastTick = now;

    this.uniforms.uTime.value += dt * this.timeScale;
    this.fpsFrames++;
    if (now - this.fpsStamp > 500) {
      if (this.fpsEl) this.fpsEl.textContent = `${Math.round((this.fpsFrames * 1000) / (now - this.fpsStamp))} fps`;
      this.fpsFrames = 0;
      this.fpsStamp = now;
    }

    if (this.autoRotate) this.theta += dt * 0.06;
    const cam = this.camera;
    cam.position.set(
      Math.cos(this.elev) * Math.sin(this.theta) * this.radius,
      Math.max(-1 + Math.sin(this.elev) * this.radius, 1 + this.uniforms.uAmp.value * 2.5),
      Math.cos(this.elev) * Math.cos(this.theta) * this.radius,
    );
    cam.lookAt(0, -1, 0);
    cam.updateMatrixWorld();
    this.skyMesh.position.copy(cam.position);
    this.uniforms.uProjInv.value.copy(cam.projectionMatrixInverse);
    this.uniforms.uCamWorld.value.copy(cam.matrixWorld);

    this.waterMesh.visible = false;
    this.renderer.setRenderTarget(this.rt);
    this.renderer.render(this.scene, cam);
    this.renderer.setRenderTarget(null);
    this.waterMesh.visible = true;
    this.renderer.render(this.scene, cam);
  }

  dispose(): void {
    this.unmount();
    if (this.rt) {
      this.rt.depthTexture?.dispose();
      this.rt.dispose();
      this.rt = undefined;
    }
    this.skyMesh?.geometry.dispose();
    (this.skyMesh?.material as THREE.Material | undefined)?.dispose();
    this.terrainMesh?.geometry.dispose();
    (this.terrainMesh?.material as THREE.Material | undefined)?.dispose();
    this.waterMesh?.geometry.dispose();
    this.waterMesh?.material.dispose();
    this.renderer?.dispose();
    this.renderer = undefined;
    this.scene = undefined;
    this.camera = undefined;
    this.canvas = undefined;
  }
}
