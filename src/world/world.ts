import { B, BLOCK_BY_ID,isOpaque } from '../blocks/registry';
import { findTorchSupport } from '../blocks/torch-support';
import { inferDoorSupport } from '../blocks/shapes';
import { CHUNK_SIZE as S, WORLD_HEIGHT as H, WORLD_LIMIT, chunkCoord, chunkKey, localCoord, padIndex } from '../core/constants';
import { TerrainGenerator, type Edit } from '../terrain/generator';
import type { Vec3 } from '../utils/math';
import { WorkerPool } from '../workers/pool';
import type { Chunk, ChunkMeshData,Dimension } from './types';
import { fluidHeight,type FluidState,type FluidEdit } from './fluid';
export type { FluidState,FluidEdit } from './fluid';

export class VoxelWorld {
  readonly chunks=new Map<string,Chunk>();
  readonly edits=new Map<string,Edit>();
  readonly generator:TerrainGenerator;
  readonly pool:WorkerPool;
  readonly loading=new Set<string>();
  private readonly displacedWater=new Map<string,[number,number,number]>();
  private readonly fluids=new Map<string,FluidState>();
  private skyColumns=new Map<string,number>();
  private supports=new Map<string,Vec3>();
  private dirty=new Set<string>();
  private disposed=false;
  private centerX=0;private centerZ=0;private radius=4;
  private initialTotal=0;private initialCompleted=0;
  private editEpoch=0;
  private readonly mobileStream=typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches;
  private readonly streamQueueLimit=this.mobileStream?8:14;
  private streamPlan:{x:number;z:number;d:number}[]=[];private streamComplete=false;
  private lastSimFlushAt=0;
  onMesh:(key:string,cx:number,cz:number,mesh:ChunkMeshData,immediate?:boolean)=>void=()=>{};
  onUnload:(key:string)=>void=()=>{};
  onError:(error:Error)=>void=()=>{};
  onInitialProgress:(done:number,total:number)=>void=()=>{};
  onChange:(x:number,y:number,z:number)=>void=()=>{};
  readonly changeListeners=new Set<(x:number,y:number,z:number,old:number,id:number)=>void>();
  onLoad:(chunk:Chunk)=>void=()=>{};
  readonly loadListeners=new Set<(chunk:Chunk)=>void>();
  constructor(readonly seed:string,savedEdits:Edit[]=[],savedDisplacedWater?:[number,number,number][],savedFluids:FluidEdit[]=[],readonly generationVersion=1,savedSupports:[number,number,number,number,number,number][]=[],readonly dimension:Dimension='overworld'){
    this.generator=new TerrainGenerator(seed,generationVersion,dimension);this.pool=new WorkerPool();
    for(const edit of savedEdits){
      const [x,y,z,id]=edit,key=`${x},${y},${z}`;this.edits.set(key,edit);
      // Old snapshots did not retain displaced fluid; natural water can be recovered from the seed.
      if(savedDisplacedWater===undefined&&id!==0&&id!==B.water&&id!==B.lava&&this.generator.isNaturalWater(x,y,z))this.displacedWater.set(key,[x,y,z]);
    }
    for(const cell of savedDisplacedWater??[])this.displacedWater.set(cell.join(','),[...cell]);
    for(const [x,y,z,level,falling]of savedFluids)this.fluids.set(`${x},${y},${z}`,{level,falling,source:false});
    for(const [x,y,z,dx,dy,dz]of savedSupports)this.supports.set(`${x},${y},${z}`,{x:dx,y:dy,z:dz});
  }
  private editsNear(cx:number,cz:number,padding=1):Edit[]{
    if(!this.edits.size)return[];
    const result:Edit[]=[];const ox=cx*S,oz=cz*S;
    for(const e of this.edits.values())if(e[0]>=ox-padding&&e[0]<ox+S+padding&&e[2]>=oz-padding&&e[2]<oz+S+padding)result.push(e);
    return result;
  }
  async prepare(position:Vec3,radius=2):Promise<void>{
    this.centerX=chunkCoord(position.x);this.centerZ=chunkCoord(position.z);this.radius=Math.max(radius,3);
    const coords:{x:number;z:number;d:number}[]=[];
    for(let z=-radius;z<=radius;z++)for(let x=-radius;x<=radius;x++)coords.push({x:this.centerX+x,z:this.centerZ+z,d:x*x+z*z});
    coords.sort((a,b)=>a.d-b.d);this.initialTotal=coords.length;this.initialCompleted=0;
    await Promise.all(coords.map(c=>this.load(c.x,c.z,c.d,true)));
  }
  private async load(cx:number,cz:number,priority:number,initial=false):Promise<void>{
    const key=chunkKey(cx,cz);if(this.disposed||this.chunks.has(key)||this.loading.has(key))return;
    this.loading.add(key);
    const epoch=this.editEpoch;
    try{
      const levels=this.levelsNear(cx,cz);
      const transfer:Transferable[]=levels?[levels.slice().buffer]:[];
      const workerLevels=transfer.length?new Uint8Array(transfer[0] as ArrayBuffer):undefined;
      const result=await this.pool.run({type:'generate',cx,cz,seed:this.seed,edits:this.editsNear(cx,cz),lightingEdits:this.editsNear(cx,cz,16),levels:workerLevels,generationVersion:this.generationVersion,dimension:this.dimension,supports:this.supportsNear(cx,cz)},priority,transfer);
      if(this.disposed)return;
      if(Math.hypot(cx-this.centerX,cz-this.centerZ)>this.radius+3&&!initial)return;
      const chunk:Chunk={cx,cz,data:result.data!,mesh:result.mesh!,revision:0,renderedRevision:0,meshing:false};
      this.chunks.set(key,chunk);
      // A player can edit an adjacent border while a generation job is running.
      let changed=epoch!==this.editEpoch;
      if(this.edits.size){
        for(const [x,y,z,id]of this.editsNear(cx,cz)){
          const i=padIndex(x-cx*S,y,z-cz*S);if(chunk.data[i]!==id){chunk.data[i]=id;changed=true;}
        }
      }
      if(!changed&&(levels!==undefined||this.fluids.size>0)){
        const currentLevels=this.levelsNear(cx,cz);
        if((levels===undefined)!==(currentLevels===undefined)||(levels&&currentLevels&&levels.some((v,i)=>v!==currentLevels[i])))changed=true;
      }
      this.onMesh(key,cx,cz,chunk.mesh,initial);if(changed)this.markDirty(key);
      this.onLoad(chunk);
      for(const listener of this.loadListeners)listener(chunk);
      if(initial){this.initialCompleted++;this.onInitialProgress(this.initialCompleted,this.initialTotal);}
    }catch(error){if(!this.disposed&&error instanceof Error&&error.message!=='cancelled')this.onError(error);}
    finally{this.loading.delete(key);}
  }
  update(position:Vec3,radius:number,lookDir?:{x:number;z:number}):void{
    if(this.disposed)return;
    const cx=chunkCoord(position.x),cz=chunkCoord(position.z);
    if(cx!==this.centerX||cz!==this.centerZ||radius!==this.radius){
      this.centerX=cx;this.centerZ=cz;this.radius=radius;
      this.pool.cancelOutOfRange(cx,cz,radius+2);
      this.planStreaming(cx,cz,radius,lookDir);
    }
    for(const[key,c]of this.chunks)if(Math.hypot(c.cx-cx,c.cz-cz)>radius+2.5){this.chunks.delete(key);this.dirty.delete(key);for(let z=0;z<S;z++)for(let x=0;x<S;x++)this.skyColumns.delete(`${c.cx*S+x},${c.cz*S+z}`);this.onUnload(key);}
    if(!this.streamPlan.length)this.planStreaming(cx,cz,radius,lookDir);
    this.rebuildDirty();
    // Always scan from nearest to farthest using an independent generation budget
    // so background simulation remeshes or rapid flight can never starve or skip chunks.
    const genPending=()=>this.pool.pendingGenerations??this.pool.pending;
    let allPresent=true;
    for(let i=0;i<this.streamPlan.length;i++){
      const n=this.streamPlan[i],key=chunkKey(n.x,n.z);
      if(this.chunks.has(key))continue;
      allPresent=false;
      if(this.loading.has(key))continue;
      if(genPending()>=this.streamQueueLimit)break;
      void this.load(n.x,n.z,n.d);
    }
    this.streamComplete=allPresent;
  }
  get hasMissingStreamChunks():boolean{return!this.streamComplete;}
  private planStreaming(cx:number,cz:number,radius:number,lookDir?:{x:number;z:number}):void{
    const plan:{x:number;z:number;d:number}[]=[];
    const lx=lookDir?.x??0,lz=lookDir?.z??0,lLen=Math.hypot(lx,lz),fx=lLen>1e-3?lx/lLen:0,fz=lLen>1e-3?lz/lLen:0;
    for(let z=-radius;z<=radius;z++)for(let x=-radius;x<=radius;x++){
      const distSq=x*x+z*z;
      if(distSq<=(radius+.45)**2){
        let score=distSq;
        if(distSq>2&&lLen>1e-3){
          const inv=1/Math.sqrt(distSq),dot=(x*fx+z*fz)*inv;
          score=distSq*(1-dot*.32);
        }
        plan.push({x:cx+x,z:cz+z,d:score});
      }
    }
    plan.sort((a,b)=>a.d-b.d);this.streamPlan=plan;this.streamComplete=false;
  }
  getBlock(x:number,y:number,z:number):number{
    if(y<0)return B.bedrock;if(y>=H)return 0;
    const c=this.chunks.get(chunkKey(chunkCoord(x),chunkCoord(z)));
    // Unloaded cells form a temporary collision barrier, never an invisible hole.
    return c?c.data[padIndex(localCoord(x),y,localCoord(z))]:B.bedrock;
  }
  isLoaded(x:number,z:number):boolean{return this.chunks.has(chunkKey(chunkCoord(x),chunkCoord(z)));}
  lightAt(x:number,y:number,z:number):{sky:number;block:number}{
    x=Math.floor(x);y=Math.floor(y);z=Math.floor(z);const c=this.chunks.get(chunkKey(chunkCoord(x),chunkCoord(z))),index=padIndex(localCoord(x),Math.max(-1,Math.min(H,y)),localCoord(z));return{sky:c?.mesh.skylight?.[index]??(this.dimension==='nether'?0:15),block:c?.mesh.blocklight?.[index]??0};
  }
  skyHeight(x:number,z:number):number{
    const key=`${x},${z}`,cached=this.skyColumns.get(key);if(cached!==undefined)return cached;
    const chunk=this.chunks.get(chunkKey(chunkCoord(x),chunkCoord(z)));if(!chunk)return H;
    let top=0;for(let y=H-1;y>=0;y--){const id=chunk.data[padIndex(localCoord(x),y,localCoord(z))],b=BLOCK_BY_ID.get(id);if(b?.collidable||b?.fluid){top=id===B.water?this.getFluidSurface(x,y,z):y+1;break;}}
    this.skyColumns.set(key,top);return top;
  }
  setBlock(x:number,y:number,z:number,id:number,options:{restoreWater?:boolean;fluid?:FluidState;support?:Vec3}={}):boolean{
    if(y<1||y>=H||Math.abs(x)>WORLD_LIMIT||Math.abs(z)>WORLD_LIMIT||(id!==0&&!BLOCK_BY_ID.has(id)))return false;
    const cx=chunkCoord(x),cz=chunkCoord(z),chunk=this.chunks.get(chunkKey(cx,cz));if(!chunk)return false;
    const index=padIndex(localCoord(x),y,localCoord(z)),old=chunk.data[index],editKey=`${x},${y},${z}`;
    if(old===id)return false;
    if(options.restoreWater!==false&&id===0&&old!==B.water&&old!==B.lava){
      if(this.displacedWater.has(editKey))id=B.water;
      else if(this.waterFeedsCell(x,y,z)){
        id=B.water;
        const adjSources=([[x-1,y,z],[x+1,y,z],[x,y,z-1],[x,y,z+1]] as const).filter(([a,b,c])=>this.getBlock(a,b,c)===B.water&&this.fluidState(a,b,c).source).length;
        const below=this.getBlock(x,y-1,z),belowBlock=BLOCK_BY_ID.get(below);
        const solidOrSourceBelow=(below===B.water&&this.fluidState(x,y-1,z).source)||(below!==0&&!belowBlock?.fluid&&belowBlock?.render!=='cross');
        if(!(adjSources>=2&&solidOrSourceBelow)){
          const fromAbove=this.getBlock(x,y+1,z)===B.water;
          options={...options,fluid:{level:fromAbove?0:1,source:false,falling:fromAbove}};
        }
      }
    }
    if(old===B.water&&id!==0&&id!==B.water&&this.fluidState(x,y,z).source)this.displacedWater.set(editKey,[x,y,z]);
    if(id===0||id===B.water)this.displacedWater.delete(editKey);
    chunk.data[index]=id;this.edits.set(editKey,[x,y,z,id]);
    this.editEpoch++;
    this.skyColumns.delete(`${x},${z}`);
    if((id===B.water||id===B.lava)&&options.fluid&&!options.fluid.source)this.fluids.set(editKey,{...options.fluid});else this.fluids.delete(editKey);
    if(id!==0&&options.support)this.supports.set(editKey,{...options.support});else this.supports.delete(editKey);
    // Update cached halos immediately so both sides of a chunk border use the edit.
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const key=chunkKey(cx+dx,cz+dz),neighbor=this.chunks.get(key);if(!neighbor)continue;
      const lx=x-neighbor.cx*S,lz=z-neighbor.cz*S;
      if(lx>=-1&&lx<=S&&lz>=-1&&lz<=S){neighbor.data[padIndex(lx,y,lz)]=id;this.markDirty(key);}
    }
    const oldDefinition=BLOCK_BY_ID.get(old),newDefinition=BLOCK_BY_ID.get(id);
    if(isOpaque(old)!==isOpaque(id)||oldDefinition?.lightEmission!==newDefinition?.lightEmission||oldDefinition?.lightOpacity!==newDefinition?.lightOpacity)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const key=chunkKey(cx+dx,cz+dz),c=this.chunks.get(key);if(!c)continue;
      const distance=Math.max(c.cx*S-x,0,x-((c.cx+1)*S-1))+Math.max(c.cz*S-z,0,z-((c.cz+1)*S-1));if(distance<15)this.markDirty(key);
    }
    this.onChange(x,y,z);for(const listener of this.changeListeners)listener(x,y,z,old,id);return true;
  }
  /** Store a server-approved edit even when its chunk is not currently rendered. */
  applyAuthoritativeEdit(x:number,y:number,z:number,id:number):boolean{
    if(this.isLoaded(x,z)){
      const changed=this.setBlock(x,y,z,id,{restoreWater:false});
      // Network edits must become visible even while regular streaming is
      // throttled or gameplay input is temporarily inactive.
      if(changed)this.flushVisibleEdit(x,z);
      return changed;
    }
    if(y<1||y>=H||Math.abs(x)>WORLD_LIMIT||Math.abs(z)>WORLD_LIMIT||(id!==0&&!BLOCK_BY_ID.has(id)))return false;
    const key=`${x},${y},${z}`,previous=this.edits.get(key);if(previous?.[3]===id)return false;this.edits.set(key,[x,y,z,id]);this.editEpoch++;return true;
  }
  /** Start the visible chunk rebuild now instead of waiting for the streaming tick. */
  flushVisibleEdit(x:number,z:number):void{this.rebuildDirty(true,chunkKey(chunkCoord(x),chunkCoord(z)));}
  flushDirtySimulation():void{
    if(!this.dirty.size)return;
    const now=typeof performance!=='undefined'?performance.now():Date.now();
    if(now-this.lastSimFlushAt<90)return;
    this.lastSimFlushAt=now;
    this.rebuildDirty(false);
  }
  fluidState(x:number,y:number,z:number):FluidState{return this.fluids.get(`${x},${y},${z}`)??{level:0,source:true,falling:false};}
  supportAt(x:number,y:number,z:number):Vec3{
    const saved=this.supports.get(`${x},${y},${z}`);if(saved)return saved;
    if(this.getBlock(x,y,z)===B.torch){
      const cx=chunkCoord(x),cz=chunkCoord(z),chunk=this.chunks.get(chunkKey(cx,cz)),lx=x-cx*S,lz=z-cz*S;
      return findTorchSupport((dx,dy,dz)=>{
        const sx=lx+dx,sy=y+dy,sz=lz+dz;
        if(chunk&&sx>=-1&&sx<=S&&sz>=-1&&sz<=S&&sy>=-1&&sy<H)return chunk.data[padIndex(sx,sy,sz)]??0;
        return this.getBlock(x+dx,y+dy,z+dz);
      })??{x:0,y:-1,z:0};
    }
    const id=this.getBlock(x,y,z);
    if(id===B.oakDoor||id===B.oakDoorTop)return inferDoorSupport({xm:this.getBlock(x-1,y,z),xp:this.getBlock(x+1,y,z),zm:this.getBlock(x,y,z-1),zp:this.getBlock(x,y,z+1)});
    return{x:0,y:-1,z:0};
  }
  updateSupport(x:number,y:number,z:number,support:Vec3):boolean{
    const id=this.getBlock(x,y,z);if(!id||!this.isLoaded(x,z))return false;
    this.supports.set(`${x},${y},${z}`,{...support});this.editEpoch++;
    const cx=chunkCoord(x),cz=chunkCoord(z);
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const c=this.chunks.get(chunkKey(cx+dx,cz+dz));
      if(c&&x-c.cx*S>=-1&&x-c.cx*S<=S&&z-c.cz*S>=-1&&z-c.cz*S<=S)this.markDirty(chunkKey(c.cx,c.cz));
    }
    this.flushVisibleEdit(x,z);
    return true;
  }
  get supportEdits():[number,number,number,number,number,number][]{return Array.from(this.supports,([key,s])=>{const[x,y,z]=key.split(',').map(Number);return[x,y,z,s.x,s.y,s.z];});}
  setFluid(x:number,y:number,z:number,state:FluidState):void{
    const editKey=`${x},${y},${z}`;
    if(state.source)this.fluids.delete(editKey);
    else this.fluids.set(editKey,{...state});
    this.skyColumns.delete(`${x},${z}`);
    const cx=chunkCoord(x),cz=chunkCoord(z);for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){const c=this.chunks.get(chunkKey(cx+dx,cz+dz));if(c&&x-c.cx*S>=-1&&x-c.cx*S<=S&&z-c.cz*S>=-1&&z-c.cz*S<=S)this.markDirty(chunkKey(c.cx,c.cz));}
    this.onChange(x,y,z);
  }
  getFluidSurface(x:number,y:number,z:number):number{return y+fluidHeight(this.fluidState(x,y,z));}
  getFluidFlow(x:number,y:number,z:number):Vec3{
    const bx=Math.floor(x),by=Math.floor(y),bz=Math.floor(z);
    if(this.getBlock(bx,by,bz)!==B.water)return{x:0,y:0,z:0};
    const self=this.fluidState(bx,by,bz);
    const selfH=fluidHeight(self);
    let fx=0,fz=0;
    for(const[dx,dz]of[[-1,0],[1,0],[0,-1],[0,1]]as const){
      const nx=bx+dx,nz=bz+dz,nid=this.getBlock(nx,by,nz);
      if(nid===B.water){
        const diff=selfH-fluidHeight(this.fluidState(nx,by,nz));
        fx+=dx*diff;fz+=dz*diff;
      }else if(nid===0||BLOCK_BY_ID.get(nid)?.replaceable){
        const belowN=this.getBlock(nx,by-1,nz);
        if(belowN===0||belowN===B.water||BLOCK_BY_ID.get(belowN)?.replaceable){fx+=dx*selfH*.65;fz+=dz*selfH*.65;}
      }
    }
    const fy=self.falling||this.getBlock(bx,by-1,bz)===B.water&&this.fluidState(bx,by-1,bz).falling?-1:0;
    const len=Math.hypot(fx,fy,fz);
    return len>1e-4?{x:fx/len,y:fy/len,z:fz/len}:{x:0,y:0,z:0};
  }
  private levelsNear(cx:number,cz:number):Uint8Array|undefined{
    if(!this.fluids.size)return undefined;
    let levels:Uint8Array|undefined;
    const ox=cx*S,oz=cz*S;
    for(const [key,state]of this.fluids){
      const c1=key.indexOf(','),c2=key.indexOf(',',c1+1);
      const x=+key.slice(0,c1),lz=+key.slice(c2+1)-oz,lx=x-ox;
      if(lx>=-1&&lx<=S&&lz>=-1&&lz<=S){
        if(!levels)levels=new Uint8Array((S+2)*(S+2)*(H+2));
        levels[padIndex(lx,+key.slice(c1+1,c2),lz)]=state.falling?0:state.level;
      }
    }
    return levels;
  }
  private supportsNear(cx:number,cz:number):[number,number,number,number,number,number][]{
    if(!this.supports.size)return[];
    const out:[number,number,number,number,number,number][]=[],ox=cx*S,oz=cz*S;
    for(const [key,s]of this.supports){
      const c1=key.indexOf(','),c2=key.indexOf(',',c1+1);
      const x=+key.slice(0,c1),z=+key.slice(c2+1);
      if(x>=ox&&x<ox+S&&z>=oz&&z<oz+S)out.push([x-ox,+key.slice(c1+1,c2),z-oz,s.x,s.y,s.z]);
    }
    return out;
  }
  get fluidEdits():FluidEdit[]{return Array.from(this.fluids,([key,s])=>{const [x,y,z]=key.split(',').map(Number);return[x,y,z,s.level,s.falling];});}
  private waterFeedsCell(x:number,y:number,z:number):boolean{
    // Refill the opened cell locally, without making water climb from a cell below it.
    return [[x,y+1,z],[x-1,y,z],[x+1,y,z],[x,y,z-1],[x,y,z+1]].some(([a,b,c])=>this.getBlock(a,b,c)===B.water&&this.fluidState(a,b,c).source);
  }
  private markDirty(key:string):void{const c=this.chunks.get(key);if(c)c.revision++;this.dirty.add(key);}
  private rebuildDirty(force=false,preferred=''):void{
    let submitted=0;
    const maxBatch=force?3:(this.mobileStream?2:4);
    const maxMeshInFlight=this.mobileStream?2:5;
    const meshPending=()=>this.pool.pendingMeshes??0;
    const ordered=[...this.dirty].sort((a,b)=>{if(a===preferred)return-1;if(b===preferred)return 1;const ac=this.chunks.get(a),bc=this.chunks.get(b);return ac&&bc?(ac.cx-this.centerX)**2+(ac.cz-this.centerZ)**2-(bc.cx-this.centerX)**2-(bc.cz-this.centerZ)**2:0;});
    for(const key of ordered){
      if(submitted>=maxBatch||(!force&&meshPending()>=maxMeshInFlight))break;
      const c=this.chunks.get(key);if(!c){this.dirty.delete(key);continue;}if(c.meshing)continue;
      this.dirty.delete(key);c.meshing=true;const revision=c.revision,copy=c.data.slice();
      submitted++;
      const levels=this.levelsNear(c.cx,c.cz);
      const neighbors=[];for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){if(dx===0&&dz===0)continue;const n=this.chunks.get(chunkKey(c.cx+dx,c.cz+dz));if(n)neighbors.push({dx,dz,data:n.data.slice()});}
      const transfers:Transferable[]=[copy.buffer,...neighbors.map(n=>n.data.buffer)];
      if(levels)transfers.push(levels.buffer);
      // Direct player/network edits get -100; background simulation remeshes get 4.5 so immediate chunks around the player (d <= 4) always generate first!
      const priority=force||key===preferred?-100:4.5;
      void this.pool.run({type:'mesh',data:copy,levels,supports:this.supportsNear(c.cx,c.cz),cx:c.cx,cz:c.cz,seed:this.seed,generationVersion:this.generationVersion,dimension:this.dimension,lightingEdits:this.editsNear(c.cx,c.cz,16),neighbors},priority,transfers).then(result=>{
        if(this.disposed||this.chunks.get(key)!==c)return;
        c.meshing=false;
        // Always display monotonic newer meshes instead of starving during continuous water/sand ticks
        if(revision>=(c.renderedRevision??0)){
          c.renderedRevision=revision;
          c.mesh=result.mesh!;this.onMesh(key,c.cx,c.cz,c.mesh,true);
        }
        if(c.revision!==revision){this.dirty.add(key);if(force)this.rebuildDirty(true,key);}
      }).catch(e=>{c.meshing=false;if(!this.disposed)this.onError(e);});
    }
  }
  findSafeSpawn(preferred:Vec3):Vec3{
    const x=Math.floor(preferred.x),z=Math.floor(preferred.z);
    for(let r=0;r<=12;r++)for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
      if(Math.max(Math.abs(dx),Math.abs(dz))!==r)continue;if(!this.isLoaded(x+dx,z+dz))continue;
      const h=this.generator.column(x+dx,z+dz).height;
      for(let y=h+1;y<Math.min(h+12,H-3);y++)if(this.getBlock(x+dx,y,z+dz)===0&&this.getBlock(x+dx,y+1,z+dz)===0&&BLOCK_BY_ID.get(this.getBlock(x+dx,y-1,z+dz))?.collidable)return{x:x+dx+.5,y:y+.01,z:z+dz+.5};
    }
    return preferred;
  }
  get modifications():Edit[]{return Array.from(this.edits.values());}
  get waterDisplacements():[number,number,number][]{return Array.from(this.displacedWater.values(),cell=>[...cell]);}
  get voxelCount():number{return this.chunks.size*S*S*H;}
  get memoryBytes():number{let bytes=0;for(const c of this.chunks.values()){bytes+=c.data.byteLength;for(const part of[c.mesh.opaque,c.mesh.cutout,c.mesh.blend,c.mesh.water])for(const arr of Object.values(part))bytes+=arr.byteLength;bytes+=c.mesh.lights.byteLength+(c.mesh.containers?.byteLength??0)+(c.mesh.skylight?.byteLength??0)+(c.mesh.blocklight?.byteLength??0);}return bytes;}
  dispose():void{this.disposed=true;this.pool.dispose();for(const key of this.chunks.keys())this.onUnload(key);this.chunks.clear();this.loading.clear();this.dirty.clear();this.streamPlan=[];this.streamComplete=true;this.edits.clear();this.displacedWater.clear();this.fluids.clear();this.skyColumns.clear();this.supports.clear();this.changeListeners.clear();this.loadListeners.clear();}
}
