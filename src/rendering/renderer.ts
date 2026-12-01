import * as THREE from 'three';
import { CHUNK_SIZE } from '../core/constants';
import type { ChunkMeshData,MeshBuffers } from '../world/types';
import type { Settings } from '../persistence/settings';
import type { VoxelHit } from '../world/raycast';
import { B,textureURL } from '../blocks/registry';
import { blockBox } from '../physics/collision';
import { Atmosphere } from './sky';
import { VoxelMaterials } from './materials';
import { WaterParticles } from './water-particles';
import { WorldParticles } from './world-particles';
import { HeldTorch, heldLightSpecForInventory } from './held-torch';
import { RainRenderer } from './rain';
import { FallingBlockRenderer } from './falling-blocks';
import type { Player } from '../player/player';
import type { Inventory } from '../inventory/inventory';
import type { VoxelWorld } from '../world/world';
import type { FallingBlock, PrimedTNT } from '../world/simulation';
import { PlayerCamera } from './player-camera';
import { PlayerAvatar } from './player-avatar';
import { Viewmodel } from './viewmodel';
import { inLava,inWater } from '../physics/water';
import { FOLIAGE_WIND_STRENGTH } from './foliage-wind';
import { chestCrackQuads } from '../blocks/chest-shape';
import { MobRenderer } from './mob-renderer';
import { RemotePlayers } from './remote-players';

export const MOBILE_MAX_RENDER_DISTANCE=8;
export const MOBILE_MAX_PIXEL_RATIO=1.5;
export const isMobileGPUDevice=():boolean=>{
  const mobileAgent=typeof navigator!=='undefined'&&/Android|iPhone|iPad|iPod|Mobile/i.test(navigator.userAgent??'');
  const mediaMobile=typeof matchMedia==='function'&&(matchMedia('(pointer: coarse)').matches||matchMedia('(max-width: 900px)').matches);
  return mobileAgent||mediaMobile;
};
export const effectivePixelRatio=(deviceRatio:number,renderScale:number,mobile:boolean,interfaceMode:boolean):number=>{
  const ratio=Number.isFinite(deviceRatio)?deviceRatio:1;
  const baseRatio=mobile?Math.min(ratio,2):ratio;
  const requested=Math.max(.5,baseRatio*renderScale);
  if(mobile)return Math.min(requested,MOBILE_MAX_PIXEL_RATIO);
  return interfaceMode?Math.min(requested,2):requested;
};
export const effectiveRenderDistance=(distance:number,mobile:boolean):number=>
  Math.max(3,Math.min(mobile?MOBILE_MAX_RENDER_DISTANCE:64,Math.round(distance)));
export const waterTargetScale=(quality:Settings['quality'],mobile:boolean):number=>{
  if(mobile)return quality==='ultra'?.78:quality==='high'?.66:quality==='medium'?.52:.4;
  return quality==='ultra'?1:quality==='high'?.82:quality==='medium'?.68:.5;
};
export const underwaterFogDistance=(quality:Settings['quality']):number=>
  quality==='ultra'?52:quality==='high'?42:quality==='medium'?32:24;
export const shadowBudget=(quality:Settings['quality'],mobile:boolean):{sun:number;torch:number;interval:number}=>{
  if(mobile)return quality==='ultra'?{sun:2048,torch:512,interval:.18}:quality==='high'?{sun:1536,torch:256,interval:.22}:quality==='medium'?{sun:1024,torch:192,interval:.26}:{sun:768,torch:128,interval:.32};
  return quality==='ultra'?{sun:4096,torch:1024,interval:.05}:quality==='high'?{sun:3072,torch:512,interval:.08}:quality==='medium'?{sun:1536,torch:256,interval:.18}:{sun:768,torch:128,interval:.25};
};

function chestCrackGeometry():THREE.BufferGeometry{
  const geometry=new THREE.BufferGeometry(),positions:number[]=[],uv:number[]=[],indices:number[]=[];
  for(const quad of chestCrackQuads()){
    const base=positions.length/3;
    for(let i=0;i<4;i++){positions.push(...quad.points[i]);uv.push(...quad.uv[i]);}
    indices.push(base,base+1,base+2,base,base+2,base+3);
  }
  geometry.setAttribute('position',new THREE.Float32BufferAttribute(positions,3));
  geometry.setAttribute('uv',new THREE.Float32BufferAttribute(uv,2));geometry.setIndex(indices);geometry.computeBoundingBox();geometry.computeBoundingSphere();
  return geometry;
}

