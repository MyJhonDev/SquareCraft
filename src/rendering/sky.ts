import * as THREE from 'three';
import { clamp,smoothstep } from '../utils/math';
import environment from '../content/environment.json';
import type { Dimension } from '../world/types';

export function moonPhaseUV(dayIndex:number):{phase:number;offsetX:number;offsetY:number}{
  const phase=((Math.floor(dayIndex)%8)+8)%8;
  const col=phase%4;
  const row=Math.floor(phase/4); // row 0 = top half (offsetY = 0.5), row 1 = bottom half (offsetY = 0.0)
  return{phase,offsetX:col*.25,offsetY:row===0?.5:0};
}
export const CLOUD_HEIGHT=126;
export const CLOUD_SPAN=1360;
const CLOUD_REPEAT=1.35;

const COLOR_DAY_TOP=new THREE.Color('#2762c4');
const COLOR_DAY_HORIZON=new THREE.Color('#bad8f2');
const COLOR_SUNSET_TOP=new THREE.Color('#2d4882');
const COLOR_SUNSET_HORIZON=new THREE.Color('#f0a26b');
const COLOR_RAIN_TOP=new THREE.Color('#273a46');
const COLOR_RAIN_HORIZON=new THREE.Color('#64767c');
const COLOR_SUN_WARM=new THREE.Color('#ffd09b');
const COLOR_CLOUD_DAY=new THREE.Color('#f8fbfd');
const COLOR_CLOUD_SUNSET=new THREE.Color('#f6bc90');
const COLOR_CLOUD_RAIN=new THREE.Color('#778890');

const SKY_GLSL_NOISE=`
float skyHash(vec2 p){
  p=fract(p*vec2(127.1,311.7));
  p+=dot(p,p+34.23);
  return fract(p.x*p.y);
}
float skyNoise(vec2 p){
  vec2 i=floor(p),f=fract(p);
  vec2 u=f*f*(3.0-2.0*f);
  float a=skyHash(i);
  float b=skyHash(i+vec2(1.0,0.0));
  float c=skyHash(i+vec2(0.0,1.0));
  float d=skyHash(i+vec2(1.0,1.0));
  return mix(mix(a,b,u.x),mix(c,d,u.x),u.y);
}
float skyFbm(vec2 p){
  float v=0.0,amp=0.5;
  const mat2 rot=mat2(0.80,0.60,-0.60,0.80);
  for(int i=0;i<5;i++){
    v+=amp*skyNoise(p);
    p=rot*p*2.03+vec2(13.7,7.3);
    amp*=0.5;
  }
  return v;
}
float skyBillow(vec2 p){
  float v=0.0,amp=0.52;
  const mat2 rot=mat2(0.80,0.60,-0.60,0.80);
  for(int i=0;i<5;i++){
    float n=skyNoise(p);
    // Ridged/billow puffiness for realistic rounded cumulus tops
    float puff=1.0-abs(n*2.0-1.0);
    v+=amp*mix(n,puff*puff,0.45);
    p=rot*p*2.07+vec2(19.1,11.3);
    amp*=0.50;
  }
  return v;
}
`;

