import * as THREE from 'three';
import { BLOCK_BY_ID,FACES,TEXTURES,blockTint,faceTexture,itemInfo,textureURL } from '../blocks/registry';
import type { DropState } from '../persistence/store';
import type { Inventory } from '../inventory/inventory';
import type { VoxelWorld } from '../world/world';
import type { Vec3 } from '../utils/math';
import type { VoxelMaterials } from '../rendering/materials';
import { bufferGeometry } from '../rendering/renderer';
import { stepDropPhysics } from './drop-physics';
import type { WaterParticles } from '../rendering/water-particles';
import { blockGeometry } from '../rendering/block-geometry';

interface DropEntity { state:DropState;mesh:THREE.Mesh;phase:number;wet:boolean;particleClock:number }
export class Drops {
  private entities:DropEntity[]=[];
  private geometries=new Map<number,THREE.BufferGeometry>();
  private itemMaterials=new Map<number,THREE.MeshBasicMaterial>();
  private textures:THREE.Texture[]=[];
  onPickup:(id:number,count:number)=>void=()=>{};
  onError:(error:Error)=>void=error=>console.error(error);
  constructor(readonly scene:THREE.Scene,readonly materials:VoxelMaterials,readonly world:VoxelWorld,readonly waterParticles?:WaterParticles){}
  private visual(id:number):{geometry:THREE.BufferGeometry;material:THREE.Material}{
    const block=BLOCK_BY_ID.get(id);
    if(block&&(block.render!=='cross'||block.shape==='torch')){
      let geometry=this.geometries.get(id);
      if(!geometry){geometry=blockGeometry(id);this.geometries.set(id,geometry);}
      return{geometry,material:block.render==='blend'?this.materials.blend:block.render==='cutout'||block.shape==='torch'?this.materials.cutout:this.materials.opaque};
    }
    let material=this.itemMaterials.get(id);
    if(!material){
      const texture=new THREE.TextureLoader().load(textureURL(itemInfo(id).texture),()=>{if(material)material.visible=true;},undefined,()=>this.onError(new Error(`Textura do item não carregou: ${itemInfo(id).key}`)));texture.colorSpace=THREE.SRGBColorSpace;texture.magFilter=THREE.NearestFilter;texture.minFilter=THREE.NearestFilter;this.textures.push(texture);
      material=new THREE.MeshBasicMaterial({map:texture,transparent:false,alphaTest:.35,side:THREE.DoubleSide});material.visible=false;this.itemMaterials.set(id,material);
    }
    let geometry=this.geometries.get(id);if(!geometry){geometry=new THREE.PlaneGeometry(1,1);this.geometries.set(id,geometry);}
    return{geometry,material};
  }
  add(id:number,count:number,position:Vec3,durability?:number):void{
    this.restore({id,count,position:{...position},velocity:{x:(Math.random()-.5)*1.2,y:2,z:(Math.random()-.5)*1.2},age:0,...(durability!==undefined?{durability}:{})});
  }
  restore(state:DropState):void{
    const visual=this.visual(state.id),mesh=new THREE.Mesh(visual.geometry,visual.material);mesh.scale.setScalar(BLOCK_BY_ID.has(state.id)?.24:.35);mesh.position.set(state.position.x,state.position.y,state.position.z);this.scene.add(mesh);this.entities.push({state,mesh,phase:Math.random()*Math.PI*2,wet:false,particleClock:0});
  }
  update(dt:number,player:Vec3,inventory:Inventory,renderDistance:number,pickup=true):void{
    for(let i=this.entities.length-1;i>=0;i--){
      const e=this.entities[i],s=e.state;s.age+=dt;
      const dx=s.position.x-player.x,dy=s.position.y-(player.y+.75),dz=s.position.z-player.z,distance=dx*dx+dy*dy+dz*dz;
      if(s.age>300){this.remove(i);continue;}
      e.mesh.visible=distance<(renderDistance*16)**2;
      if(!e.mesh.visible)continue;
      if(pickup&&s.age>.55&&distance<2.5){
        const remaining=inventory.add(s.id,s.count,s.durability),picked=s.count-remaining;
        if(picked)this.onPickup(s.id,picked);s.count=remaining;if(!s.count){this.remove(i);continue;}
      }
      if(this.world.isLoaded(s.position.x,s.position.z)){
        const surface=stepDropPhysics(this.world,s,dt);
        if(surface!==null){
          if(!e.wet){
            if(Math.abs(s.position.y-surface)<.4)this.waterParticles?.splash(s.position,surface);
            this.waterParticles?.bubble(s.position,surface);e.particleClock=0;
          }
          e.particleClock+=dt;const submerged=s.position.y<surface-.25;
          if(e.particleClock>(submerged?.5:1.25)){
            if(submerged)this.waterParticles?.bubble(s.position,surface);else this.waterParticles?.ripple(s.position,surface);
            e.particleClock=0;
          }
        }
        e.wet=surface!==null;
      }
      e.mesh.position.set(s.position.x,s.position.y+Math.sin(s.age*2+e.phase)*(e.wet?.025:.045),s.position.z);e.mesh.rotation.y=s.age*.9+e.phase;
    }
  }
  private remove(i:number):void{this.scene.remove(this.entities[i].mesh);this.entities.splice(i,1);}
  serialize():DropState[]{return this.entities.map(e=>({...e.state,position:{...e.state.position},velocity:{...e.state.velocity}}));}
  get count():number{return this.entities.length;}
  dispose():void{for(const e of this.entities)this.scene.remove(e.mesh);this.entities=[];for(const g of this.geometries.values())g.dispose();for(const m of this.itemMaterials.values())m.dispose();for(const t of this.textures)t.dispose();}
}
