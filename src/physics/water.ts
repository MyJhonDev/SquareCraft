import { B,isWaterId } from '../blocks/registry';
import { WORLD_HEIGHT } from '../core/constants';
import type { BlockQuery } from './collision';

/** Surface of the contiguous water column containing this sample, in world units. */
export function waterSurfaceAt(world:BlockQuery,x:number,y:number,z:number):number|null{
  x=Math.floor(x);y=Math.floor(y);z=Math.floor(z);
  if(y<0||y>=WORLD_HEIGHT||!isWaterId(world.getBlock(x,y,z)))return null;
  while(y+1<WORLD_HEIGHT&&isWaterId(world.getBlock(x,y+1,z)))y++;
  return world.getBlock(x,y,z)===B.water?(world.getFluidSurface?.(x,y,z)??y+1):y+1;
}
export function inWater(world:BlockQuery,x:number,y:number,z:number):boolean{
  const cx=Math.floor(x),cy=Math.floor(y),cz=Math.floor(z);
  return isWaterId(world.getBlock(cx,cy,cz))&&y<(world.getBlock(cx,cy,cz)===B.water?(world.getFluidSurface?.(cx,cy,cz)??cy+1):cy+1);
}
export function inLava(world:BlockQuery,x:number,y:number,z:number):boolean{
  const cx=Math.floor(x),cy=Math.floor(y),cz=Math.floor(z);
  return world.getBlock(cx,cy,cz)===B.lava&&y<(world.getFluidSurface?.(cx,cy,cz)??cy+1);
}