/** Realistic multi-scattering atmosphere with one fixed high-altitude cloud deck. */
export class Atmosphere {
  readonly dome:THREE.Mesh<THREE.SphereGeometry,THREE.ShaderMaterial>;
  readonly sun=new THREE.DirectionalLight(0xfff2d4,2.2);
  readonly ambient=new THREE.HemisphereLight(0xc4e0ff,0x76805e,1.15);
  readonly fog=new THREE.Fog(0xb3cfce,40,95);
  readonly sunDirection=new THREE.Vector3();
  readonly topColor=new THREE.Color('#2762c4');
  readonly horizonColor=new THREE.Color('#bad8f2');
  daylight=1;
  rainIntensity=0;
  private sunDisc?:THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
  private moonDisc?:THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
  private moonTexture?:THREE.Texture;
  moonPhase=0;
  private clouds?:THREE.Mesh<THREE.PlaneGeometry,THREE.MeshBasicMaterial>;
  private readonly cloudUniforms={
    uCloudTime:{value:0},
    uCloudWorldOffset:{value:new THREE.Vector2()},
    uCloudSunDir:{value:this.sunDirection},
    uCloudSunColor:{value:new THREE.Color('#fff0d1')},
    uCloudSkyColor:{value:new THREE.Color('#6b97c9')},
    uCloudHorizon:{value:new THREE.Color('#bad8f2')},
    uCloudDay:{value:1},
    uCloudRain:{value:0},
  };
  private textures:THREE.Texture[]=[];
  private scene:THREE.Scene;
  private shadowDirection=new THREE.Vector3();
  private right=new THREE.Vector3();
  private up=new THREE.Vector3();
  private anchor=new THREE.Vector3();

  constructor(scene:THREE.Scene){
    this.scene=scene;
    const shader=new THREE.ShaderMaterial({
      side:THREE.BackSide,
      depthWrite:false,
      depthTest:false,
      uniforms:{
        uTop:{value:new THREE.Color('#2762c4')},
        uHorizon:{value:new THREE.Color('#bad8f2')},
        uSun:{value:this.sunDirection},
        uDay:{value:1},
        uSunset:{value:0},
        uRain:{value:0},
        uTime:{value:0},
        uNether:{value:0},
      },
      vertexShader:`varying vec3 vDirection;
void main(){
  vDirection=normalize(position);
  gl_Position=projectionMatrix*modelViewMatrix*vec4(position,1.0);
  gl_Position.z=gl_Position.w;
}`,
      fragmentShader:`varying vec3 vDirection;
uniform vec3 uTop;
uniform vec3 uHorizon;
uniform vec3 uSun;
uniform float uDay;
uniform float uSunset;
uniform float uRain;
uniform float uTime;
uniform float uNether;
${SKY_GLSL_NOISE}
void main(){
  vec3 d=normalize(vDirection);
  float elev=clamp(d.y,0.0,1.0);

  // Physical Rayleigh zenith-to-horizon optical depth curve
  float rayleigh=pow(elev,0.46);
  vec3 midSky=mix(uHorizon,uTop,0.58)+vec3(0.015,0.045,0.075)*uDay*(1.0-uRain);
  vec3 c=mix(uHorizon,midSky,smoothstep(0.0,0.42,rayleigh));
  c=mix(c,uTop,smoothstep(0.28,1.0,rayleigh));

  // Smooth lower hemisphere continuation matching fog horizon
  if(d.y<0.0){
    c=mix(uHorizon,uHorizon*0.84,clamp(-d.y*3.2,0.0,1.0));
  }

  if(uNether<0.5){
    vec3 sunDir=normalize(uSun);
    float sunCos=dot(d,sunDir);
    float clearSky=1.0-uRain*0.85;

    // Mie forward-scattering solar aureole & atmospheric horizon glow
    float mieWide=pow(max(sunCos,0.0),5.5)*0.16;
    float mieTight=pow(max(sunCos,0.0),42.0)*0.30;
    vec3 mieTint=mix(vec3(1.0,0.62,0.30),vec3(1.0,0.88,0.68),clamp(sunDir.y*1.8,0.0,1.0));
    c+=mieTint*(mieWide+mieTight)*uDay*clearSky;

    // Golden-hour sunset/sunrise horizon ribbon & anti-solar Belt of Venus
    float horizonBand=exp(-abs(d.y)*8.5);
    float sunAzimuth=dot(normalize(vec2(d.x,d.z)+1e-5),normalize(vec2(sunDir.x,sunDir.z)+1e-5));
    vec3 warmGlow=vec3(1.0,0.48,0.20)*pow(clamp(sunAzimuth*0.5+0.5,0.0,1.0),3.2);
    vec3 beltOfVenus=vec3(0.76,0.52,0.78)*pow(clamp(-sunAzimuth*0.5+0.5,0.0,1.0),2.4)*0.38;
    c+=(warmGlow*0.42+beltOfVenus)*horizonBand*uSunset*uDay*clearSky;

    // Crisp night starfield & subtle Milky Way band
    float nightVis=clamp((1.0-uDay*1.25)*(1.0-uRain*0.92),0.0,1.0)*smoothstep(0.02,0.20,d.y);
    if(nightVis>0.005){
      float ca=cos(uTime*0.004),sa=sin(uTime*0.004);
      vec3 sd=vec3(d.x*ca-d.z*sa,d.y,d.x*sa+d.z*ca);
      vec2 starSph=vec2(atan(sd.z,sd.x)*38.0,asin(clamp(sd.y,-1.0,1.0))*38.0);
      vec2 sCell=floor(starSph),sFrac=fract(starSph)-0.5;
      float sRand=skyHash(sCell);
      if(sRand>0.955){
        vec2 jitter=(vec2(skyHash(sCell+7.1),skyHash(sCell+19.3))-0.5)*0.56;
        float dist=length(sFrac-jitter);
        float twinkle=0.72+0.28*sin(uTime*(1.6+sRand*3.5)+sRand*60.0);
        float star=smoothstep(0.16,0.015,dist)*twinkle*smoothstep(0.955,0.999,sRand);
        vec3 starTint=mix(vec3(0.76,0.86,1.0),vec3(1.0,0.90,0.76),skyHash(sCell+3.7));
        c+=starTint*star*1.35*nightVis;
      }
      // Subtle galactic nebula haze
      float band=exp(-pow((sd.x*0.62+sd.y*0.48-sd.z*0.35)*3.1,2.0));
      float dust=skyFbm(sd.xz*4.5+sd.y*2.0);
      c+=vec3(0.055,0.085,0.155)*band*dust*nightVis*0.65;
    }
  }

  gl_FragColor=vec4(c,1.0);
  #include <tonemapping_fragment>
  #include <colorspace_fragment>
}`,
    });
    this.dome=new THREE.Mesh(new THREE.SphereGeometry(500,32,20),shader);
    this.dome.renderOrder=-100;
    this.dome.frustumCulled=false;
    this.sun.castShadow=true;
    this.sun.shadow.mapSize.set(2048,2048);
    this.sun.shadow.camera.left=-42;
    this.sun.shadow.camera.right=42;
    this.sun.shadow.camera.top=42;
    this.sun.shadow.camera.bottom=-42;
    this.sun.shadow.camera.near=.5;
    this.sun.shadow.camera.far=220;
    this.sun.shadow.bias=-.00007;
    this.sun.shadow.normalBias=.025;
    scene.add(this.dome,this.sun,this.sun.target,this.ambient);
    scene.fog=this.fog;
  }

