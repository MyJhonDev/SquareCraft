import * as THREE from 'three';
import { bounded } from '../player/controls';

export type WaterPreset = 'normal' | 'calma' | 'forte' | 'tempestade' | 'custom';

export interface WaterSettings {
  preset: WaterPreset;
  amp: number;
  freq: number;
  speed: number;
  shape: number;
  pull: number;
  freqS: number;
  ampD: number;
  spdS: number;
  dir: number;
  oct: number;
  vOct: number;
  crest: number;
  foam: number;
  caus: number;
  refr: number;
  absR: number;
  absG: number;
  absB: number;
  deepColor: string;
  sunEl: number;
  tScale: number;
}

export interface WaterSliderSpec {
  key: Exclude<keyof WaterSettings, 'preset' | 'deepColor'>;
  label: string;
  min: number;
  max: number;
  step: number;
  group: 'waves' | 'detail' | 'optics';
}

export const WATER_SLIDERS: readonly WaterSliderSpec[] = [
  { key: 'amp',    label: 'Altura das ondas',       min: 0.02, max: 1.00, step: 0.01, group: 'waves' },
  { key: 'freq',   label: 'Frequência',             min: 0.15, max: 1.60, step: 0.01, group: 'waves' },
  { key: 'speed',  label: 'Velocidade',             min: 0.20, max: 4.00, step: 0.05, group: 'waves' },
  { key: 'shape',  label: 'Pontiagudez',            min: 0.50, max: 6.00, step: 0.10, group: 'waves' },
  { key: 'pull',   label: 'Arrasto da crista',      min: 0.00, max: 1.00, step: 0.01, group: 'waves' },
  { key: 'freqS',  label: 'Escala freq por oitava', min: 1.10, max: 1.80, step: 0.01, group: 'waves' },
  { key: 'ampD',   label: 'Queda amp por oitava',   min: 0.40, max: 0.85, step: 0.01, group: 'waves' },
  { key: 'spdS',   label: 'Escala vel por oitava',  min: 0.90, max: 1.30, step: 0.01, group: 'waves' },
  { key: 'dir',    label: 'Direção',                min: 0.00, max: 6.28, step: 0.01, group: 'waves' },
  { key: 'tScale', label: 'Velocidade do tempo',    min: 0.00, max: 3.00, step: 0.05, group: 'waves' },
  { key: 'oct',    label: 'Oitavas (pixel)',        min: 1,    max: 12,   step: 1,    group: 'detail' },
  { key: 'vOct',   label: 'Oitavas (malha)',        min: 1,    max: 6,    step: 1,    group: 'detail' },
  { key: 'crest',  label: 'Espuma de crista',       min: 0.30, max: 2.50, step: 0.01, group: 'detail' },
  { key: 'foam',   label: 'Espuma geral',           min: 0.00, max: 2.00, step: 0.01, group: 'detail' },
  { key: 'caus',   label: 'Cáusticas',              min: 0.00, max: 2.50, step: 0.05, group: 'detail' },
  { key: 'refr',   label: 'Refração',               min: 0.00, max: 3.00, step: 0.05, group: 'detail' },
  { key: 'absR',   label: 'Absorção vermelho',      min: 0.02, max: 1.20, step: 0.01, group: 'optics' },
  { key: 'absG',   label: 'Absorção verde',         min: 0.02, max: 1.20, step: 0.01, group: 'optics' },
  { key: 'absB',   label: 'Absorção azul',          min: 0.02, max: 1.20, step: 0.01, group: 'optics' },
  { key: 'sunEl',  label: 'Altura do sol',          min: 0.08, max: 1.30, step: 0.01, group: 'optics' },
];

const BASE_NORMAL: Omit<WaterSettings, 'preset'> = {
  amp: 0.2,
  freq: 0.55,
  speed: 1.1,
  shape: 2,
  pull: 0.35,
  freqS: 1.32,
  ampD: 0.62,
  spdS: 1.07,
  dir: 0,
  oct: 9,
  vOct: 3,
  crest: 2,
  foam: 1,
  caus: 0.9,
  refr: 1,
  absR: 0.4,
  absG: 0.085,
  absB: 0.05,
  deepColor: '#042b38',
  sunEl: 0.65,
  tScale: 1,
};