export function bufferGeometry(part:MeshBuffers,checkWind=true,padBounds=0):THREE.BufferGeometry{
  const geometry=new THREE.BufferGeometry();
  for(const name of['position','normal','color']as const)geometry.setAttribute(name,new THREE.BufferAttribute(part[name],3));
  geometry.setAttribute('uv',new THREE.BufferAttribute(part.uv,2));
  for(const name of['tile','emissive','ao','windWeight','skyLight','blockLight']as const)geometry.setAttribute(name,new THREE.BufferAttribute(part[name],1));
  geometry.setIndex(new THREE.BufferAttribute(part.indices,1));
  geometry.computeBoundingBox();
  if(padBounds>0){
    geometry.userData.unpaddedBounds=geometry.boundingBox!.clone();
    geometry.boundingBox!.expandByScalar(padBounds);
  }
  else if(checkWind){
    const w=part.windWeight;
    for(let i=0;i<w.length;i++){
      if(w[i]>0){geometry.boundingBox!.expandByScalar(.4);break;}
    }
  }
  geometry.boundingSphere=geometry.boundingBox!.getBoundingSphere(new THREE.Sphere());
  return geometry;
}

export class GameRenderer {
  readonly scene=new THREE.Scene();
  readonly camera=new THREE.PerspectiveCamera(76,1,.05,220);
  readonly renderer:THREE.WebGLRenderer;
  readonly materials=new VoxelMaterials();
  readonly perspective=new PlayerCamera(this.camera);readonly avatar=new PlayerAvatar(this.scene);
  readonly mobs=new MobRenderer(this.scene);
  readonly remotePlayers=new RemotePlayers(this.scene);
  readonly viewmodel=new Viewmodel(this.scene,this.camera,this.materials,this.avatar);cameraSubmerged=false;cameraInLava=false;
  readonly waterParticles=new WaterParticles(this.scene,this.camera);
  readonly worldParticles=new WorldParticles(this.scene,this.camera);
  readonly heldTorch=new HeldTorch(this.scene,this.camera);readonly rain=new RainRenderer(this.scene,this.camera);fallingRenderer?:FallingBlockRenderer;
  readonly sky:Atmosphere;
  readonly groups=new Map<string,THREE.Group>();
  readonly waterMeshes=new Set<THREE.Mesh>();
  readonly lightSources=new Map<string,Float32Array>();
  private readonly pendingChunks=new Map<string,{cx:number;cz:number;data:ChunkMeshData}>();
  private waterRT?:THREE.WebGLRenderTarget;
  private readonly drawSize=new THREE.Vector2(1,1);
  private readonly waterFrustum=new THREE.Frustum();
  private readonly waterViewProjection=new THREE.Matrix4();
  private readonly visibleWaterMeshes:THREE.Mesh[]=[];
  readonly outline:THREE.LineSegments;
  readonly cracks:THREE.Mesh;
  readonly crackTextures:THREE.Texture[]=[];
  private readonly crackBoxGeometry=new THREE.BoxGeometry(1.008,1.008,1.008);
  private readonly crackChestGeometry=chestCrackGeometry();
  private shadowTime=0;private shadowDirty=true;private settings:Settings;private interfaceMode=false;
  private readonly mobileGPU=isMobileGPUDevice();
  constructor(readonly canvas:HTMLCanvasElement,settings:Settings){
    const antialias=true;
    const context=canvas.getContext('webgl2',{alpha:false,antialias,powerPreference:'high-performance'});
    if(!context)throw new Error('Este navegador precisa de WebGL 2 para executar Fronteira. Ative a aceleração gráfica.');
    this.renderer=new THREE.WebGLRenderer({canvas,context,antialias,alpha:false,powerPreference:'high-performance'});
    this.renderer.outputColorSpace=THREE.SRGBColorSpace;this.renderer.toneMapping=THREE.ACESFilmicToneMapping;this.renderer.toneMappingExposure=1.12;
    this.renderer.info.autoReset=false;
    this.renderer.shadowMap.enabled=settings.shadows;this.renderer.shadowMap.type=THREE.PCFSoftShadowMap;this.renderer.shadowMap.autoUpdate=false;
    this.sky=new Atmosphere(this.scene);
    this.outline=new THREE.LineSegments(new THREE.EdgesGeometry(new THREE.BoxGeometry(1.004,1.004,1.004)),new THREE.LineBasicMaterial({color:0xfffbdb,transparent:true,opacity:.86,depthTest:true}));
    this.outline.visible=false;this.scene.add(this.outline);
    this.cracks=new THREE.Mesh(this.crackBoxGeometry,new THREE.MeshBasicMaterial({transparent:true,opacity:.85,depthWrite:false,alphaTest:.05,polygonOffset:true,polygonOffsetFactor:-1,side:THREE.DoubleSide}));
    this.cracks.visible=false;this.scene.add(this.cracks);
    this.settings=settings;this.configure(settings);window.addEventListener('resize',()=>this.resize());
  }
  async load(progress:(p:number)=>void):Promise<void>{
    await this.materials.load(p=>progress(p*.45));
    const loader=new THREE.TextureLoader();let crackDone=0,effectProgress=0;
    let modelProgress=0;const report=()=>progress(.45+crackDone/10*.2+effectProgress*.2+modelProgress*.15);
    await Promise.all([this.sky.load(),this.heldTorch.load(),this.rain.load(),this.mobs.load(),this.worldParticles.load(),this.avatar.load().then(()=>{modelProgress=1;report();}),Promise.all(Array.from({length:10},async(_,i)=>{
      const texture=await loader.loadAsync(textureURL(`destroy_stage_${i}`));texture.magFilter=THREE.NearestFilter;texture.minFilter=THREE.NearestFilter;texture.colorSpace=THREE.SRGBColorSpace;
      this.crackTextures[i]=texture;crackDone++;report();
    })),this.waterParticles.load(p=>{effectProgress=p;report();})]);
    this.materials.configure(this.settings.quality,this.renderer.capabilities.getMaxAnisotropy(),this.mobileGPU);
    this.materials.applyWaterSettings(this.settings.water);
    const cracks=this.cracks.material as THREE.MeshBasicMaterial;cracks.map=this.crackTextures[0];cracks.needsUpdate=true;
    this.fallingRenderer=new FallingBlockRenderer(this.scene,this.materials);
    this.viewmodel.prepare();progress(1);
  }
  configure(settings:Settings):void{
    this.settings=settings;this.refreshWaterBounds();this.camera.fov=settings.fov;this.camera.far=Math.max(760,effectiveRenderDistance(settings.renderDistance,this.mobileGPU)*CHUNK_SIZE*2.2);
    this.perspective.distance=settings.cameraDistance;this.perspective.setMode(settings.cameraMode);
    this.renderer.shadowMap.enabled=!this.interfaceMode&&settings.shadows;this.materials.uniforms.uAO.value=settings.quality==='low'||!settings.smoothLighting?0:1;
    const particleMode=settings.particles==='all'&&this.mobileGPU?'reduced':settings.particles;
    this.waterParticles.configure(particleMode);this.worldParticles.configure(particleMode);
    this.materials.uniforms.uWindStrength.value=settings.reducedMotion?0:FOLIAGE_WIND_STRENGTH;
    const budget=shadowBudget(settings.quality,this.mobileGPU),shadowSize=budget.sun;
    this.renderer.toneMappingExposure=settings.quality==='ultra'?1.2:settings.quality==='high'?1.16:1.09;
    this.materials.configure(settings.quality,this.renderer.capabilities.getMaxAnisotropy(),this.mobileGPU);
    this.materials.applyWaterSettings(settings.water);
    const torchShadowSize=budget.torch;
    if(this.heldTorch.light.shadow.mapSize.x!==torchShadowSize){this.heldTorch.light.shadow.mapSize.set(torchShadowSize,torchShadowSize);this.heldTorch.light.shadow.map?.dispose();this.heldTorch.light.shadow.map=null;}
    if(this.sky.sun.shadow.mapSize.x!==shadowSize){this.sky.sun.shadow.mapSize.set(shadowSize,shadowSize);this.sky.sun.shadow.map?.dispose();this.sky.sun.shadow.map=null;}
    this.shadowDirty=true;this.shadowTime=1;this.renderer.shadowMap.needsUpdate=false;this.resize();
  }
  setInterfaceMode(enabled:boolean):void{
    if(this.interfaceMode===enabled)return;
    this.interfaceMode=enabled;this.shadowTime=0;
    this.renderer.shadowMap.enabled=!enabled&&this.settings.shadows;
    this.shadowDirty=!enabled;this.shadowTime=enabled?0:1;this.renderer.shadowMap.needsUpdate=false;this.resize();
  }
  resize():void{
    const w=window.innerWidth,h=window.innerHeight;this.camera.aspect=w/h;this.camera.updateProjectionMatrix();
    this.renderer.setPixelRatio(effectivePixelRatio(window.devicePixelRatio,this.settings.renderScale,this.mobileGPU,this.interfaceMode));this.renderer.setSize(w,h,false);this.viewmodel.resize(w,h);
  }
  scheduleChunk(key:string,cx:number,cz:number,data:ChunkMeshData,immediate=false):void{
    if(immediate||this.groups.has(key)){
      this.pendingChunks.delete(key);
      this.setChunk(key,cx,cz,data);
      return;
    }
    this.pendingChunks.set(key,{cx,cz,data});
  }
  private flushPendingChunks():void{
    if(!this.pendingChunks.size)return;
    const maxCount=this.mobileGPU?4:6,budgetMs=this.mobileGPU?2.6:3.6,start=performance.now();
    const camCx=this.camera.position.x/CHUNK_SIZE-.5,camCz=this.camera.position.z/CHUNK_SIZE-.5;
    let uploaded=0;
    while(this.pendingChunks.size&&uploaded<maxCount){
      let bestKey='',bestDist=Infinity;
      for(const[k,v]of this.pendingChunks){
        const dx=v.cx-camCx,dz=v.cz-camCz,d=dx*dx+dz*dz;
        if(d<bestDist){bestDist=d;bestKey=k;}
      }
      if(!bestKey)break;
      const entry=this.pendingChunks.get(bestKey)!;
      this.pendingChunks.delete(bestKey);
      this.setChunk(bestKey,entry.cx,entry.cz,entry.data);
      uploaded++;
      if(performance.now()-start>=budgetMs)break;
    }
  }
  private waterWaveMargin():number{
    const water=this.settings.water;let margin=.3,amplitude=water.amp;
    for(let octave=0;octave<water.vOct;octave++){margin+=amplitude;amplitude*=water.ampD;}
    return margin;
  }
  private refreshWaterBounds():void{
    const margin=this.waterWaveMargin();
    for(const mesh of this.waterMeshes){
      const base=mesh.geometry.userData.unpaddedBounds as THREE.Box3|undefined;
      if(!base)continue;
      mesh.geometry.boundingBox=base.clone().expandByScalar(margin);
      mesh.geometry.boundingSphere=mesh.geometry.boundingBox.getBoundingSphere(mesh.geometry.boundingSphere??new THREE.Sphere());
    }
  }
  setChunk(key:string,cx:number,cz:number,data:ChunkMeshData):void{
    this.pendingChunks.delete(key);
    this.removeChunk(key);const group=new THREE.Group();group.position.set(cx*CHUNK_SIZE,0,cz*CHUNK_SIZE);
    for(const kind of['opaque','cutout','blend','water']as const){
      const part=data[kind];if(!part.indices.length)continue;
      const boundsMargin=kind==='water'?this.waterWaveMargin():0;
      const mesh=new THREE.Mesh(bufferGeometry(part,kind==='cutout',boundsMargin),this.materials[kind]);mesh.castShadow=kind!=='blend'&&kind!=='water';mesh.receiveShadow=kind!=='water';if(kind==='cutout'){mesh.customDepthMaterial=this.materials.depth;mesh.customDistanceMaterial=this.materials.distance;}if(kind==='water'){mesh.renderOrder=2;this.waterMeshes.add(mesh);}
      group.add(mesh);
    }
    this.groups.set(key,group);this.lightSources.set(key,data.lights);this.scene.add(group);group.updateMatrixWorld(true);this.shadowDirty=true;
  }
  removeChunk(key:string):void{
    this.pendingChunks.delete(key);
    const group=this.groups.get(key);if(!group)return;
    for(const child of group.children){this.waterMeshes.delete(child as THREE.Mesh);(child as THREE.Mesh).geometry.dispose();}this.scene.remove(group);this.groups.delete(key);this.lightSources.delete(key);
  }
  clearWorld():void{this.pendingChunks.clear();for(const key of this.groups.keys())this.removeChunk(key);this.waterParticles.clear();this.worldParticles.clear();}
  target(hit:VoxelHit|null,progress:number):void{
    this.outline.visible=!!hit;this.cracks.visible=!!hit&&progress>0;
    if(hit){
      const b=hit.bounds??blockBox(hit.id,hit.x,hit.y,hit.z);
      this.outline.position.set((b.min.x+b.max.x)/2,(b.min.y+b.max.y)/2,(b.min.z+b.max.z)/2);this.outline.scale.set(b.max.x-b.min.x,b.max.y-b.min.y,b.max.z-b.min.z);
      if(hit.id===B.chest){this.cracks.geometry=this.crackChestGeometry;this.cracks.position.set(hit.x,hit.y,hit.z);this.cracks.scale.set(1,1,1);}
      else{this.cracks.geometry=this.crackBoxGeometry;this.cracks.position.copy(this.outline.position);this.cracks.scale.copy(this.outline.scale);}
      (this.cracks.material as THREE.MeshBasicMaterial).map=this.crackTextures[Math.min(9,Math.floor(progress*10))];
    }
  }
  update(dt:number,time:number,elapsed:number):void{
    const distance=this.interfaceMode?2:effectiveRenderDistance(this.settings.renderDistance,this.mobileGPU);
    this.sky.update(time,this.camera.position,distance);
    this.materials.syncEnvironment(this.sky.sunDirection,this.sky.sun.color,this.sky.topColor,this.sky.horizonColor,this.sky.daylight,this.sky.rainIntensity,this.cameraSubmerged);
    this.materials.update(elapsed,this.settings.quality!=='low'&&this.settings.smoothLighting);
    this.waterParticles.update(dt);
    this.shadowTime+=dt;
    const interval=shadowBudget(this.settings.quality,this.mobileGPU).interval,minInterval=.04;
    if(!this.interfaceMode&&(this.shadowTime>interval||this.shadowDirty&&this.shadowTime>minInterval)){this.shadowTime=0;this.shadowDirty=false;this.sky.updateShadow(this.camera.position);this.renderer.shadowMap.needsUpdate=true;}
    this.sky.sun.castShadow=!this.interfaceMode&&this.sky.sunDirection.y>.08&&this.settings.shadows;
  }
  updateGameplay(
    world:VoxelWorld|undefined,player:Player|undefined,inventory:Inventory|undefined,
    falling:readonly FallingBlock[],rain:number,time:number,elapsed:number,dt=0,mining=false,
    primedTnt:readonly PrimedTNT[]=[],bowPull=0,shieldBlocking=false,dayCount=0,
  ):void{
    const targetFov=this.settings.fov-bowPull*7.5;
    if(Math.abs(this.camera.fov-targetFov)>.05){this.camera.fov=targetFov;this.camera.updateProjectionMatrix();}
    const blockingHand:'none'|'left'|'right'=shieldBlocking?(inventory?.offhand?.id===B.shield?'left':'right'):'none';
    this.avatar.update(player,this.perspective.mode,this.perspective.actualDistance,dt,elapsed,inventory?.armor,blockingHand);
    this.viewmodel.update(player,inventory,this.perspective.mode,dt,elapsed,mining,bowPull,shieldBlocking);
    this.heldTorch.update(player,inventory,this.perspective.mode==='first'?undefined:this.avatar.wrist(true),this.perspective.mode!=='first',dt);
    this.fallingRenderer?.update(falling,primedTnt);
    this.worldParticles.update(dt,world,player?.position);
    if(world&&player)this.viewmodel.lighting(world.lightAt(player.eye.x,player.eye.y,player.eye.z),this.sky.ambient.intensity,heldLightSpecForInventory(inventory)!==null);
    // Local occlusion is required even when the expensive sun shadows are disabled.
    const shadows=!this.interfaceMode&&(this.settings.shadows||this.heldTorch.light.castShadow);
    if(this.renderer.shadowMap.enabled!==shadows){this.renderer.shadowMap.enabled=shadows;this.shadowDirty=shadows;this.shadowTime=shadows?1:0;this.renderer.shadowMap.needsUpdate=false;}
    const reducedParticles=this.settings.particles==='reduced'||this.mobileGPU;
    const particleRain=this.settings.particles==='off'?0:reducedParticles?rain*.58:rain;
    const rainQuality=this.settings.particles==='reduced'||this.settings.quality==='low'?'low':this.mobileGPU?'medium':this.settings.quality;
    this.rain.update(world,particleRain,elapsed,rainQuality);this.sky.update(time,this.camera.position,this.interfaceMode?2:effectiveRenderDistance(this.settings.renderDistance,this.mobileGPU),rain,elapsed,dayCount);
    if(world)this.sky.applyDimension(world.dimension);
    this.cameraSubmerged=!!world&&inWater(world,this.camera.position.x,this.camera.position.y,this.camera.position.z);
    this.cameraInLava=!!world&&inLava(world,this.camera.position.x,this.camera.position.y,this.camera.position.z);
    if(this.cameraSubmerged){
      this.sky.fog.color.set('#0e5570');this.sky.fog.near=1.2;this.sky.fog.far=underwaterFogDistance(this.settings.quality);
      this.sky.dome.material.uniforms.uHorizon.value.set('#0e5570');
      this.sky.dome.material.uniforms.uTop.value.set('#167a99');
    }else if(this.cameraInLava){
      this.sky.fog.color.set('#7a2108');this.sky.fog.near=.1;this.sky.fog.far=5;
      this.sky.dome.material.uniforms.uHorizon.value.set('#a84317');this.sky.dome.material.uniforms.uTop.value.set('#d96720');
    }
    this.materials.syncEnvironment(this.sky.sunDirection,this.sky.sun.color,this.sky.topColor,this.sky.horizonColor,this.sky.daylight,rain,this.cameraSubmerged);
  }
  private ensureWaterTarget():THREE.WebGLRenderTarget{
    this.renderer.getDrawingBufferSize(this.drawSize);
    const scale=waterTargetScale(this.settings.quality,this.mobileGPU);
    const w=Math.max(1,Math.floor(this.drawSize.x*scale)),h=Math.max(1,Math.floor(this.drawSize.y*scale));
    if(!this.waterRT||this.waterRT.width!==w||this.waterRT.height!==h){
      if(this.waterRT){this.waterRT.depthTexture?.dispose();this.waterRT.dispose();}
      const rt=new THREE.WebGLRenderTarget(w,h,{minFilter:THREE.LinearFilter,magFilter:THREE.LinearFilter,format:THREE.RGBAFormat});
      rt.depthTexture=new THREE.DepthTexture(w,h,THREE.UnsignedIntType);
      this.waterRT=rt;
    }
    return this.waterRT;
  }
  render():void{
    this.flushPendingChunks?.();
    this.renderer.info.reset();
    if(this.waterMeshes?.size){
      this.camera.updateMatrixWorld(true);
      this.waterViewProjection.multiplyMatrices(this.camera.projectionMatrix,this.camera.matrixWorldInverse);
      this.waterFrustum.setFromProjectionMatrix(this.waterViewProjection);
      this.visibleWaterMeshes.length=0;
      for(const mesh of this.waterMeshes){
        if(!mesh.visible)continue;
        if(this.waterFrustum.intersectsObject(mesh))this.visibleWaterMeshes.push(mesh);
      }
      // The expensive scene/depth prepass is unnecessary when every water chunk is off-screen.
      if(this.visibleWaterMeshes.length){
        const rt=this.ensureWaterTarget();
        this.materials.syncWaterCamera(rt.texture,rt.depthTexture!,this.drawSize.x,this.drawSize.y,this.camera,this.sky.fog,this.renderer.toneMappingExposure);
        const hadShadowUpdate=this.renderer.shadowMap.needsUpdate;
        for(const mesh of this.visibleWaterMeshes)mesh.visible=false;
        try{
          this.renderer.setRenderTarget(rt);
          this.renderer.render(this.scene,this.camera);
        }finally{
          this.renderer.setRenderTarget(null);
          for(const mesh of this.visibleWaterMeshes)mesh.visible=true;
          if(hadShadowUpdate)this.renderer.shadowMap.needsUpdate=false;
        }
      }
    }
    this.renderer.render(this.scene,this.camera);
    if(this.viewmodel.first.visible){const clear=this.renderer.autoClear;try{this.renderer.autoClear=false;this.renderer.clearDepth();this.renderer.render(this.viewmodel.overlayScene,this.viewmodel.overlayCamera);}finally{this.renderer.autoClear=clear;}}
  }
}