  async load():Promise<void>{
    const loader=new THREE.TextureLoader();
    const [sun,moon,clouds]=await Promise.all([environment.sun,environment.moon,environment.clouds].map(path=>loader.loadAsync(`${import.meta.env?.BASE_URL??'/'}assets/original/${path}`)));
    this.textures.push(sun,moon,clouds);
    for(const t of[sun,moon]){t.colorSpace=THREE.SRGBColorSpace;t.magFilter=THREE.NearestFilter;t.minFilter=THREE.NearestFilter;}
    clouds.colorSpace=THREE.SRGBColorSpace;
    clouds.magFilter=THREE.LinearFilter;
    clouds.minFilter=THREE.LinearFilter;
    moon.repeat.set(1/environment.moonColumns,1/environment.moonRows);
    moon.offset.set(0,.5);
    this.moonTexture=moon;

    const celestial=(texture:THREE.Texture,size:number)=>{
      const material=new THREE.MeshBasicMaterial({map:texture,blending:THREE.AdditiveBlending,transparent:true,depthWrite:false,depthTest:true,toneMapped:false,alphaTest:.001});
      material.onBeforeCompile=shader=>{
        shader.vertexShader='varying vec2 vCelestialUV;\n'+shader.vertexShader;
        shader.vertexShader=shader.vertexShader.replace('#include <uv_vertex>','#include <uv_vertex>\nvCelestialUV=uv;').replace('#include <project_vertex>','#include <project_vertex>\ngl_Position.z=gl_Position.w;');
        shader.fragmentShader='varying vec2 vCelestialUV;\n'+shader.fragmentShader;
        shader.fragmentShader=shader.fragmentShader.replace('#include <map_fragment>','#include <map_fragment>\nfloat celestialMask=1.0-smoothstep(.39,.5,length(vCelestialUV-.5));diffuseColor.rgb*=celestialMask;diffuseColor.a*=celestialMask;');
      };
      material.customProgramCacheKey=()=>`fronteira-celestial-round-${size}`;
      const mesh=new THREE.Mesh(new THREE.PlaneGeometry(size,size),material);
      mesh.renderOrder=-99;
      mesh.frustumCulled=false;
      this.scene.add(mesh);
      return mesh;
    };
    this.sunDisc=celestial(sun,54);
    this.moonDisc=celestial(moon,34);

    clouds.wrapS=clouds.wrapT=THREE.RepeatWrapping;
    clouds.repeat.set(CLOUD_REPEAT,CLOUD_REPEAT);
    const material=new THREE.MeshBasicMaterial({
      map:clouds,
      color:0xf8fbfd,
      transparent:true,
      opacity:.88,
      alphaTest:.015,
      side:THREE.DoubleSide,
      depthWrite:false,
      depthTest:true,
    });
    material.onBeforeCompile=shader=>{
      Object.assign(shader.uniforms,this.cloudUniforms);
      shader.vertexShader=`varying vec2 vCloudPlane;\nvarying vec2 vCloudWorldXZ;\nuniform vec2 uCloudWorldOffset;\n${shader.vertexShader}`
        .replace('#include <begin_vertex>','#include <begin_vertex>\nvCloudPlane=position.xy;\nvCloudWorldXZ=uCloudWorldOffset+vec2(position.x,-position.y);');
      shader.fragmentShader=`varying vec2 vCloudPlane;\nvarying vec2 vCloudWorldXZ;\nuniform float uCloudTime;\nuniform vec3 uCloudSunDir;\nuniform vec3 uCloudSunColor;\nuniform vec3 uCloudSkyColor;\nuniform vec3 uCloudHorizon;\nuniform float uCloudDay;\nuniform float uCloudRain;\n${SKY_GLSL_NOISE}\n${shader.fragmentShader}`
        .replace('#include <map_fragment>',`#include <map_fragment>
vec2 windDrift=vec2(uCloudTime*2.4,uCloudTime*0.95);
vec2 pMacro=(vCloudWorldXZ+windDrift)*0.0034;
vec2 warp=vec2(skyFbm(pMacro*1.3+vec2(3.1,7.4)),skyFbm(pMacro*1.3+vec2(12.8,2.9)))-0.5;
vec2 pCloud=pMacro+warp*0.42;
float macroField=skyFbm(pCloud*0.85);
float billow=skyBillow(pCloud*2.15-vec2(uCloudTime*0.006,0.0));
float fineWisp=skyFbm(pCloud*5.2+vec2(uCloudTime*0.011,-uCloudTime*0.005));
// Use clouds.png only as a very gentle atmospheric macro modulation so zero rectangular pixel steps appear!
float texMacro=clamp(diffuseColor.a,0.0,1.0);
float rawCloud=macroField*0.54+billow*0.36+fineWisp*0.14+(texMacro-0.5)*0.04;
float coverage=mix(0.43,0.27,uCloudRain);
float density=smoothstep(coverage,coverage+0.24,rawCloud);

// Directional 3D sunward silver-lining & self-shadowed cumulus underside
vec2 sunStep=normalize(uCloudSunDir.xz+vec2(1e-4))*0.11;
float sunProbe=skyFbm((pCloud+sunStep)*0.85)*0.54+skyBillow((pCloud+sunStep)*2.15)*0.36+fineWisp*0.14;
float sunDensity=smoothstep(coverage,coverage+0.24,sunProbe);
float sunGrad=clamp((density-sunDensity)*2.1+0.54,0.0,1.0);
float coreThickness=smoothstep(0.18,0.88,density);

vec3 dayShadow=mix(uCloudSkyColor*0.70+vec3(0.19,0.22,0.27),vec3(0.35,0.41,0.47),uCloudRain);
vec3 shadowBase=mix(vec3(0.09,0.13,0.22),dayShadow,uCloudDay);
vec3 litTop=diffuseColor.rgb*(0.96+0.08*billow);
vec3 rimGlow=uCloudSunColor*pow(sunGrad,2.4)*(0.44*(1.0-uCloudRain*0.8)*uCloudDay);
vec3 shadedCloud=mix(litTop,shadowBase,coreThickness*0.50*(1.0-sunGrad*0.48))+rimGlow;

float dist=length(vCloudPlane);
float horizonMix=smoothstep(210.0,630.0,dist);
diffuseColor.rgb=mix(shadedCloud,uCloudHorizon,horizonMix*0.82);
float radialFade=1.0-smoothstep(330.0,660.0,dist);
diffuseColor.a=density*radialFade*opacity;`);
    };
    material.customProgramCacheKey=()=> 'fronteira-volumetric-clouds-2';
    this.clouds=new THREE.Mesh(new THREE.PlaneGeometry(CLOUD_SPAN,CLOUD_SPAN),material);
    this.clouds.rotation.x=-Math.PI/2;
    this.clouds.renderOrder=-98;
    this.clouds.frustumCulled=false;
    this.scene.add(this.clouds);
  }

