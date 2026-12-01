import * as THREE from 'three';
import environment from '../content/environment.json';
import { hash3 } from '../utils/math';
import type { VoxelWorld } from '../world/world';
import type { GraphicsQuality } from '../persistence/settings';
/** A single recycled instance buffer; the supplied rain sheet is the only droplet appearance. */
export class RainRenderer {
  private mesh?:THREE.InstancedMesh;private texture?:THREE.Texture;private material?:THREE.MeshBasicMaterial;
  private transform=new THREE.Object3D();private direction=new THREE.Quaternion();private capacity=960;
  constructor(readonly scene:THREE.Scene,readonly camera:THREE.PerspectiveCamera){}
  async load():Promise<void>{
    this.texture=await new THREE.TextureLoader().loadAsync(`${import.meta.env.BASE_URL}assets/original/${environment.rain}`);this.texture.magFilter=this.texture.minFilter=THREE.NearestFilter;this.texture.colorSpace=THREE.SRGBColorSpace;
    this.material=new THREE.MeshBasicMaterial({map:this.texture,transparent:true,depthWrite:false,side:THREE.DoubleSide,opacity:0});
    this.mesh=new THREE.InstancedMesh(new THREE.PlaneGeometry(.45,3),this.material,this.capacity);this.mesh.instanceMatrix.setUsage(THREE.DynamicDrawUsage);this.mesh.frustumCulled=false;this.mesh.count=0;this.scene.add(this.mesh);
  }
  update(world:VoxelWorld|undefined,intensity:number,elapsed:number,quality:GraphicsQuality):void{
    if(!this.mesh||!this.material)return;
    this.mesh.count=0;if(!world||intensity<.01)return;
    this.material.opacity=intensity*.62;
    const count=Math.floor((quality==='ultra'?960:quality==='high'?640:quality==='medium'?320:160)*intensity),p=this.camera.position,range=28;
    this.direction.setFromAxisAngle(new THREE.Vector3(0,1,0),this.camera.rotation.y);
    for(let i=0;i<count;i++){
      const bx=hash3(i,1,4,177)*range,bz=hash3(i,2,5,177)*range;
      const x=bx+Math.floor((p.x-bx+range/2)/range)*range,z=bz+Math.floor((p.z-bz+range/2)/range)*range;
      const y=p.y+12-((elapsed*13+hash3(i,3,6,177)*24)%24);
      // Keep the entire sheet above the highest roof in this voxel column.
      if(!world.isLoaded(x,z)||y-1.5<=world.skyHeight(Math.floor(x),Math.floor(z)))continue;
      this.transform.position.set(x,y,z);this.transform.quaternion.copy(this.direction);this.transform.updateMatrix();this.mesh.setMatrixAt(this.mesh.count++,this.transform.matrix);
    }
    this.mesh.instanceMatrix.needsUpdate=true;
  }
  dispose():void{if(this.mesh){this.scene.remove(this.mesh);this.mesh.geometry.dispose();this.mesh.dispose();}this.material?.dispose();this.texture?.dispose();}
}
