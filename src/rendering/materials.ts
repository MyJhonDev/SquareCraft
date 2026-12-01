import * as THREE from 'three';
import { TEXTURES, TEXTURE_MANIFEST } from '../blocks/registry';
import { addFoliageWind } from './foliage-wind';
import type { GraphicsQuality } from '../persistence/settings';
import { IMPORTED_TEXTURE_SIZE } from './texture-import';
import {
  DEFAULT_WATER_SETTINGS,
  WORLD_WATER_FRAG,
  WORLD_WATER_VERT,
  hexToRawRGB,
  normalizeWaterSettings,
  sunDirFromElevation,
  type WaterSettings,
} from './water-shader';

const SUBMERGED_CAUSTIC_GLSL = `
float subCaustic(vec2 p,float t){
  float a=0.; vec2 q=p*.9;
  for(int i=0;i<3;i++){
    float fi=float(i);
    q+=vec2(sin(q.y*1.3+t*.7+fi*2.1),cos(q.x*1.1-t*.6+fi*1.7))*.5;
    a+=pow(1.-abs(sin(q.x*1.7+q.y*1.3+fi)),3.);
  }
  return a*a*.35;
}
`;

export class VoxelMaterials {
  readonly arrays = new Map<string, THREE.DataArrayTexture>();
  readonly animation = new Float32Array(TEXTURE_MANIFEST.arrays['16x16'].layers);
  private readonly animatedTextures = Object.values(TEXTURES).filter(t => t.frames.length > 0);
  private readonly animatedDurations = this.animatedTextures.map(t => t.frames.reduce((s, f) => s + f.ticks, 0));
  private readonly animatedLayers = new Float32Array(this.animatedTextures.length);
  private lastAnimTick = -1;
  private originalTextureData?:Uint8Array;
  private rippleSlot = 0;
  private waterTimeScale = DEFAULT_WATER_SETTINGS.tScale;
  private waterOctaveBudget = 12;
  private waterVertexOctaveBudget = 6;
  private readonly ripples = [
    new THREE.Vector4(0, 0, -99, 0),
    new THREE.Vector4(0, 0, -99, 0),
    new THREE.Vector4(0, 0, -99, 0),
    new THREE.Vector4(0, 0, -99, 0),
  ];

  readonly uniforms = {
    uAnimatedLayers: { value: this.animatedLayers },
    uTime: { value: 0 },
    uAO: { value: 1 },
    uWindStrength: { value: 0.85 },
    uWaterWave: { value: DEFAULT_WATER_SETTINGS.amp },
    uWaterClarity: { value: 0.92 },
    uWaterDetail: { value: 1 },
    uSunDir: { value: new THREE.Vector3(0.45, 0.82, 0.35) },
    uSunColor: { value: new THREE.Color('#fff0d1') },
    uSkyTop: { value: new THREE.Color('#4b86de') },
    uSkyHorizon: { value: new THREE.Color('#b4d2ef') },
    uDaylight: { value: 1 },
    uRain: { value: 0 },
    uCameraSubmerged: { value: 0 },
    uSubAbs: { value: new THREE.Vector3(DEFAULT_WATER_SETTINGS.absR, DEFAULT_WATER_SETTINGS.absG, DEFAULT_WATER_SETTINGS.absB) },
    uSubCaus: { value: DEFAULT_WATER_SETTINGS.caus },
    uRipples: { value: this.ripples },
  };

  readonly waterUniforms = {
    uTime: { value: 0 },
    uSun: { value: sunDirFromElevation(DEFAULT_WATER_SETTINGS.sunEl) },
    tScene: { value: null as THREE.Texture | null },
    tDepth: { value: null as THREE.DepthTexture | null },
    uRes: { value: new THREE.Vector2(1, 1) },
    uNear: { value: 0.05 },
    uFar: { value: 220 },
    uExposure: { value: 1.12 },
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
    uDaylight: { value: 1 },
    uRain: { value: 0 },
    uCameraSubmerged: { value: 0 },
    uFogColor: { value: new THREE.Vector3(0.74, 0.85, 0.95) },
    uFogNear: { value: 120 },
    uFogFar: { value: 230 },
    uRipples: { value: this.ripples },
  };

  opaque!: THREE.MeshLambertMaterial;
  cutout!: THREE.MeshLambertMaterial;
  blend!: THREE.MeshLambertMaterial;
  water!: THREE.ShaderMaterial;
  depth!: THREE.MeshDepthMaterial;
  distance!: THREE.MeshDistanceMaterial;