  update(time:number,position:THREE.Vector3,renderDistance:number,rain=0,elapsed=0,dayCount=0):void{
    const angle=time*Math.PI*2-Math.PI/2;
    this.sunDirection.set(Math.cos(angle)*.75,Math.sin(angle),.33).normalize();
    const daylight=smoothstep(-.12,.22,this.sunDirection.y),sunset=1-smoothstep(0,.5,Math.abs(this.sunDirection.y));
    this.daylight=daylight;this.rainIntensity=rain;
    this.topColor.setRGB(.010,.020,.048).lerp(COLOR_DAY_TOP,daylight).lerp(COLOR_SUNSET_TOP,sunset*daylight*.38);
    this.horizonColor.setRGB(.030,.042,.088).lerp(COLOR_DAY_HORIZON,daylight);
    this.horizonColor.lerp(COLOR_SUNSET_HORIZON,sunset*daylight*.52);
    this.topColor.lerp(COLOR_RAIN_TOP,rain*.72);this.horizonColor.lerp(COLOR_RAIN_HORIZON,rain*.74);

    const u=this.dome.material.uniforms;
    u.uTop.value.copy(this.topColor);
    u.uHorizon.value.copy(this.horizonColor);
    u.uDay.value=daylight;
    u.uSunset.value=sunset;
    u.uRain.value=rain;
    u.uTime.value=elapsed;
    u.uNether.value=0;
    this.dome.position.copy(position);

    this.sun.intensity=clamp(this.sunDirection.y*2.3,.0,1.8)*(1-rain*.7);
    this.sun.color.set('#fff0d1').lerp(COLOR_SUN_WARM,sunset*.5);
    this.ambient.intensity=(.17+daylight*1.27)*(1-rain*.3);

    if(this.sunDisc){
      this.sunDisc.position.copy(position).addScaledVector(this.sunDirection,145);
      this.sunDisc.lookAt(position);
      this.sunDisc.material.opacity=daylight*(1-rain*.85);
      this.sunDisc.visible=this.sunDirection.y>-.1;
    }
    if(this.moonDisc){
      const phaseUV=moonPhaseUV(dayCount);
      this.moonPhase=phaseUV.phase;
      this.moonTexture?.offset.set(phaseUV.offsetX,phaseUV.offsetY);
      this.moonDisc.position.copy(position).addScaledVector(this.sunDirection,-145);
      this.moonDisc.lookAt(position);
      this.moonDisc.material.opacity=(1-daylight)*(1-rain*.8);
      this.moonDisc.visible=this.sunDirection.y<.05;
    }
    if(this.clouds){
      this.clouds.visible=true;
      // One stable cloud deck: weather changes color/density, never its altitude.
      const height=CLOUD_HEIGHT;
      this.clouds.position.set(position.x,height,position.z);
      this.clouds.material.color.set('#2c3d55').lerp(COLOR_CLOUD_DAY,daylight).lerp(COLOR_CLOUD_SUNSET,sunset*daylight*.52).lerp(COLOR_CLOUD_RAIN,rain*.75);
      this.clouds.material.opacity=clamp((.52+daylight*.36)*(1-rain*.08)+rain*.16,.44,.94);
      this.clouds.material.map!.offset.set((position.x/CLOUD_SPAN)*CLOUD_REPEAT+elapsed*.0012,-(position.z/CLOUD_SPAN)*CLOUD_REPEAT+elapsed*.00055);
      this.cloudUniforms.uCloudTime.value=elapsed;
      this.cloudUniforms.uCloudWorldOffset.value.set(position.x,position.z);
      this.cloudUniforms.uCloudSunColor.value.copy(this.sun.color);
      this.cloudUniforms.uCloudSkyColor.value.copy(this.topColor).lerp(this.horizonColor,.5);
      this.cloudUniforms.uCloudHorizon.value.copy(this.horizonColor);
      this.cloudUniforms.uCloudDay.value=daylight;
      this.cloudUniforms.uCloudRain.value=rain;
    }
    this.fog.color.copy(this.horizonColor);
    this.fog.near=renderDistance*16*.68;
    this.fog.far=renderDistance*16*1.04;
  }

