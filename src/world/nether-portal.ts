import { B } from '../blocks/registry';
import type { Vec3 } from '../utils/math';

export type PortalAxis='x'|'z';
export interface PortalFrame {axis:PortalAxis;base:Vec3;interior:Vec3[];center:Vec3;}
export interface PortalWorld {
  getBlock(x:number,y:number,z:number):number;
  setBlock(x:number,y:number,z:number,id:number,options?:{restoreWater?:boolean}):boolean;
  changeListeners?:Set<(x:number,y:number,z:number,old:number,id:number)=>void>;
}

const INTERIOR=new Set<number>([0,B.fire,B.netherPortal]);
const axes:PortalAxis[]=['x','z'];
const offset=(base:Vec3,axis:PortalAxis,u:number,y:number):Vec3=>({x:base.x+(axis==='x'?u:0),y:base.y+y,z:base.z+(axis==='z'?u:0)});

/** Locate the classic 4×5 obsidian frame around any of its 2×3 interior cells. */
export function findNetherPortalFrame(world:PortalWorld,position:Vec3):PortalFrame|null{
  const p={x:Math.floor(position.x),y:Math.floor(position.y),z:Math.floor(position.z)};
  for(const axis of axes)for(let innerY=0;innerY<3;innerY++)for(let innerU=0;innerU<2;innerU++){
    const base={x:p.x-(axis==='x'?innerU:0),y:p.y-innerY,z:p.z-(axis==='z'?innerU:0)};
    let valid=true;
    // The ten edge blocks are mandatory. The four corner blocks are optional,
    // matching both the 10-block minimum and the traditional 14-block frame.
    for(let u=0;u<2&&valid;u++)for(const y of[-1,3]){const q=offset(base,axis,u,y);if(world.getBlock(q.x,q.y,q.z)!==B.obsidian){valid=false;break;}}
    for(let y=0;y<3&&valid;y++)for(const u of[-1,2]){const q=offset(base,axis,u,y);if(world.getBlock(q.x,q.y,q.z)!==B.obsidian){valid=false;break;}}
    const interior:Vec3[]=[];
    for(let y=0;y<3&&valid;y++)for(let u=0;u<2;u++){
      const q=offset(base,axis,u,y);if(!INTERIOR.has(world.getBlock(q.x,q.y,q.z))){valid=false;break;}interior.push(q);
    }
    if(valid)return{axis,base,interior,center:offset(base,axis,.5,1.5)};
  }
  return null;
}

/** Validate and fill a portal immediately; fire does not need to survive a scheduled tick. */
export function tryActivateNetherPortal(world:PortalWorld,position:Vec3):PortalFrame|null{
  const frame=findNetherPortalFrame(world,position);if(!frame)return null;
  for(const q of frame.interior)if(world.getBlock(q.x,q.y,q.z)!==B.netherPortal)world.setBlock(q.x,q.y,q.z,B.netherPortal,{restoreWater:false});
  return frame;
}

export function playerTouchesPortal(world:PortalWorld,position:Vec3,height=1.8):boolean{
  const x=Math.floor(position.x),z=Math.floor(position.z),bottom=Math.floor(position.y+.05),top=Math.floor(position.y+Math.min(height-.05,1.55));
  for(let y=bottom;y<=top;y++)if(world.getBlock(x,y,z)===B.netherPortal)return true;
  return false;
}

/** Keeps active cells tied to their obsidian frame and removes them when the frame breaks. */
export class NetherPortalSystem{
  private mutating=false;
  onDeactivate:(position:Vec3)=>void=()=>{};
  private readonly changed=(x:number,y:number,z:number,old:number,id:number)=>{if(!this.mutating&&[old,id].some(v=>v===B.obsidian||v===B.netherPortal))this.removeInvalidNear({x,y,z});};
  constructor(readonly world:PortalWorld){world.changeListeners?.add(this.changed);}
  activate(position:Vec3):PortalFrame|null{return tryActivateNetherPortal(this.world,position);}
  private removeInvalidNear(position:Vec3):void{
    const invalid:Vec3[]=[];
    for(let y=position.y-4;y<=position.y+4;y++)for(let z=position.z-3;z<=position.z+3;z++)for(let x=position.x-3;x<=position.x+3;x++){
      if(this.world.getBlock(x,y,z)===B.netherPortal&&!findNetherPortalFrame(this.world,{x,y,z}))invalid.push({x,y,z});
    }
    if(!invalid.length)return;
    this.mutating=true;try{for(const q of invalid)this.world.setBlock(q.x,q.y,q.z,0,{restoreWater:false});}finally{this.mutating=false;}
    this.onDeactivate(position);
  }
  dispose():void{this.world.changeListeners?.delete(this.changed);}
}