  /** Spawn an interactive 3D circular wave ring on the water surface. */
  addWaterRipple(x: number, z: number, strength = 1): void {
    const now = this.waterUniforms.uTime.value;
    for (const r of this.ripples) {
      if (now - r.z < 0.12 && Math.hypot(r.x - x, r.y - z) < 0.65) {
        r.w = Math.min(1.6, Math.max(r.w, strength));
        return;
      }
    }
    const target = this.ripples[this.rippleSlot];
    target.set(x, z, now, Math.min(1.6, Math.max(0.15, strength)));
    this.rippleSlot = (this.rippleSlot + 1) & 3;
  }

  canOverrideTexture(key:string):boolean{
    const texture=TEXTURES[key];return!!texture&&texture.array==='16x16'&&texture.frames.length===0;
  }
  applyTexturePixels(key:string,pixels:Uint8Array):void{
    const entry=TEXTURES[key];if(!this.canOverrideTexture(key)||!entry)throw new Error('Escolha uma textura estática de bloco compatível.');
    const expected=IMPORTED_TEXTURE_SIZE*IMPORTED_TEXTURE_SIZE*4;
    if(pixels.length!==expected)throw new Error('A textura precisa ser normalizada para 16×16 RGBA.');
    const array=this.arrays.get('16x16');if(!array)throw new Error('As texturas do mundo ainda estão carregando.');
    (array.image.data as Uint8Array).set(pixels,entry.layer*expected);array.needsUpdate=true;
  }
  restoreTexture(key:string):void{
    const entry=TEXTURES[key];if(!this.canOverrideTexture(key)||!entry)throw new Error('Essa textura não pode ser restaurada aqui.');
    const array=this.arrays.get('16x16');if(!array||!this.originalTextureData)throw new Error('As texturas originais ainda estão carregando.');
    const size=IMPORTED_TEXTURE_SIZE*IMPORTED_TEXTURE_SIZE*4,start=entry.layer*size;
    (array.image.data as Uint8Array).set(this.originalTextureData.subarray(start,start+size),start);array.needsUpdate=true;
  }

  applyWaterSettings(raw: WaterSettings): void {
    const w = normalizeWaterSettings(raw);
    this.waterTimeScale = w.tScale;
    this.uniforms.uWaterWave.value = w.amp;
    this.uniforms.uSubAbs.value.set(w.absR, w.absG, w.absB);
    this.uniforms.uSubCaus.value = w.caus;
    const u = this.waterUniforms;
    u.uAmp.value = w.amp;
    u.uFreq.value = w.freq;
    u.uSpeed.value = w.speed;
    u.uShape.value = w.shape;
    u.uPull.value = w.pull;
    u.uFreqS.value = w.freqS;
    u.uAmpD.value = w.ampD;
    u.uSpdS.value = w.spdS;
    u.uDir.value = w.dir;
    u.uOct.value = Math.min(w.oct, this.waterOctaveBudget);
    u.uVOct.value = Math.min(w.vOct, this.waterVertexOctaveBudget);
    u.uCrest.value = w.crest;
    u.uFoam.value = w.foam;
    u.uCaus.value = w.caus;
    u.uRefr.value = w.refr;
    u.uAbs.value.set(w.absR, w.absG, w.absB);
    hexToRawRGB(w.deepColor, u.uDeep.value);
    sunDirFromElevation(w.sunEl, u.uSun.value);
  }

  syncWaterCamera(
    tScene: THREE.Texture,
    tDepth: THREE.DepthTexture,
    drawWidth: number,
    drawHeight: number,
    camera: THREE.PerspectiveCamera,
    fog: THREE.Fog | null,
    exposure = 1.12,
  ): void {
    const u = this.waterUniforms;
    u.tScene.value = tScene;
    u.tDepth.value = tDepth;
    u.uRes.value.set(Math.max(1, drawWidth), Math.max(1, drawHeight));
    u.uNear.value = camera.near;
    u.uFar.value = camera.far;
    u.uExposure.value = exposure;
    u.uProjInv.value.copy(camera.projectionMatrixInverse);
    u.uCamWorld.value.copy(camera.matrixWorld);
    if (fog) {
      // Convert linear fog color to display sRGB to match ShaderMaterial output
      const fc = fog.color;
      const toSRGB = (v: number) => (v <= 0.0031308 ? v * 12.92 : Math.pow(Math.max(v, 0), 1 / 2.4) * 1.055 - 0.055);
      u.uFogColor.value.set(toSRGB(fc.r), toSRGB(fc.g), toSRGB(fc.b));
      u.uFogNear.value = fog.near;
      u.uFogFar.value = fog.far;
    }
  }