export const WATER_PRESETS: Record<Exclude<WaterPreset, 'custom'>, WaterSettings> = {
  normal: { preset: 'normal', ...BASE_NORMAL },
  calma: {
    preset: 'calma',
    ...BASE_NORMAL,
    amp: 0.06,
    freq: 0.7,
    speed: 0.8,
    shape: 1.5,
    pull: 0.2,
    oct: 7,
    crest: 2.5,
    foam: 0.8,
  },
  forte: {
    preset: 'forte',
    ...BASE_NORMAL,
    amp: 0.4,
    freq: 0.45,
    speed: 1.5,
    shape: 2.8,
    pull: 0.5,
    oct: 10,
    vOct: 4,
    crest: 1,
    foam: 1.1,
  },
  tempestade: {
    preset: 'tempestade',
    ...BASE_NORMAL,
    amp: 0.65,
    freq: 0.38,
    speed: 2,
    shape: 3.4,
    pull: 0.65,
    freqS: 1.36,
    ampD: 0.68,
    spdS: 1.1,
    oct: 11,
    vOct: 5,
    crest: 0.65,
    foam: 1.3,
  },
};

export const DEFAULT_WATER_SETTINGS: WaterSettings = { ...WATER_PRESETS.forte };

const HEX_COLOR_RE = /^#[0-9a-fA-F]{6}$/;

export function normalizeHexColor(value: unknown, fallback = '#042b38'): string {
  if (typeof value !== 'string') return fallback;
  const trimmed = value.trim().toLowerCase();
  return HEX_COLOR_RE.test(trimmed) ? trimmed : fallback;
}

export function hexToRawRGB(hex: string, target = new THREE.Vector3()): THREE.Vector3 {
  const clean = normalizeHexColor(hex);
  const r = parseInt(clean.slice(1, 3), 16) / 255;
  const g = parseInt(clean.slice(3, 5), 16) / 255;
  const b = parseInt(clean.slice(5, 7), 16) / 255;
  return target.set(r, g, b);
}

export function sunDirFromElevation(sunEl: number, target = new THREE.Vector3()): THREE.Vector3 {
  return target.set(Math.cos(sunEl) * 0.844, Math.sin(sunEl), Math.cos(sunEl) * 0.536).normalize();
}

export function normalizeWaterSettings(raw: Partial<WaterSettings> | null | undefined): WaterSettings {
  const v = raw && typeof raw === 'object' ? raw : {};
  const preset: WaterPreset =
    v.preset === 'normal' || v.preset === 'calma' || v.preset === 'forte' || v.preset === 'tempestade' || v.preset === 'custom'
      ? v.preset
      : DEFAULT_WATER_SETTINGS.preset;
  const d = DEFAULT_WATER_SETTINGS;
  return {
    preset,
    amp: bounded(v.amp, d.amp, 0.02, 1.0),
    freq: bounded(v.freq, d.freq, 0.15, 1.6),
    speed: bounded(v.speed, d.speed, 0.2, 4.0),
    shape: bounded(v.shape, d.shape, 0.5, 6.0),
    pull: bounded(v.pull, d.pull, 0, 1.0),
    freqS: bounded(v.freqS, d.freqS, 1.1, 1.8),
    ampD: bounded(v.ampD, d.ampD, 0.4, 0.85),
    spdS: bounded(v.spdS, d.spdS, 0.9, 1.3),
    dir: bounded(v.dir, d.dir, 0, 6.28),
    oct: Math.round(bounded(v.oct, d.oct, 1, 12)),
    vOct: Math.round(bounded(v.vOct, d.vOct, 1, 6)),
    crest: bounded(v.crest, d.crest, 0.3, 2.5),
    foam: bounded(v.foam, d.foam, 0, 2.0),
    caus: bounded(v.caus, d.caus, 0, 2.5),
    refr: bounded(v.refr, d.refr, 0, 3.0),
    absR: bounded(v.absR, d.absR, 0.02, 1.2),
    absG: bounded(v.absG, d.absG, 0.02, 1.2),
    absB: bounded(v.absB, d.absB, 0.02, 1.2),
    deepColor: normalizeHexColor(v.deepColor, d.deepColor),
    sunEl: bounded(v.sunEl, d.sunEl, 0.08, 1.3),
    tScale: bounded(v.tScale, d.tScale, 0, 3.0),
  };
}

