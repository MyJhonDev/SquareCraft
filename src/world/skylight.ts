import { LIGHT_OPACITY } from '../blocks/registry';
import { computeBlockLight,spreadLight } from './block-light';
import { PAD_SIZE as P,PAD_HEIGHT as PH,WORLD_HEIGHT as H,padIndex } from '../core/constants';

/** Sky enters open columns, then spreads through air under roofs and into cave entrances. */
export function computeSkylight(data:Uint16Array,width=P):Uint8Array {
  const light=new Uint8Array(data.length),plane=width*width;
  for(let z=0;z<width;z++){
    const zOff=z*width;
    for(let x=0;x<width;x++){
      let exposed=15,i=x+zOff+(PH-1)*plane;
      for(let y=PH-1;y>=1;y--,i-=plane){
        const op=LIGHT_OPACITY[data[i]];
        if(op){
          exposed-=op;
          if(exposed<=0)break;
        }
        light[i]=exposed;
      }
    }
  }
  return spreadLight(data,light,width,true);
}

export interface LightingNeighbor {dx:number;dz:number;data:Uint16Array;}

const REGION_PADDING=15;
const REGION_WIDTH=16+REGION_PADDING*2;
const REGION_PLANE=REGION_WIDTH*REGION_WIDTH;
const scratchRegion=new Uint16Array(REGION_PLANE*PH);
const zeroSky=new Uint8Array(REGION_PLANE*PH);

/** A full light-radius halo gives shared boundary vertices the same ambient illumination. */
export function regionalLighting(neighbors:LightingNeighbor[],sky=true):{sky:Uint8Array;block:Uint8Array}{
  const grid:(Uint16Array|undefined)[]=new Array(9);
  for(let k=0;k<neighbors.length;k++){
    const n=neighbors[k];
    if(n.dx>=-1&&n.dx<=1&&n.dz>=-1&&n.dz<=1)grid[(n.dz+1)*3+(n.dx+1)]=n.data;
  }
  scratchRegion.fill(0);
  // Copy each available neighbor slice cleanly by column without Map or string allocations.
  for(let dz=-1;dz<=1;dz++){
    const zMin=dz===-1?-REGION_PADDING:dz*16,zMax=dz===1?16+REGION_PADDING:(dz+1)*16;
    for(let dx=-1;dx<=1;dx++){
      const src=grid[(dz+1)*3+(dx+1)];
      if(!src)continue;
      const xMin=dx===-1?-REGION_PADDING:dx*16,xMax=dx===1?16+REGION_PADDING:(dx+1)*16;
      for(let z=zMin;z<zMax;z++){
        const lz=z-dz*16,dstZ=(z+REGION_PADDING)*REGION_WIDTH;
        for(let x=xMin;x<xMax;x++){
          const lx=x-dx*16;
          let srcIdx=padIndex(lx,-1,lz),dstIdx=(x+REGION_PADDING)+dstZ;
          for(let y=-1;y<=H;y++,srcIdx+=P*P,dstIdx+=REGION_PLANE){
            scratchRegion[dstIdx]=src[srcIdx];
          }
        }
      }
    }
  }
  const regional=sky?computeSkylight(scratchRegion,REGION_WIDTH):zeroSky;
  const emitted=computeBlockLight(scratchRegion,REGION_WIDTH);
  const out=new Uint8Array(P*P*PH),block=new Uint8Array(P*P*PH);
  for(let z=-1;z<=16;z++){
    const dstZ=(z+1)*P,srcZ=(z+REGION_PADDING)*REGION_WIDTH;
    for(let x=-1;x<=16;x++){
      let dstIdx=(x+1)+dstZ,srcIdx=(x+REGION_PADDING)+srcZ;
      for(let y=-1;y<=H;y++,dstIdx+=P*P,srcIdx+=REGION_PLANE){
        out[dstIdx]=regional[srcIdx];
        block[dstIdx]=emitted[srcIdx];
      }
    }
  }
  return{sky:out,block};
}

export function regionalSkylight(neighbors:LightingNeighbor[]):Uint8Array{return regionalLighting(neighbors).sky;}
