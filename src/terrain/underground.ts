import { B } from '../blocks/registry';
import { hash3 } from '../utils/math';
import type { TerrainGenerator } from './generator';
import { SEA_LEVEL, WORLD_HEIGHT } from '../core/constants';

export type UndergroundKind='lakeCave'|'lavaCave'|'ravine'|'mine'|'dungeon';
export interface UndergroundAnchor{x:number;y:number;z:number;kind:UndergroundKind;radius:number;}
type Put=(x:number,y:number,z:number,id:number,replace?:boolean)=>void;
export function undergroundAnchors(g:TerrainGenerator,ox:number,oz:number,size:number):UndergroundAnchor[]{
  const out:UndergroundAnchor[]=[];
  const expanded=g.version>=4,spacing=expanded?128:160,margin=expanded?52:32,spread=expanded?72:96;
  for(let gz=Math.floor((oz-margin)/spacing);gz<=Math.floor((oz+size+margin)/spacing);gz++)for(let gx=Math.floor((ox-margin)/spacing);gx<=Math.floor((ox+size+margin)/spacing);gx++){
    const roll=hash3(gx,101,gz,g.seed^519);if(roll>(expanded ? 0.52 : 0.36))continue;
    const x=gx*spacing+28+Math.floor(hash3(gx,102,gz,g.seed)*spread),z=gz*spacing+28+Math.floor(hash3(gx,103,gz,g.seed)*spread),surface=g.column(x,z).height;
    if(surface<28)continue;
    const kinds:UndergroundKind[]=['lakeCave','ravine','mine','dungeon'],legacyKinds:UndergroundKind[]=['lakeCave','lavaCave','ravine','mine','dungeon'];
    const kindRoll=hash3(gx,104,gz,g.seed),kind:UndergroundKind=g.version>=6&&kindRoll<.025?'lavaCave':g.version>=6?kinds[Math.min(3,Math.floor((kindRoll-.025)/.975*4))]:legacyKinds[Math.floor(kindRoll*legacyKinds.length)];
    const radius=kind==='lavaCave'?(expanded?10:20):kind==='mine'?(expanded?35:30):kind==='ravine'?(expanded?38:26):kind==='dungeon'?10:(expanded?29:20);
    const y=kind==='lavaCave'?9:Math.max(10,Math.min(surface-16,12+Math.floor(hash3(gx,105,gz,g.seed)*24)));
    // A conservative four-corner check keeps passages under terrain, including neighboring chunks.
    if([[radius,0],[-radius,0],[0,radius],[0,-radius]].some(([dx,dz])=>g.column(x+dx,z+dz).height<y+9))continue;
    const boundR=g.version>=5?radius+3:radius;
    if(x+boundR>=ox-1&&x-boundR<=ox+size&&z+boundR>=oz-1&&z-boundR<=oz+size)out.push({x,y,z,kind,radius});
  }return out;
}
export function generateUnderground(g:TerrainGenerator,ox:number,oz:number,size:number,put:Put):void{
  const clipped=(a:UndergroundAnchor,r:number,dy0:number,dy1:number,fn:(dx:number,dy:number,dz:number)=>void)=>{
    for(let dz=Math.max(-r,oz-1-a.z);dz<=Math.min(r,oz+size-a.z);dz++)for(let dx=Math.max(-r,ox-1-a.x);dx<=Math.min(r,ox+size-a.x);dx++)for(let dy=dy0;dy<=dy1;dy++)if(a.y+dy>3&&a.y+dy<WORLD_HEIGHT-2)fn(dx,dy,dz);
  };
  for(const a of undergroundAnchors(g,ox,oz,size)){
    if(a.kind==='lakeCave'||a.kind==='lavaCave'||a.kind==='ravine'){
      const long=a.kind==='ravine',r=a.radius,seal=g.version>=5;
      clipped(a,seal?r+3:r,seal?-7:-5,9,(dx,dy,dz)=>{
        const wx=a.x+dx,wz=a.z+dz,wy=a.y+dy;
        if(seal){
          const col=g.column(wx,wz);
          // Preserve a solid riverbed/seafloor & bank crust so rivers never drain into underground caverns
          if((col.height<=SEA_LEVEL+4||col.river<.068)&&(wy>=col.height-3||(wy>=SEA_LEVEL-7&&wy<=SEA_LEVEL+1)))return;
        }
        const warp=Math.sin(wx*.18+g.seed%7)*2,shape=(dx/(long?r:16))**2+((dz+warp)/(long?4:13))**2+((dy-1)/(long?9:7))**2;
        const limit=1+hash3(wx,dy,wz,g.seed^75)*.1;
        if(shape>limit){
          // Seal underground pool rims & bottoms against intersecting cave tunnels so pools stay self-contained
          if(seal&&dy<=-2&&shape<=limit+.42)put(wx,wy,wz,B.stone,true);
          return;
        }
        const id=dy<=-3?(a.kind==='lavaCave'?B.lava:B.water):0;put(wx,wy,wz,id,true);
      });continue;
    }
    if(a.kind==='mine'){
      const axis=Math.floor(hash3(a.x,12,a.z,g.seed)*2),floor=a.y;
      const tunnel=(length:number,side:number,alongZ:boolean)=>{
        for(let t=-length;t<=length;t++)for(let cross=-1;cross<=1;cross++){
          const x=a.x+(alongZ?side+cross:t),z=a.z+(alongZ?t:side+cross),y=floor+(t>10&&side===0?1:0);
          if(g.column(x,z).height<y+8)continue;
          put(x,y,z,B.oakPlanks,true);for(let h=1;h<=3;h++)put(x,y+h,z,0,true);
          if(t%6===0){if(Math.abs(cross)===1)for(let h=1;h<=2;h++)put(x,y+h,z,B.oakLog,true);put(x,y+3,z,B.oakPlanks,true);}
          if(t%13===4&&cross===0)put(x,y+1,z,B.torch,true);
        }
      };
      tunnel(29,0,!!axis);tunnel(18,-12,!axis);tunnel(22,12,!axis);
      for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){put(a.x+dx,floor,a.z+dz,B.cobble,true);for(let h=1;h<=4;h++)put(a.x+dx,floor+h,a.z+dz,0,true);}
      put(a.x-2,floor+1,a.z+2,B.chest,true);put(a.x+2,floor+1,a.z+2,B.torch,true);
      // A break in one branch is structural variation, not an unbounded terrain update.
      const end=a.x+(axis?12:24),ez=a.z+(axis?24:12);for(let h=1;h<=2;h++)put(end,floor+h,ez,B.gravel,true);
    }else{
      const rx=4+Math.floor(hash3(a.x,32,a.z,g.seed)*3),rz=4+Math.floor(hash3(a.x,33,a.z,g.seed)*3),height=4+Math.floor(hash3(a.x,34,a.z,g.seed)*2);
      for(let dz=-rz;dz<=rz;dz++)for(let dx=-rx;dx<=rx;dx++)for(let h=0;h<=height;h++){
        const wall=Math.abs(dx)===rx||Math.abs(dz)===rz,door=Math.abs(dx)<2&&Math.abs(dz)===rz&&h>0&&h<3;
        const id=h===0||h===height||wall&&!door?(hash3(a.x+dx,h,a.z+dz,g.seed^17)<.45?B.mossyCobble:B.stoneBricks):0;put(a.x+dx,a.y+h,a.z+dz,id,true);
      }
      for(let dz=-rz-4;dz<=rz+4;dz++)for(let h=1;h<=2;h++)put(a.x,a.y+h,a.z+dz,0,true);
      put(a.x-rx+1,a.y+1,a.z+rz-1,B.chest,true);put(a.x+rx-1,a.y+1,a.z-rz+1,B.chest,true);put(a.x,a.y+1,a.z,B.torch,true);
    }
  }
}