export function exportWaterConfigJSON(w: WaterSettings): string {
  const round = (n: number) => +n.toFixed(3);
  return JSON.stringify({
    uAmp: round(w.amp),
    uFreq: round(w.freq),
    uSpeed: round(w.speed),
    uShape: round(w.shape),
    uPull: round(w.pull),
    uFreqS: round(w.freqS),
    uAmpD: round(w.ampD),
    uSpdS: round(w.spdS),
    uDir: round(w.dir),
    uOct: w.oct,
    uVOct: w.vOct,
    uCrest: round(w.crest),
    uFoam: round(w.foam),
    uCaus: round(w.caus),
    uRefr: round(w.refr),
    abs0: round(w.absR),
    abs1: round(w.absG),
    abs2: round(w.absB),
    sunEl: round(w.sunEl),
    tScale: round(w.tScale),
    deep: w.deepColor,
  });
}

/* ---------- Exact GLSL chunks from Água realista – voxel.html ---------- */
export const WATER_SKY_GLSL = `
uniform vec3 uSun;
vec3 skyCol(vec3 d){
  float h=clamp(d.y,0.,1.);
  vec3 c=mix(vec3(.74,.85,.95),vec3(.22,.46,.86),pow(h,.45));
  float s=max(dot(d,uSun),0.);
  c+=vec3(1.,.88,.65)*(pow(s,900.)*14.+pow(s,10.)*.18);
  return c;
}`;

export const WATER_WAVES_GLSL = `
uniform float uTime,uAmp,uFreq,uSpeed,uShape,uPull,uFreqS,uAmpD,uSpdS,uDir;
float wave(vec2 p,int n,out vec2 g){
  float f=uFreq,s=uSpeed,a=uAmp,h=0.,ang=uDir;
  float mw=.44/sqrt(uShape);
  g=vec2(0.);
  for(int i=0;i<12;i++){
    if(i>=n)break;
    vec2 d=vec2(cos(ang),sin(ang));
    float x=dot(d,p)*f+uTime*s;
    float w=exp(uShape*(sin(x)-1.));
    float dw=w*uShape*cos(x);
    h+=a*(w-mw);
    g+=d*f*a*dw;
    p+=d*dw*a*uPull;
    f*=uFreqS; s*=uSpdS; a*=uAmpD; ang+=2.39996;
  }
  return h;
}`;

export const PREVIEW_SKY_VERT = `varying vec3 vDir;void main(){vDir=position;gl_Position=projectionMatrix*viewMatrix*modelMatrix*vec4(position,1.);}`;
export const PREVIEW_SKY_FRAG = WATER_SKY_GLSL + `\nvarying vec3 vDir;void main(){gl_FragColor=vec4(skyCol(normalize(vDir)),1.);}`;

export const PREVIEW_WATER_VERT = WATER_WAVES_GLSL + `
uniform int uVOct;
varying vec3 vWorld; varying float vViewZ;
void main(){
  vec4 w=modelMatrix*vec4(position,1.);
  vec2 g; w.y+=wave(w.xz,uVOct,g);
  vWorld=w.xyz;
  vec4 mv=viewMatrix*w; vViewZ=-mv.z;
  gl_Position=projectionMatrix*mv;
}`;

