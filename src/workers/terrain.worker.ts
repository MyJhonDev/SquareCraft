import { TerrainGenerator,type Edit } from '../terrain/generator';
import { meshChunk } from '../world/mesher';
import type { WorkerJob, WorkerResult } from '../world/types';
import { regionalLighting } from '../world/skylight';
import { CHUNK_SIZE as S,padIndex,WORLD_HEIGHT } from '../core/constants';

let generator:TerrainGenerator|undefined,seed='',version=1,dimension='overworld';
const terrainCache=new Map<string,Uint16Array>();
const CACHE_LIMIT=128;

function getCachedBase(gen:TerrainGenerator,cx:number,cz:number):Uint16Array{
  const key=`${cx},${cz}`;
  let base=terrainCache.get(key);
  if(base){
    terrainCache.delete(key);
    terrainCache.set(key,base);
    return base;
  }
  base=gen.generate(cx,cz);
  if(terrainCache.size>=CACHE_LIMIT){
    const oldest=terrainCache.keys().next().value;
    if(oldest!==undefined)terrainCache.delete(oldest);
  }
  terrainCache.set(key,base);
  return base;
}

function applyChunkEdits(target:Uint16Array,cx:number,cz:number,edits:Edit[]|undefined):void{
  if(!edits||!edits.length)return;
  const ox=cx*S,oz=cz*S;
  for(let i=0;i<edits.length;i++){
    const e=edits[i],lx=e[0]-ox,y=e[1],lz=e[2]-oz;
    if(lx>=-1&&lx<=S&&lz>=-1&&lz<=S&&y>=0&&y<WORLD_HEIGHT)target[padIndex(lx,y,lz)]=e[3];
  }
}

function hasNeighborEdits(cx:number,cz:number,edits:Edit[]|undefined):boolean{
  if(!edits||!edits.length)return false;
  const ox=cx*S,oz=cz*S;
  for(let i=0;i<edits.length;i++){
    const e=edits[i],lx=e[0]-ox,y=e[1],lz=e[2]-oz;
    if(lx>=-1&&lx<=S&&lz>=-1&&lz<=S&&y>=0&&y<WORLD_HEIGHT)return true;
  }
  return false;
}

self.onmessage=(event:MessageEvent<WorkerJob>)=>{
  const job=event.data;
  try{
    let data:Uint16Array;
    if(job.seed&&(!generator||seed!==job.seed||version!==(job.generationVersion??1)||dimension!==(job.dimension??'overworld'))){
      seed=job.seed;version=job.generationVersion??1;dimension=job.dimension??'overworld';
      generator=new TerrainGenerator(seed,version,job.dimension);
      terrainCache.clear();
    }
    if(job.type==='generate'){
      // Always slice the cached canonical buffer so transferring result.data never detaches terrainCache.
      data=getCachedBase(generator!,job.cx,job.cz).slice();
      applyChunkEdits(data,job.cx,job.cz,job.edits);
    }else{
      data=job.data;
    }

    let ambient:Uint8Array|undefined,emitted:Uint8Array|undefined;
    if(generator&&job.cx!==undefined&&job.cz!==undefined){
      const neighbors=[...(job.neighbors??[])];
      let presentMask=0;
      for(let i=0;i<neighbors.length;i++){
        const n=neighbors[i];
        if(n.dx>=-1&&n.dx<=1&&n.dz>=-1&&n.dz<=1)presentMask|=1<<((n.dz+1)*3+(n.dx+1));
      }
      const lightingEdits=job.lightingEdits;
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
        const bit=1<<((dz+1)*3+(dx+1));
        if(presentMask&bit)continue;
        if(dx===0&&dz===0){neighbors.push({dx,dz,data});continue;}
        const cx=job.cx+dx,cz=job.cz+dz;
        const base=getCachedBase(generator,cx,cz);
        if(hasNeighborEdits(cx,cz,lightingEdits)){
          const copy=base.slice();
          applyChunkEdits(copy,cx,cz,lightingEdits);
          neighbors.push({dx,dz,data:copy});
        }else{
          neighbors.push({dx,dz,data:base});
        }
      }
      const lighting=regionalLighting(neighbors,job.dimension!=='nether');
      ambient=lighting.sky;emitted=lighting.block;
    }

    const mesh=meshChunk(data,job.levels,job.supports,ambient,emitted);
    const result:WorkerResult={id:job.id,mesh,...(job.type==='generate'?{data}:{})};
    const transfer:Transferable[]=[mesh.lights.buffer];
    if(mesh.containers)transfer.push(mesh.containers.buffer);
    if(mesh.skylight)transfer.push(mesh.skylight.buffer);
    if(mesh.blocklight)transfer.push(mesh.blocklight.buffer);
    for(const part of[mesh.opaque,mesh.cutout,mesh.blend,mesh.water])for(const array of Object.values(part))transfer.push(array.buffer);
    if(job.type==='generate')transfer.push(data.buffer);
    self.postMessage(result,{transfer});
  }catch(error){self.postMessage({id:job.id,error:error instanceof Error?error.message:String(error)});}
};
