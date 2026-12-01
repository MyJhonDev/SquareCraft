import * as THREE from 'three';
import { isCollidable } from '../blocks/registry';
import { blockBox,type BlockQuery } from '../physics/collision';
import type { Player } from '../player/player';
import { nextCameraMode,type CameraMode } from '../player/perspective';
import { damp,type Vec3 } from '../utils/math';

/** Sweep the near-camera volume, including voxel insets, rather than just its center ray. */
export function cameraClearance(world:BlockQuery,origin:Vec3,direction:Vec3,length:number,radius=.18):number{
  let distance=length;
  const end={x:origin.x+direction.x*length,y:origin.y+direction.y*length,z:origin.z+direction.z*length};
  for(let y=Math.floor(Math.min(origin.y,end.y)-radius);y<=Math.floor(Math.max(origin.y,end.y)+radius);y++)
    for(let z=Math.floor(Math.min(origin.z,end.z)-radius);z<=Math.floor(Math.max(origin.z,end.z)+radius);z++)
      for(let x=Math.floor(Math.min(origin.x,end.x)-radius);x<=Math.floor(Math.max(origin.x,end.x)+radius);x++){
        const id=world.getBlock(x,y,z);if(!isCollidable(id))continue;
        const box=blockBox(id,x,y,z);let near=0,far=distance;
        for(const axis of['x','y','z'] as const){
          const lo=box.min[axis]-radius,hi=box.max[axis]+radius,d=direction[axis];
          if(Math.abs(d)<1e-9){if(origin[axis]<lo||origin[axis]>hi)far=-1;continue;}
          const a=(lo-origin[axis])/d,b=(hi-origin[axis])/d;near=Math.max(near,Math.min(a,b));far=Math.min(far,Math.max(a,b));
        }
        if(near<=far&&far>=0)distance=Math.min(distance,Math.max(0,near-.035));
      }
  return distance;
}
export class PlayerCamera {
  mode:CameraMode='first';distance=4;actualDistance=0;
  private currentPlayer?:Player;
  constructor(readonly camera:THREE.PerspectiveCamera){}
  setMode(mode:CameraMode):void{if(this.mode===mode)return;this.mode=mode;this.actualDistance=mode==='first'?0:this.distance;}
  cycle():CameraMode{this.setMode(nextCameraMode(this.mode));return this.mode;}
  reset():void{this.currentPlayer=undefined;this.actualDistance=this.mode==='first'?0:this.distance;}
  update(player:Player,world:BlockQuery,dt:number,bob=0):void{
    if(this.currentPlayer!==player){this.currentPlayer=player;this.actualDistance=this.mode==='first'?0:this.distance;}
    const eye=player.eye;
    if(this.mode==='first'){
      this.actualDistance=0;this.camera.position.set(eye.x,eye.y+bob,eye.z);this.camera.rotation.set(player.pitch,player.yaw,0,'YXZ');return;
    }
    const sign=this.mode==='third'?-1:1,d=player.direction,offset={x:d.x*sign,y:d.y*sign,z:d.z*sign};
    const safe=cameraClearance(world,eye,offset,this.distance);
    // Pull inward immediately; ease outward only after the obstacle has cleared.
    this.actualDistance=safe<this.actualDistance||dt===0?safe:damp(this.actualDistance,safe,8,dt);
    this.camera.position.set(eye.x+offset.x*this.actualDistance,eye.y+offset.y*this.actualDistance,eye.z+offset.z*this.actualDistance);
    this.camera.rotation.set(this.mode==='front'?-player.pitch:player.pitch,player.yaw+(this.mode==='front'?Math.PI:0),0,'YXZ');
  }
}
