import { BLOCK_BY_ID } from './registry';

export interface TorchSupportOffset {x:number;y:number;z:number;}

const CANDIDATES:readonly TorchSupportOffset[]=[
  {x:0,y:-1,z:0},
  {x:-1,y:0,z:0},
  {x:1,y:0,z:0},
  {x:0,y:0,z:-1},
  {x:0,y:0,z:1},
];

/** Returns a real opaque support for a torch, preferring the floor, then adjacent walls. */
export function findTorchSupport(getBlock:(dx:number,dy:number,dz:number)=>number):TorchSupportOffset|null{
  for(const offset of CANDIDATES){
    const definition=BLOCK_BY_ID.get(getBlock(offset.x,offset.y,offset.z));
    if(definition?.canSupportTorch)return offset;
  }
  return null;
}