  async load(onProgress: (progress: number) => void): Promise<void> {
    const entries = Object.entries(TEXTURE_MANIFEST.arrays);
    let done = 0;
    for (const [key, info] of entries) {
      const response = await fetch(`${import.meta.env.BASE_URL}${info.url}`);
      if (!response.ok) throw new Error(`Texturas não carregaram: ${info.url}`);
      const buffer = await response.arrayBuffer();
      if (buffer.byteLength !== info.bytes) throw new Error('Arquivo de texturas incompleto.');
      const pixels=new Uint8Array(buffer);
      if(key==='16x16')this.originalTextureData=pixels.slice();
      const texture = new THREE.DataArrayTexture(pixels, info.width, info.height, info.layers);
      texture.colorSpace = THREE.SRGBColorSpace;
      texture.wrapS = texture.wrapT = THREE.RepeatWrapping;
      texture.magFilter = THREE.NearestFilter;
      texture.minFilter = key === '64x64' ? THREE.NearestFilter : THREE.NearestMipmapNearestFilter;
      texture.generateMipmaps = key !== '64x64';
      texture.unpackAlignment = 1;
      texture.needsUpdate = true;
      this.arrays.set(key, texture);
      onProgress(++done / entries.length);
    }
    for (let i = 0; i < this.animation.length; i++) this.animation[i] = i;
    this.animatedTextures.forEach((t, i) => (this.animatedLayers[i] = t.layer));
    if (Object.values(TEXTURES).some(t => !['16x16', '64x64'].includes(t.array))) {
      throw new Error('Resolução de texture array não suportada.');
    }
    const array = this.arrays.get('16x16');
    if (!array) throw new Error('Texture array obrigatório ausente.');
    const atlas = this.arrays.get('64x64');
    if (!atlas) throw new Error('A textura original do baú não carregou.');
    const layerMap = this.animatedTextures.map((t, i) => `if(abs(tile-${t.layer}.0)<.25) layer=uAnimatedLayers[${i}];`).join('\n');
    const sampleTiles = `vec4 sampleTiles(vec2 coord,float tile){if(tile>=4096.0)return texture(uChest,vec3(coord,tile-4096.0));float layer=tile;${layerMap}return texture(uTiles,vec3(coord,layer));}`;
    const directionalInfo = 'getDirectionalLightInfo( directionalLight, directLight );';
    const directLighting = THREE.ShaderChunk.lights_fragment_begin.replace(
      directionalInfo,
      `${directionalInfo}\n directLight.color*=clamp(vSkyLight,0.0,1.0);`,
    );
    if (directLighting === THREE.ShaderChunk.lights_fragment_begin) {
      throw new Error('A integração de skylight não corresponde ao shader desta versão do Three.js.');
    }

    const make = (kind: 'opaque' | 'cutout' | 'blend') => {
      const material = new THREE.MeshLambertMaterial({
        vertexColors: true,
        color: 0xffffff,
        side: kind === 'opaque' ? THREE.FrontSide : THREE.DoubleSide,
        alphaTest: kind === 'cutout' ? 0.45 : 0,
        transparent: kind === 'blend',
        depthWrite: kind !== 'blend',
        opacity: kind === 'blend' ? 0.88 : 1,
      });
      material.onBeforeCompile = shader => {
        Object.assign(shader.uniforms, this.uniforms, { uTiles: { value: array }, uChest: { value: atlas } });
        shader.vertexShader = `attribute float tile; attribute float ao; attribute float emissive; attribute float skyLight; attribute float blockLight; varying float vBlockLight; varying float vSkyLight; varying vec2 vTileUV; varying float vTile; varying float vAO; varying float vGlow; varying vec3 vVoxelWorld; varying float vUpFacing;\n${shader.vertexShader}`;
        shader.vertexShader = shader.vertexShader.replace(
          '#include <uv_vertex>',
          '#include <uv_vertex>\nvTileUV=uv; vTile=tile; vAO=ao; vGlow=emissive; vSkyLight=skyLight; vBlockLight=blockLight;',
        );
        shader.vertexShader = addFoliageWind(shader.vertexShader);
        shader.vertexShader = shader.vertexShader.replace(
          '#include <project_vertex>',
          'vVoxelWorld=(modelMatrix*vec4(transformed,1.0)).xyz;\nvUpFacing=normal.y;\n#include <project_vertex>',
        );
        shader.fragmentShader = `uniform highp sampler2DArray uTiles; uniform highp sampler2DArray uChest; uniform float uAnimatedLayers[${this.animatedLayers.length}]; uniform float uTime; uniform float uAO; uniform float uDaylight; uniform float uCameraSubmerged; uniform float uWaterDetail; uniform vec3 uSunDir; uniform vec3 uSubAbs; uniform float uSubCaus; varying float vBlockLight; varying float vSkyLight; varying vec2 vTileUV; varying float vTile; varying float vAO; varying float vGlow; varying vec3 vVoxelWorld; varying float vUpFacing;\n${sampleTiles}\n${SUBMERGED_CAUSTIC_GLSL}\n${shader.fragmentShader}`;
        const sample =
          kind === 'blend'
            ? 'vec2 tileUV=vTileUV+vec2(sin(uTime*.3)*.025,uTime*.012);'
            : 'vec2 tileUV=vTileUV;';
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <map_fragment>',
          `${sample}\nvec4 tileColor=sampleTiles(tileUV,vTile);\ndiffuseColor*=tileColor;`,
        );
        shader.fragmentShader = shader.fragmentShader.replace('#include <lights_fragment_begin>', directLighting);
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <lights_fragment_end>',
          `#include <lights_fragment_end>
float aoStrength=vGlow<-0.05?uAO*0.35:uAO;
float voxelAO=mix(1.0,vAO,aoStrength);
reflectedLight.indirectDiffuse*=mix(0.025,1.0,vSkyLight)*voxelAO;
reflectedLight.indirectDiffuse+=diffuseColor.rgb*vec3(1.0,0.72,0.43)*pow(vBlockLight,1.65)*0.8*voxelAO;
if(uCameraSubmerged>0.5){
  float subDist=length(vViewPosition);
  vec3 waterAbsorb=exp(-subDist*uSubAbs*0.18);
  reflectedLight.directDiffuse*=waterAbsorb;
  reflectedLight.indirectDiffuse*=waterAbsorb;
  if(uWaterDetail>0.2&&vSkyLight>0.12&&uSubCaus>0.01){
    float c=subCaustic(vVoxelWorld.xz,uTime)*uSubCaus;
    float upMask=clamp(vUpFacing*0.5+0.5,0.15,1.0);
    float depthFade=exp(-subDist*0.05);
    reflectedLight.directDiffuse+=diffuseColor.rgb*c*vSkyLight*(0.25+0.75*uDaylight)*upMask*depthFade;
  }
}`,
        );
        shader.fragmentShader = shader.fragmentShader.replace(
          '#include <emissivemap_fragment>',
          '#include <emissivemap_fragment>\ntotalEmissiveRadiance+=tileColor.rgb*max(vGlow,0.0)*.85;',
        );
      };
      material.customProgramCacheKey = () => `fronteira-array-${kind}-voxel-light-13`;
      return material;
    };
    this.opaque = make('opaque');
    this.cutout = make('cutout');
    this.blend = make('blend');

    // Exact realistic voxel water shader (Água realista – voxel.html)
    this.water = new THREE.ShaderMaterial({
      vertexShader: WORLD_WATER_VERT,
      fragmentShader: WORLD_WATER_FRAG,
      uniforms: this.waterUniforms,
      side: THREE.DoubleSide,
      depthWrite: true,
      transparent: false,
    });

    this.depth = new THREE.MeshDepthMaterial({ depthPacking: THREE.RGBADepthPacking, alphaTest: 0.45, side: THREE.DoubleSide });
    this.depth.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.uniforms, { uTiles: { value: array }, uChest: { value: atlas } });
      shader.vertexShader = `attribute float tile; varying float vTile; varying vec2 vTileUV;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvTile=tile;vTileUV=uv;');
      shader.vertexShader = addFoliageWind(shader.vertexShader);
      shader.fragmentShader = `uniform highp sampler2DArray uTiles; uniform highp sampler2DArray uChest; uniform float uAnimatedLayers[${this.animatedLayers.length}]; varying float vTile; varying vec2 vTileUV;\n${sampleTiles}\n${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a*=sampleTiles(vTileUV,vTile).a;');
    };
    this.depth.customProgramCacheKey = () => 'fronteira-array-depth-wind-2';

    this.distance = new THREE.MeshDistanceMaterial({ alphaTest: 0.45, side: THREE.DoubleSide });
    this.distance.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, this.uniforms, { uTiles: { value: array }, uChest: { value: atlas } });
      shader.vertexShader = `attribute float tile; varying float vTile; varying vec2 vTileUV;\n${shader.vertexShader}`;
      shader.vertexShader = shader.vertexShader.replace('#include <uv_vertex>', '#include <uv_vertex>\nvTile=tile;vTileUV=uv;');
      shader.vertexShader = addFoliageWind(shader.vertexShader);
      shader.fragmentShader = `uniform highp sampler2DArray uTiles; uniform highp sampler2DArray uChest; uniform float uAnimatedLayers[${this.animatedLayers.length}]; varying float vTile; varying vec2 vTileUV;\n${sampleTiles}\n${shader.fragmentShader}`;
      shader.fragmentShader = shader.fragmentShader.replace('#include <map_fragment>', 'diffuseColor.a*=sampleTiles(vTileUV,vTile).a;');
    };
    this.distance.customProgramCacheKey = () => 'fronteira-array-distance-wind-3';
  }

  syncEnvironment(
    sunDir: THREE.Vector3,
    sunColor: THREE.Color,
    skyTop: THREE.Color,
    skyHorizon: THREE.Color,
    daylight: number,
    rain: number,
    submerged: boolean,
  ): void {
    this.uniforms.uSunDir.value.copy(sunDir);
    this.uniforms.uSunColor.value.copy(sunColor);
    this.uniforms.uSkyTop.value.copy(skyTop);
    this.uniforms.uSkyHorizon.value.copy(skyHorizon);
    this.uniforms.uDaylight.value = daylight;
    this.uniforms.uRain.value = rain;
    this.uniforms.uCameraSubmerged.value = submerged ? 1 : 0;

    this.waterUniforms.uDaylight.value = daylight;
    this.waterUniforms.uRain.value = rain;
    this.waterUniforms.uCameraSubmerged.value = submerged ? 1 : 0;
  }

  update(time: number, ao = true): void {
    this.uniforms.uTime.value = time;
    this.uniforms.uAO.value = ao ? 1 : 0;
    this.waterUniforms.uTime.value = time * this.waterTimeScale;
    const ticks = Math.floor(time * 20);
    if (ticks === this.lastAnimTick) return;
    this.lastAnimTick = ticks;
    for (let index = 0; index < this.animatedTextures.length; index++) {
      const texture = this.animatedTextures[index];
      const duration = this.animatedDurations[index];
      let t = ticks % duration;
      for (let f = 0; f < texture.frames.length; f++) {
        const frame = texture.frames[f];
        if (t < frame.ticks) {
          this.animation[texture.layer] = frame.layer;
          this.animatedLayers[index] = frame.layer;
          break;
        }
        t -= frame.ticks;
      }
    }
  }

  configure(quality: GraphicsQuality, maxAnisotropy: number, mobile = false): void {
    const requestedAnisotropy=quality==='ultra'?16:quality==='high'?8:quality==='medium'?4:1;
    const anisotropy=Math.max(1,Math.min(maxAnisotropy,mobile?Math.min(requestedAnisotropy,4):requestedAnisotropy));
    if(!mobile){this.waterOctaveBudget=12;this.waterVertexOctaveBudget=6;}
    else if(quality==='ultra'){this.waterOctaveBudget=8;this.waterVertexOctaveBudget=4;}
    else if(quality==='high'){this.waterOctaveBudget=7;this.waterVertexOctaveBudget=4;}
    else if(quality==='medium'){this.waterOctaveBudget=6;this.waterVertexOctaveBudget=3;}
    else{this.waterOctaveBudget=4;this.waterVertexOctaveBudget=2;}
    for (const texture of this.arrays.values()) {
      if (texture.anisotropy !== anisotropy) {
        texture.anisotropy = anisotropy;
        texture.needsUpdate = true;
      }
    }
    this.uniforms.uWaterClarity.value = quality === 'ultra' ? 0.92 : quality === 'high' ? 0.86 : quality === 'medium' ? 0.78 : 0.66;
    this.uniforms.uWaterDetail.value = quality === 'ultra' ? 1 : quality === 'high' ? 0.85 : quality === 'medium' ? 0.55 : 0;
  }

  dispose(): void {
    for (const t of this.arrays.values()) t.dispose();
    this.opaque?.dispose();
    this.cutout?.dispose();
    this.blend?.dispose();
    this.water?.dispose();
    this.depth?.dispose();
    this.distance?.dispose();
  }
}
