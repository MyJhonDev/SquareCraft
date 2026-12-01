import { B,LIGHT_EMISSION,LIGHT_OPACITY } from '../blocks/registry';
import { PAD_SIZE as P,PAD_HEIGHT as PH } from '../core/constants';

let scratchBuckets:Int32Array[]|null=null;
const scratchCounts=new Int32Array(16);

function ensureBuckets(minCapacity:number):Int32Array[]{
  if(!scratchBuckets||scratchBuckets[15].length<minCapacity){
    const cap=Math.max(minCapacity,65536);
    scratchBuckets=Array.from({length:16},()=>new Int32Array(cap));
  }
  scratchCounts.fill(0);
  return scratchBuckets;
}

function pushBucket(buckets:Int32Array[],level:number,index:number):void{
  let arr=buckets[level];
  const count=scratchCounts[level];
  if(count>=arr.length){
    const grown=new Int32Array(arr.length*2);
    grown.set(arr);
    arr=buckets[level]=grown;
  }
  arr[count]=index;
  scratchCounts[level]=count+1;
}

/** Descending buckets settle the strongest source first. Old fields are never reused. */
export function spreadLight(data:Uint16Array,light:Uint8Array,width:number,skipInteriorSky=false):Uint8Array{
  const total=light.length,plane=width*width;
  const buckets=ensureBuckets(Math.min(total,131072));
  let anySeed=false;

  if(skipInteriorSky){
    for(let i=0;i<total;i++){
      const v=light[i];
      if(v<=1)continue;
      if(v===15&&i>=plane*2){
        const x=i%width,z=((i/width)|0)%width;
        const left=x===0||light[i-1]===15;
        const right=x===width-1||light[i+1]===15;
        const back=z===0||light[i-width]===15;
        const front=z===width-1||light[i+width]===15;
        if(left&&right&&back&&front)continue;
      }
      pushBucket(buckets,v,i);
      anySeed=true;
    }
  }else{
    for(let i=0;i<total;i++){
      const v=light[i];
      if(v>1){pushBucket(buckets,v,i);anySeed=true;}
    }
  }
  if(!anySeed)return light;

  for(let value=15;value>1;value--){
    for(let idx=0;idx<scratchCounts[value];idx++){
      const arr=buckets[value],i=arr[idx];
      if(light[i]!==value)continue;
      const y=(i/plane)|0,rem=i-y*plane,z=(rem/width)|0,x=rem-z*width;
      if(x>0){
        const n=i-1,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
      if(x<width-1){
        const n=i+1,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
      if(z>0){
        const n=i-width,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
      if(z<width-1){
        const n=i+width,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
      if(y>0){
        const n=i-plane,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
      if(y<PH-1){
        const n=i+plane,op=LIGHT_OPACITY[data[n]],next=value-(op>1?op:1);
        if(data[n]!==B.lava&&next>light[n]&&op<15){light[n]=next;if(next>1)pushBucket(buckets,next,n);}
      }
    }
  }
  return light;
}

export function computeBlockLight(data:Uint16Array,width=P):Uint8Array{
  const len=data.length,light=new Uint8Array(len);
  let hasSource=false;
  const plane=width*width;
  for(let i=0;i<len;i++){
    const id=data[i],em=LIGHT_EMISSION[id];
    if(!em)continue;
    if(id===B.lava){
      // Lava is emissive already; only its exposed boundary can illuminate its surroundings.
      // Treating every voxel of a large lava sea as a separate source floods the light queue.
      const y=(i/plane)|0,rem=i-y*plane,z=(rem/width)|0,x=rem-z*width;
      const canReceive=(index:number)=>data[index]!==B.lava&&LIGHT_OPACITY[data[index]]<15;
      const exposed=x>0&&canReceive(i-1)||x<width-1&&canReceive(i+1)||
        z>0&&canReceive(i-width)||z<width-1&&canReceive(i+width)||
        y>0&&canReceive(i-plane)||y<PH-1&&canReceive(i+plane);
      if(!exposed)continue;
    }
    light[i]=em;hasSource=true;
  }
  return hasSource?spreadLight(data,light,width,false):light;
}
