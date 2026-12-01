import { damp } from '../utils/math';
import type { DropState } from '../persistence/store';
import { clipBoxAxis,type BlockQuery } from '../physics/collision';
import { waterSurfaceAt } from '../physics/water';

export const DROP_RADIUS=.18;
const FLOAT_OFFSET=.035;

function moveDrop(world:BlockQuery,state:DropState,axis:'x'|'y'|'z',dt:number):void{
  const p=state.position,r=DROP_RADIUS,distance=state.velocity[axis]*dt;
  const allowed=clipBoxAxis(world,{min:{x:p.x-r,y:p.y-r,z:p.z-r},max:{x:p.x+r,y:p.y+r,z:p.z+r}},axis,distance);
  p[axis]+=allowed;
  if(Math.abs(allowed-distance)>.00001)state.velocity[axis]=0;
}

/** Pure simulation: rendering, particles and inventory pickup are handled by the caller. */
export function stepDropPhysics(world:BlockQuery,state:DropState,dt:number):number|null{
  const p=state.position,v=state.velocity;
  const surface=waterSurfaceAt(world,p.x,p.y-DROP_RADIUS,p.z);
  if(surface!==null){
    const target=surface+FLOAT_OFFSET;
    if(p.y<target-.32)v.y=damp(v.y,.65,6,dt);
    else v.y+=(32*(target-p.y)-11*v.y)*dt;
    const flow=world.getFluidFlow?.(p.x,p.y,p.z);
    if(flow&&(flow.x!==0||flow.z!==0)){v.x+=flow.x*3.6*dt;v.z+=flow.z*3.6*dt;}
    const drag=Math.exp(-2.8*dt);v.x*=drag;v.z*=drag;
  }else v.y=Math.max(-14,v.y-12*dt);
  moveDrop(world,state,'x',dt);moveDrop(world,state,'z',dt);moveDrop(world,state,'y',dt);
  if(surface!==null&&p.y>surface+.08){p.y=surface+.08;v.y=Math.min(0,v.y);}
  if(surface===null&&v.y===0){const friction=Math.exp(-9*dt);v.x*=friction;v.z*=friction;}
  return surface;
}