  updateShadow(position:THREE.Vector3):void{
    // Light matrices and their map are updated together, on a texel-snapped center.
    this.shadowDirection.copy(this.sunDirection);this.right.set(0,1,0).cross(this.shadowDirection).normalize();this.up.copy(this.shadowDirection).cross(this.right).normalize();
    this.anchor.set(position.x,position.y-4,position.z);
    const texel=84/this.sun.shadow.mapSize.x,rx=this.anchor.dot(this.right),uy=this.anchor.dot(this.up);
    this.anchor.addScaledVector(this.right,Math.round(rx/texel)*texel-rx).addScaledVector(this.up,Math.round(uy/texel)*texel-uy);
    this.sun.target.position.copy(this.anchor);this.sun.position.copy(this.anchor).addScaledVector(this.shadowDirection,110);
  }

  applyDimension(dimension:Dimension):void{
    if(dimension!=='nether')return;
    this.daylight=0;
    this.sun.intensity=0;this.sun.castShadow=false;this.ambient.intensity=.35;
    if(this.sunDisc)this.sunDisc.visible=false;if(this.moonDisc)this.moonDisc.visible=false;if(this.clouds)this.clouds.visible=false;
    this.topColor.set('#150f19');this.horizonColor.set('#42232a');
    const u=this.dome.material.uniforms;
    u.uDay.value=0;u.uNether.value=1;u.uTop.value.copy(this.topColor);u.uHorizon.value.copy(this.horizonColor);
    this.fog.color.set('#311d23');this.fog.near=6;this.fog.far=65;
  }

  get label():string{return this.sunDirection.y>0?'Dia':'Noite';}
  dispose():void{this.dome.geometry.dispose();this.dome.material.dispose();this.sun.shadow.map?.dispose();for(const mesh of[this.sunDisc,this.moonDisc,this.clouds])if(mesh){mesh.geometry.dispose();mesh.material.dispose();this.scene.remove(mesh);}for(const t of this.textures)t.dispose();}
}