export const PREVIEW_WATER_FRAG = WATER_SKY_GLSL + WATER_WAVES_GLSL + `
uniform sampler2D tScene,tDepth;
uniform vec2 uRes; uniform float uNear,uFar;
uniform mat4 uProjInv,uCamWorld;
uniform int uOct;
uniform vec3 uAbs,uDeep;
uniform float uCaus,uFoam,uCrest,uRefr;
varying vec3 vWorld; varying float vViewZ;

float linZ(float d){float z=d*2.-1.;return 2.*uNear*uFar/(uFar+uNear-z*(uFar-uNear));}

float caustic(vec2 p,float t){
  float a=0.; vec2 q=p*.9;
  for(int i=0;i<3;i++){
    float fi=float(i);
    q+=vec2(sin(q.y*1.3+t*.7+fi*2.1),cos(q.x*1.1-t*.6+fi*1.7))*.5;
    a+=pow(1.-abs(sin(q.x*1.7+q.y*1.3+fi)),3.);
  }
  return a*a*.35;
}

void main(){
  vec2 suv=gl_FragCoord.xy/uRes;
  vec3 V=normalize(cameraPosition-vWorld);
  float dist=length(cameraPosition-vWorld);

  vec2 g; float hh=wave(vWorld.xz,uOct,g);
  g*=1.-.85*smoothstep(35.,150.,dist);
  vec3 N=normalize(vec3(-g.x,1.,-g.y));

  float d0=texture2D(tDepth,suv).r;
  float z0=linZ(d0);
  vec2 ruv=suv+N.xz*.05*uRefr*clamp(z0-vViewZ,0.,2.)/(1.+vViewZ*.05);
  float dd=texture2D(tDepth,ruv).r;
  float z1=linZ(dd);
  if(z1<vViewZ){ruv=suv;dd=d0;z1=z0;}
  float thick=clamp(z1-vViewZ,0.,40.);
  vec3 bg=texture2D(tScene,ruv).rgb;

  vec4 vp=uProjInv*vec4(ruv*2.-1.,dd*2.-1.,1.); vp/=vp.w;
  vec3 bp=(uCamWorld*vp).xyz;
  float cs=caustic(bp.xz,uTime)*exp(-max(-bp.y,0.)*.3)*step(bp.y,0.)*step(dd,.9999);
  bg*=1.+cs*uCaus;

  vec3 tr=exp(-thick*uAbs);
  vec3 deep=uDeep;
  vec3 under=bg*tr+deep*(1.-exp(-thick*.1));

  vec3 R=reflect(-V,N); R.y=abs(R.y);
  vec3 refl=skyCol(normalize(R));
  float F=.02+.98*pow(1.-max(dot(N,V),0.),5.);
  vec3 col=mix(under,refl,F);

  float foam=(1.-smoothstep(0.,.7,thick))*(.55+.45*sin(vWorld.x*3.1+uTime*1.3)*sin(vWorld.z*2.7-uTime));
  float crest=smoothstep(uCrest,uCrest+.3,hh/max(uAmp,.001)+.1*sin(vWorld.x*5.+vWorld.z*4.+uTime*2.))*(1.-smoothstep(60.,160.,dist));
  foam=max(foam,crest*.9)*uFoam;
  col=mix(col,vec3(.93,.96,.98),clamp(foam,0.,1.)*.75);
  col=mix(col,vec3(.74,.85,.95),smoothstep(120.,230.,dist));
  gl_FragColor=vec4(col,1.);
}`;

/* ---------- In-game 3D Voxel World Water Shader (same Água realista – voxel.html shader integrated with chunks) ---------- */
export const WORLD_WATER_VERT = WATER_WAVES_GLSL + `
attribute float skyLight;
attribute float blockLight;
attribute float ao;
attribute float emissive;
attribute vec3 color;
uniform int uVOct;
uniform vec4 uRipples[4];
varying vec3 vWorld;
varying float vBaseY;
varying float vViewZ;
varying vec3 vFaceNormal;
varying float vSkyLight;
varying float vBlockLight;
varying float vShore;
varying float vShoreWash;

float evalRippleHeight(vec2 xz,float t){
  float h=0.;
  for(int i=0;i<4;i++){
    vec4 rp=uRipples[i];
    float age=t-rp.z;
    if(rp.w<=.001||age<0.||age>3.8)continue;
    float dist=length(xz-rp.xy);
    float diff=dist-age*2.45;
    float env=exp(-diff*diff*1.75)*exp(-age*.95)*exp(-dist*.14)*rp.w;
    h+=sin(diff*7.4)*env*.045;
  }
  return h;
}

void main(){
  vec4 w=modelMatrix*vec4(position,1.);
  vBaseY=w.y;
  vFaceNormal=normalize(mat3(modelMatrix)*normal);
  vSkyLight=skyLight;
  vBlockLight=blockLight;
  vShore=clamp(color.r,0.,1.);
  vShoreWash=step(1.5,color.r);

  // Match the submitted HTML's open surface: no voxel-floor clamp or shallow-water
  // amplitude limiter. Side-face top vertices use emissive as a 0/1 wave-edge tag.
  if(normal.y>0.35||emissive>0.5){
    vec2 g;
    float waveHeight=wave(w.xz,uVOct,g)+evalRippleHeight(w.xz,uTime);
    w.y+=waveHeight;
  }
  vWorld=w.xyz;
  vec4 mv=viewMatrix*w;
  vViewZ=-mv.z;
  gl_Position=projectionMatrix*mv;
}`;

export const WORLD_WATER_FRAG = WATER_SKY_GLSL + WATER_WAVES_GLSL + `
uniform sampler2D tScene,tDepth;
uniform vec2 uRes;
uniform float uNear,uFar,uExposure;
uniform mat4 uProjInv,uCamWorld;
uniform int uOct;
uniform vec3 uAbs,uDeep;
uniform float uCaus,uFoam,uCrest,uRefr;
uniform float uDaylight,uRain,uCameraSubmerged;
uniform vec3 uFogColor;
uniform float uFogNear,uFogFar;
uniform vec4 uRipples[4];
varying vec3 vWorld;
varying float vBaseY;
varying float vViewZ;
varying vec3 vFaceNormal;
varying float vSkyLight;
varying float vBlockLight;
varying float vShore;
varying float vShoreWash;

float linZ(float d){float z=d*2.-1.;return 2.*uNear*uFar/(uFar+uNear-z*(uFar-uNear));}

float caustic(vec2 p,float t){
  float a=0.; vec2 q=p*.9;
  for(int i=0;i<3;i++){
    float fi=float(i);
    q+=vec2(sin(q.y*1.3+t*.7+fi*2.1),cos(q.x*1.1-t*.6+fi*1.7))*.5;
    a+=pow(1.-abs(sin(q.x*1.7+q.y*1.3+fi)),3.);
  }
  return a*a*.35;
}

vec3 RRTAndODTFitW(vec3 v){
  vec3 a=v*(v+0.0245786)-0.000090537;
  vec3 b=v*(0.983729*v+0.4329510)+0.238081;
  return a/b;
}
vec3 sceneLinearToDisplay(vec3 color,float exposure){
  const mat3 ACESIn=mat3(0.59719,0.07600,0.02840,0.35458,0.90834,0.13383,0.04823,0.01566,0.83777);
  const mat3 ACESOut=mat3(1.60475,-0.10208,-0.00327,-0.53108,1.10813,-0.07276,-0.07367,-0.00605,1.07602);
  color=ACESOut*RRTAndODTFitW(ACESIn*(color*(exposure/0.6)));
  color=clamp(color,0.0,1.0);
  return mix(
    pow(max(color,vec3(0.0)),vec3(0.41666))*1.055-vec3(0.055),
    color*12.92,
    vec3(lessThanEqual(color,vec3(0.0031308)))
  );
}

vec3 evalRippleGrad(vec2 xz,float t){
  vec2 grad=vec2(0.);
  float crest=0.;
  for(int i=0;i<4;i++){
    vec4 rp=uRipples[i];
    float age=t-rp.z;
    if(rp.w<=.001||age<0.||age>3.8)continue;
    vec2 delta=xz-rp.xy;
    float dist=length(delta);
    float diff=dist-age*2.45;
    float env=exp(-diff*diff*1.75)*exp(-age*.95)*exp(-dist*.14)*rp.w;
    if(env>.0005){
      float dw=cos(diff*7.4)*7.4*env;
      vec2 dir=dist>.001?delta/dist:vec2(0.);
      grad+=dir*dw*.04;
      crest+=max(sin(diff*7.4)*env,0.)*.35;
    }
  }
  return vec3(grad,crest);
}

void main(){
  vec2 suv=clamp(gl_FragCoord.xy/uRes,vec2(0.001),vec2(0.999));
  vec3 V=normalize(cameraPosition-vWorld);
  float dist=length(cameraPosition-vWorld);
  bool isTop=abs(vFaceNormal.y)>=0.35;

  vec2 g;
  float hh;
  vec3 N;
  vec3 rip=vec3(0.);
  if(isTop){
    hh=wave(vWorld.xz,uOct,g);
    rip=evalRippleGrad(vWorld.xz,uTime);
    g+=rip.xy;
    g*=1.-.85*smoothstep(35.,150.,dist);
    N=normalize(vec3(-g.x,1.,-g.y));
  }else{
    hh=wave(vec2(vWorld.x+vWorld.z,vWorld.y*1.45-uTime*2.2),max(1,uOct-2),g);
    g*=1.-.85*smoothstep(35.,150.,dist);
    N=normalize(vFaceNormal+vec3(-g.x*.35,0.12,-g.y*.35));
  }
  if(!gl_FrontFacing)N=-N;

  float skyVis=clamp(vSkyLight,0.,1.);
  float dayShade=mix(0.16,1.0,clamp(uDaylight,0.,1.));
  float lightScale=clamp(skyVis*dayShade+pow(clamp(vBlockLight,0.,1.),1.5)*0.85,0.08,1.0);

  float d0=texture2D(tDepth,suv).r;
  float z0=linZ(d0);
  vec2 refrOffset=(isTop?N.xz:N.xy)*.05*uRefr*clamp(z0-vViewZ,0.,2.)/(1.+vViewZ*.05);
  vec2 ruv=clamp(suv+refrOffset,vec2(0.001),vec2(0.999));
  float dd=texture2D(tDepth,ruv).r;
  float z1=linZ(dd);
  if(z1<vViewZ){ruv=suv;dd=d0;z1=z0;}
  float thick=clamp(z1-vViewZ,0.,40.);
  vec3 bg=sceneLinearToDisplay(texture2D(tScene,ruv).rgb,uExposure);

  if(uCameraSubmerged>0.5){
    // Looking through water from underwater (Snell's window + total internal reflection)
    float ndv=max(dot(N,V),0.);
    float snell=smoothstep(0.42,0.72,ndv);
    vec3 deepSub=uDeep*lightScale*1.25;
    vec3 colSub=mix(deepSub,bg,snell*0.92);
    gl_FragColor=vec4(colSub,1.);
    return;
  }

  float cs=0.;
  // Skip the iterative caustic field for sky, shore-wash overlays, disabled detail,
  // and deep pixels where its contribution is already negligible.
  if(uCaus>0.01&&dd<.9999&&vShoreWash<.5){
    vec4 vp=uProjInv*vec4(ruv*2.-1.,dd*2.-1.,1.); vp/=vp.w;
    vec3 bp=(uCamWorld*vp).xyz;
    float subY=vBaseY-bp.y;
    if(subY>-.2&&subY<16.)cs=caustic(bp.xz,uTime)*exp(-max(subY,0.)*.3)*skyVis*dayShade;
  }
  bg*=1.+cs*uCaus;

  vec3 tr=exp(-thick*uAbs);
  vec3 deep=uDeep*lightScale;
  vec3 under=bg*tr+deep*(1.-exp(-thick*.1));

  vec3 R=reflect(-V,N); R.y=abs(R.y);
  vec3 refl=skyCol(normalize(R))*mix(0.06,1.0,skyVis)*mix(0.14,1.0,uDaylight)*(1.0-uRain*0.45);
  float F=(.02+.98*pow(1.-max(dot(N,V),0.),5.))*mix(0.25,1.0,skyVis);
  vec3 col=mix(under,refl,F);

  float foam=(1.-smoothstep(0.,.7,thick))*(.55+.45*sin(vWorld.x*3.1+uTime*1.3)*sin(vWorld.z*2.7-uTime));
  float crest=isTop
    ?smoothstep(uCrest,uCrest+.3,hh/max(uAmp,.001)+.1*sin(vWorld.x*5.+vWorld.z*4.+uTime*2.))*(1.-smoothstep(60.,160.,dist))
    :(vShore>.5?(.45+.35*sin(vWorld.y*6.+uTime*7.)):0.);
  foam=max(max(foam,crest*.9)*uFoam,rip.z);
  float washFoam=vShoreWash*smoothstep(-.03,.35,hh)*(.45+.55*max(sin((vWorld.x+vWorld.z)*4.+uTime*2.8),0.));
  foam=max(foam,washFoam*.8*uFoam);
  col=mix(col,vec3(.93,.96,.98)*lightScale,clamp(foam,0.,1.)*.75);

  float fogFactor=smoothstep(uFogNear,max(uFogNear+1.,uFogFar),dist);
  col=mix(col,uFogColor,fogFactor);
  gl_FragColor=vec4(col,1.);
}`;
