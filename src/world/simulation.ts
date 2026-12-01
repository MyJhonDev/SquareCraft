import { B,BLOCK_BY_ID } from '../blocks/registry';
import { CHUNK_SIZE as S,WORLD_HEIGHT as H,padIndex } from '../core/constants';
import { BlockUpdateQueue,type BlockUpdate } from './block-updates';
import type { VoxelWorld } from './world';
import type { Chunk } from './types';
import type { Vec3 } from '../utils/math';
import { hash3 } from '../utils/math';

export interface FallingBlock {id:number;position:Vec3;velocity:number;inWater?:boolean;bubbleClock?:number;}
export interface PrimedTNT {position:Vec3;velocity:Vec3;fuse:number;}
export interface FireState{x:number;y:number;z:number;age:number;next:number;}
export interface BurningState{x:number;y:number;z:number;id:number;age:number;}
const MAX_FALLING=256;
const NEIGHBORS=[[0,-1,0],[0,1,0],[-1,0,0],[1,0,0],[0,0,-1],[0,0,1]] as const;
const SIDES=NEIGHBORS.slice(2);

const CROP_NEXT:Record<number,number>={
  [B.wheatStage0]:B.wheatStage1,[B.wheatStage1]:B.wheatStage2,[B.wheatStage2]:B.wheatStage3,
  [B.wheatStage3]:B.wheatStage4,[B.wheatStage4]:B.wheatStage5,[B.wheatStage5]:B.wheatStage6,[B.wheatStage6]:B.wheatPlant,
  [B.carrotsStage0]:B.carrotsStage1,[B.carrotsStage1]:B.carrotsStage2,[B.carrotsStage2]:B.carrotsStage3,
  [B.potatoesStage0]:B.potatoesStage1,[B.potatoesStage1]:B.potatoesStage2,[B.potatoesStage2]:B.potatoesStage3,
};
export function isCropBlock(id:number):boolean{
  return id in CROP_NEXT||id===B.wheatPlant||id===B.carrotsStage3||id===B.potatoesStage3;
}
export function isFarmlandBlock(id:number):boolean{
  return id===B.farmland||id===B.farmlandMoist;
}

export class BlockSimulation {
  readonly queue=new BlockUpdateQueue();readonly falling:FallingBlock[]=[];
  readonly primedTnt:PrimedTNT[]=[];
  readonly fires=new Map<string,FireState>();private burning=new Map<string,BurningState>();private clock=0;
  rain:()=>number=()=>0;
  private scans:{chunk:Chunk;index:number}[]=[];private accumulator=0;
  tickMilliseconds=0;
  onDrop:(id:number,position:Vec3)=>void=()=>{};
  onSplash:(position:Vec3,speed:number)=>void=()=>{};
  onBubble:(position:Vec3)=>void=()=>{};
  onLand:(id:number,position:Vec3)=>void=()=>{};
  onFizz:(position:Vec3)=>void=()=>{};
  onExplode:(origin:Vec3,radius:number)=>void=()=>{};

  constructor(readonly world:VoxelWorld,options:{scanLoaded?:boolean}={}){
    world.onChange=(x,y,z)=>this.notify(x,y,z);
    if(options.scanLoaded!==false){world.onLoad=c=>this.scan(c);for(const c of world.chunks.values())this.scan(c);}
  }

  notify(x:number,y:number,z:number):void{
    this.queue.enqueue(x,y,z,'changed',1,2);
    for(const [dx,dy,dz]of NEIGHBORS)if(y+dy>0&&y+dy<H)this.queue.enqueue(x+dx,y+dy,z+dz,'neighbor',1,1);
  }

  /** Immediately detach an unsupported falling block (e.g. sand placed on the side of a floating block) on Frame 0. */
  detachUnsupportedAt(x:number,y:number,z:number):boolean{
    if(y<1||y>=H||!this.world.isLoaded(x,z))return false;
    const id=this.world.getBlock(x,y,z),block=BLOCK_BY_ID.get(id);
    if(!block?.falling||!this.canFallInto(this.world.getBlock(x,y-1,z)))return false;
    if(this.falling.length>=MAX_FALLING){this.queue.enqueue(x,y,z,'fall-capacity',1,3);return false;}
    if(!this.world.setBlock(x,y,z,0,{restoreWater:true}))return false;
    const startsSubmerged=this.world.getBlock(x,y,z)===B.water||this.world.getBlock(x,y-1,z)===B.water;
    this.falling.push({id,position:{x:x+.5,y,z:z+.5},velocity:0,inWater:startsSubmerged,bubbleClock:0});
    return true;
  }

  /** Immediately cascade an entire unsupported column of sand/gravel bottom-to-top. */
  detachColumnFrom(x:number,startY:number,z:number):number{
    let count=0;
    for(let y=Math.max(1,startY);y<H;y++){
      if(!this.detachUnsupportedAt(x,y,z))break;
      count++;
    }
    return count;
  }

  private scan(chunk:Chunk):void{
    this.scans.push({chunk,index:0});
    // Loading either side wakes existing neighbors along the shared boundary.
    for(let t=0;t<S;t++)for(let y=1;y<H;y++)for(const [x,z]of[[-1,t],[S,t],[t,-1],[t,S]]){
      const wx=chunk.cx*S+x,wz=chunk.cz*S+z,id=this.world.getBlock(wx,y,wz),b=BLOCK_BY_ID.get(id);
      if(b?.falling||b?.requiresSupport||id===B.water||id===B.fire)this.queue.enqueue(wx,y,wz,'chunk-border',2);
    }
  }

  update(dt:number):void{
    this.clock+=dt;this.updateFalling(dt);this.updatePrimedTnt(dt);this.accumulator+=dt;
    if(this.accumulator<.05)return;this.accumulator%=.05;
    const started=performance.now();
    let scanBudget=4096;
    while(this.scans.length&&scanBudget--){
      const scan=this.scans[0],c=scan.chunk;if(this.world.chunks.get(`${c.cx},${c.cz}`)!==c){this.scans.shift();continue;}
      const i=scan.index++,x=i%S,z=Math.floor(i/S)%S,y=Math.floor(i/(S*S));
      if(y>=H){this.scans.shift();continue;}
      const id=c.data[padIndex(x,y,z)],b=BLOCK_BY_ID.get(id);if(!b||y<1)continue;
      const wx=c.cx*S+x,wz=c.cz*S+z;
      if(b.falling&&this.canFallInto(this.world.getBlock(wx,y-1,wz))||b.requiresSupport||id===B.fire||isFarmlandBlock(id)||(id in CROP_NEXT)||(id===B.water&&NEIGHBORS.some(([dx,dy,dz])=>{const nid=this.world.getBlock(wx+dx,y+dy,wz+dz);return nid===0||nid===B.lava;})))this.queue.enqueue(wx,y,wz,'chunk-load',1);
    }
    const executed=this.queue.step(job=>this.evaluate(job),96);
    if(executed>0)this.world.flushDirtySimulation?.();
    this.tickMilliseconds=this.tickMilliseconds*.8+(performance.now()-started)*.2;
  }

  private evaluate({x,y,z}:BlockUpdate):void{
    if(y<1||y>=H||!this.world.isLoaded(x,z))return;
    const id=this.world.getBlock(x,y,z),block=BLOCK_BY_ID.get(id);
    if(id===B.fire){this.fire(x,y,z);return;}
    this.fires.delete(`${x},${y},${z}`);
    if(isFarmlandBlock(id)){this.stepFarmland(x,y,z,id);return;}
    if(isCropBlock(id)){
      const below=this.world.getBlock(x,y-1,z);
      if(!isFarmlandBlock(below)&&below!==B.grass&&below!==B.dirt){
        this.world.setBlock(x,y,z,0,{restoreWater:false});
        for(const d of block?.drops??[])if(Math.random()<=d.chance)for(let n=0;n<d.amount;n++)this.onDrop(d.item,{x:x+.5,y:y+.3,z:z+.5});
        return;
      }
      if(id in CROP_NEXT)this.stepCrop(x,y,z,id,below);
      return;
    }
    if(block?.requiresSupport){
      const offset=this.world.supportAt(x,y,z),support=this.world.getBlock(x+offset.x,y+offset.y,z+offset.z),valid=block.id===B.torch?BLOCK_BY_ID.get(support)?.canSupportTorch:BLOCK_BY_ID.get(support)?.solid;
      if(!valid){this.world.setBlock(x,y,z,0,{restoreWater:false});this.onDrop(id,{x:x+.5,y:y+.4,z:z+.5});return;}
    }
    if(block?.falling&&this.canFallInto(this.world.getBlock(x,y-1,z))){
      if(this.detachColumnFrom(x,y,z)>0)this.world.flushVisibleEdit?.(x,z);
      return;
    }
    if(id===B.water&&this.checkWaterLavaReaction(x,y,z))return;
    if(id===B.lava){this.lava(x,y,z);return;}
    if(id===B.water||id===0||block?.replaceable){
      this.water(x,y,z,id);
      if(this.world.getBlock(x,y,z)===0&&NEIGHBORS.some(([dx,dy,dz])=>this.world.getBlock(x+dx,y+dy,z+dz)===B.lava))this.lavaInto(x,y,z);
    }
  }

  canFallInto(id:number):boolean{return id===0||BLOCK_BY_ID.get(id)?.fluid===true||(BLOCK_BY_ID.get(id)?.render==='cross'&&id!==B.cobweb);}

  ignite(x:number,y:number,z:number):boolean{
    if(this.fires.size>=512||y<1||y>=H||!this.world.isLoaded(x,z))return false;
    const id=this.world.getBlock(x,y,z),block=BLOCK_BY_ID.get(id);if(block?.fluid||id===B.fire||id!==0&&!block?.replaceable)return false;
    if(!this.fireSupported(x,y,z))return false;
    return this.world.setBlock(x,y,z,B.fire,{restoreWater:false});
  }

  private fireSupported(x:number,y:number,z:number):boolean{
    return!!BLOCK_BY_ID.get(this.world.getBlock(x,y-1,z))?.canSupportFire||NEIGHBORS.some(([dx,dy,dz])=>BLOCK_BY_ID.get(this.world.getBlock(x+dx,y+dy,z+dz))?.flammable);
  }

  private fire(x:number,y:number,z:number):void{
    const key=`${x},${y},${z}`;let state=this.fires.get(key);
    if(!state){state={x,y,z,age:0,next:0};this.fires.set(key,state);}
    if(this.clock<state.next){this.queue.enqueue(x,y,z,'fire-tick',Math.max(1,Math.ceil((state.next-this.clock)*20)));return;}
    state.age++;state.next=this.clock+1;
    const wet=NEIGHBORS.some(([dx,dy,dz])=>this.world.getBlock(x+dx,y+dy,z+dz)===B.water),exposed=this.world.skyHeight(x,z)<=y+1;
    const chance=hash3(x,Math.floor(state.age),z,this.world.generator.seed^14713);
    let fuel=false;
    if(wet||!this.fireSupported(x,y,z)||exposed&&chance<this.rain()*.65){this.world.setBlock(x,y,z,0,{restoreWater:false});this.fires.delete(key);return;}
    for(const[dx,dy,dz]of NEIGHBORS){
      const nx=x+dx,ny=y+dy,nz=z+dz,id=this.world.getBlock(nx,ny,nz),b=BLOCK_BY_ID.get(id);if(!b?.flammable||!this.world.isLoaded(nx,nz))continue;fuel=true;
      const burnKey=`${nx},${ny},${nz}`;let burn=this.burning.get(burnKey);if(!burn||burn.id!==id){burn={x:nx,y:ny,z:nz,id,age:0};this.burning.set(burnKey,burn);}burn.age++;
      if(burn.age>=b.burnTime){
        if(id===B.tnt){this.primeTNT(nx,ny,nz,4.0);this.burning.delete(burnKey);continue;}
        this.world.setBlock(nx,ny,nz,0,{restoreWater:false});this.burning.delete(burnKey);continue;
      }
      if(hash3(nx,Math.floor(state.age),nz,this.world.generator.seed^441)<b.fireSpreadChance*b.flammability){
        for(const[sx,sy,sz]of NEIGHBORS)if(this.ignite(nx+sx,ny+sy,nz+sz))break;
      }
    }
    if((!fuel&&state.age>7)||state.age>90){this.world.setBlock(x,y,z,0,{restoreWater:false});this.fires.delete(key);return;}
    this.queue.enqueue(x,y,z,'fire-tick',20);
  }

  private water(x:number,y:number,z:number,id:number):void{
    const state=this.world.fluidState(x,y,z),source=id===B.water&&state.source;
    const above=this.world.getBlock(x,y+1,z),below=this.world.getBlock(x,y-1,z);

    // Hydrostatic self-leveling: flowing water between 2+ horizontal source blocks over solid/source support levels out into a source
    if(id===B.water&&!state.source){
      let adjacentSources=0;
      for(const [dx,,dz]of SIDES){
        if(this.world.isLoaded(x+dx,z+dz)&&this.world.getBlock(x+dx,y,z+dz)===B.water&&this.world.fluidState(x+dx,y,z+dz).source)adjacentSources++;
      }
      const solidOrSourceBelow=!this.canFallInto(below)||(below===B.water&&this.world.fluidState(x,y-1,z).source);
      if(adjacentSources>=2&&solidOrSourceBelow){
        this.world.setFluid(x,y,z,{level:0,source:true,falling:false});
        if(y>1&&below!==B.water&&below!==B.lava&&this.canFallInto(below))this.queue.enqueue(x,y-1,z,'water-down',1,1);
        for(const [dx,,dz]of SIDES){
          const neighbor=this.world.getBlock(x+dx,y,z+dz);
          if(neighbor!==B.water&&(neighbor===0||BLOCK_BY_ID.get(neighbor)?.replaceable))this.queue.enqueue(x+dx,y,z+dz,'water-side',3);
        }
        return;
      }
    }

    let desired=8,falling=false;
    if(source)desired=0;
    else if(above===B.water){desired=0;falling=true;}
    else for(const [dx,,dz]of SIDES){
      if(!this.world.isLoaded(x+dx,z+dz))continue;
      if(this.world.getBlock(x+dx,y,z+dz)!==B.water)continue;
      const n=this.world.fluidState(x+dx,y,z+dz),support=this.world.getBlock(x+dx,y-1,z+dz);
      if(n.source||!this.canFallInto(support)||!n.falling&&support===B.water)desired=Math.min(desired,n.level+1);
    }
    if(desired>=8){if(id===B.water)this.world.setBlock(x,y,z,0,{restoreWater:false});return;}
    if(id!==B.water){
      if(id&&BLOCK_BY_ID.get(id)?.requiresSupport)this.onDrop(id,{x:x+.5,y:y+.4,z:z+.5});
      this.world.setBlock(x,y,z,B.water,{restoreWater:false,fluid:{level:desired,source:false,falling}});
    }else if(!source&&(state.level!==desired||state.falling!==falling))this.world.setFluid(x,y,z,{level:desired,source:false,falling});
    // Flow goes down before spreading, prioritizing downhill drops for realistic stream physics.
    if(y>1&&below===B.lava){this.checkWaterLavaReaction(x,y,z);return;}
    if(y>1&&below!==B.water&&below!==B.lava&&this.canFallInto(below))this.queue.enqueue(x,y-1,z,'water-down',1,1);
    if(source||!this.canFallInto(below)||!falling&&below===B.water&&!this.world.fluidState(x,y-1,z).falling)for(const [dx,,dz]of SIDES){
      const nx=x+dx,nz=z+dz,neighbor=this.world.getBlock(nx,y,nz);
      if(neighbor===B.lava){this.checkWaterLavaReaction(x,y,z);continue;}
      if(neighbor!==B.water&&(neighbor===0||BLOCK_BY_ID.get(neighbor)?.replaceable)){
        const dropsSoon=y>1&&this.canFallInto(this.world.getBlock(nx,y-1,nz));
        this.queue.enqueue(nx,y,nz,'water-side',dropsSoon?1:3,dropsSoon?1:0);
      }
    }
  }

  private checkWaterLavaReaction(wx:number,wy:number,wz:number):boolean{
    let reacted=false;
    for(const[dx,dy,dz]of NEIGHBORS){
      const lx=wx+dx,ly=wy+dy,lz=wz+dz;
      if(ly<1||ly>=H||!this.world.isLoaded(lx,lz))continue;
      if(this.world.getBlock(lx,ly,lz)!==B.lava)continue;
      const lState=this.world.fluidState(lx,ly,lz);
      if(dy===1&&!lState.source){
        // Flowing lava falling from above onto water turns the water cell into stone!
        this.world.setBlock(wx,wy,wz,B.stone,{restoreWater:false});
        this.world.flushVisibleEdit?.(wx,wz);
        this.onFizz({x:wx+.5,y:wy+.8,z:wz+.5});
        return true;
      }
      const product=lState.source?B.obsidian:B.cobble;
      this.world.setBlock(lx,ly,lz,product,{restoreWater:false});
      this.world.flushVisibleEdit?.(lx,lz);
      this.onFizz({x:lx+.5,y:ly+.8,z:lz+.5});
      reacted=true;
    }
    return reacted;
  }

  private lava(x:number,y:number,z:number):void{
    // Check if adjacent to water immediately
    for(const[dx,dy,dz]of NEIGHBORS){
      const nx=x+dx,ny=y+dy,nz=z+dz;
      if(ny>=1&&ny<H&&this.world.isLoaded(nx,nz)&&this.world.getBlock(nx,ny,nz)===B.water){
        this.checkWaterLavaReaction(nx,ny,nz);
        return;
      }
    }
    const state=this.world.fluidState(x,y,z),maxStep=this.world.dimension==='nether'?7:3;
    if(!state.source){
      let desired=8,falling=false;
      if(this.world.getBlock(x,y+1,z)===B.lava){desired=0;falling=true;}
      else for(const[dx,,dz]of SIDES){
        if(this.world.getBlock(x+dx,y,z+dz)===B.lava){
          const n=this.world.fluidState(x+dx,y,z+dz);
          desired=Math.min(desired,n.level+1);
        }
      }
      if(desired>maxStep){this.world.setBlock(x,y,z,0,{restoreWater:false});return;}
      if(state.level!==desired||state.falling!==falling)this.world.setFluid(x,y,z,{level:desired,source:false,falling});
    }
    const cur=this.world.fluidState(x,y,z);
    if(y>1){
      const below=this.world.getBlock(x,y-1,z);
      if(below===B.water){this.world.setBlock(x,y-1,z,B.stone,{restoreWater:false});this.world.flushVisibleEdit?.(x,z);this.onFizz({x:x+.5,y:y-.2,z:z+.5});return;}
      if(below===0||BLOCK_BY_ID.get(below)?.replaceable)this.queue.enqueue(x,y-1,z,'lava-down',14);
    }
    if(cur.source||cur.level<maxStep){
      for(const[dx,,dz]of SIDES){
        const nx=x+dx,nz=z+dz,nid=this.world.getBlock(nx,y,nz);
        if(nid===0||BLOCK_BY_ID.get(nid)?.replaceable)this.queue.enqueue(nx,y,nz,'lava-side',16);
      }
    }
  }

  private lavaInto(x:number,y:number,z:number):void{
    const maxStep=this.world.dimension==='nether'?7:3;
    let desired=8,falling=false;
    if(this.world.getBlock(x,y+1,z)===B.lava){desired=0;falling=true;}
    else for(const[dx,,dz]of SIDES){
      if(this.world.getBlock(x+dx,y,z+dz)===B.lava){
        const n=this.world.fluidState(x+dx,y,z+dz);
        desired=Math.min(desired,n.level+1);
      }
    }
    if(desired>maxStep)return;
    for(const[dx,dy,dz]of NEIGHBORS){
      if(this.world.getBlock(x+dx,y+dy,z+dz)===B.water){
        this.world.setBlock(x,y,z,falling?B.stone:B.cobble,{restoreWater:false});
        this.world.flushVisibleEdit?.(x,z);
        this.onFizz({x:x+.5,y:y+.8,z:z+.5});
        return;
      }
    }
    this.world.setBlock(x,y,z,B.lava,{restoreWater:false,fluid:{level:desired,source:false,falling}});
  }

  hasNearbyWater(x:number,y:number,z:number):boolean{
    for(let dy=0;dy<=1;dy++)for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
      if(this.world.isLoaded(x+dx,z+dz)&&this.world.getBlock(x+dx,y+dy,z+dz)===B.water)return true;
    }
    if(this.rain()>.2&&this.world.skyHeight(x,z)<=y+2)return true;
    return false;
  }

  private stepFarmland(x:number,y:number,z:number,id:number):void{
    const above=this.world.getBlock(x,y+1,z);
    if(BLOCK_BY_ID.get(above)?.solid){
      this.world.setBlock(x,y,z,B.dirt,{restoreWater:false});
      return;
    }
    const hydrated=this.hasNearbyWater(x,y,z);
    if(hydrated&&id===B.farmland){
      this.world.setBlock(x,y,z,B.farmlandMoist,{restoreWater:false});
    }else if(!hydrated&&id===B.farmlandMoist){
      this.world.setBlock(x,y,z,B.farmland,{restoreWater:false});
    }else if(!hydrated&&id===B.farmland&&!isCropBlock(above)&&Math.random()<.28){
      this.world.setBlock(x,y,z,B.dirt,{restoreWater:false});
      return;
    }
    this.queue.enqueue(x,y,z,'farmland-tick',90);
  }

  private stepCrop(x:number,y:number,z:number,id:number,below:number):void{
    const next=CROP_NEXT[id];if(!next)return;
    const light=this.world.lightAt(x,y,z);
    if(Math.max(light.sky,light.block)>=9){
      const chance=below===B.farmlandMoist?.38:.18;
      if(Math.random()<chance){
        this.world.setBlock(x,y,z,next,{restoreWater:false});
        if(next in CROP_NEXT)this.queue.enqueue(x,y,z,'crop-tick',110);
        return;
      }
    }
    this.queue.enqueue(x,y,z,'crop-tick',110);
  }

  applyBoneMeal(x:number,y:number,z:number):boolean{
    const id=this.world.getBlock(x,y,z);
    if(id in CROP_NEXT){
      let cur=id,steps=2+Math.floor(Math.random()*3);
      while(steps-->0&&(cur in CROP_NEXT))cur=CROP_NEXT[cur];
      this.world.setBlock(x,y,z,cur,{restoreWater:false});
      this.world.flushVisibleEdit?.(x,z);
      if(cur in CROP_NEXT)this.queue.enqueue(x,y,z,'crop-tick',90);
      return true;
    }
    if(id===B.grass&&this.world.getBlock(x,y+1,z)===0){
      for(let i=0;i<10;i++){
        const gx=x+Math.floor((Math.random()-.5)*5),gz=z+Math.floor((Math.random()-.5)*5);
        if(!this.world.isLoaded(gx,gz))continue;
        for(let gy=y-1;gy<=y+1;gy++){
          if(this.world.getBlock(gx,gy,gz)===B.grass&&this.world.getBlock(gx,gy+1,gz)===0){
            const r=Math.random();
            this.world.setBlock(gx,gy+1,gz,r<.12?B.poppy:r<.24?B.dandelion:B.shortGrass,{restoreWater:false});
            this.world.flushVisibleEdit?.(gx,gz);
            break;
          }
        }
      }
      return true;
    }
    return false;
  }

  primeTNT(x:number,y:number,z:number,fuse=4.0):boolean{
    if(this.world.getBlock(x,y,z)!==B.tnt)return false;
    this.world.setBlock(x,y,z,0,{restoreWater:true});
    this.world.flushVisibleEdit?.(x,z);
    const angle=Math.random()*Math.PI*2;
    this.primedTnt.push({
      position:{x:x+.5,y:y+.02,z:z+.5},
      velocity:{x:Math.cos(angle)*1.4,y:4.2,z:Math.sin(angle)*1.4},
      fuse,
    });
    return true;
  }

  private updatePrimedTnt(dt:number):void{
    for(let i=this.primedTnt.length-1;i>=0;i--){
      const t=this.primedTnt[i];
      t.fuse-=dt;
      t.velocity.y=Math.max(-24,t.velocity.y-20*dt);
      const nextX=t.position.x+t.velocity.x*dt,nextZ=t.position.z+t.velocity.z*dt,nextY=t.position.y+t.velocity.y*dt;
      const by=Math.floor(t.position.y+.2);
      if(!BLOCK_BY_ID.get(this.world.getBlock(Math.floor(nextX),by,Math.floor(t.position.z)))?.collidable)t.position.x=nextX;else t.velocity.x*=-.3;
      if(!BLOCK_BY_ID.get(this.world.getBlock(Math.floor(t.position.x),by,Math.floor(nextZ)))?.collidable)t.position.z=nextZ;else t.velocity.z*=-.3;
      if(t.velocity.y<0&&BLOCK_BY_ID.get(this.world.getBlock(Math.floor(t.position.x),Math.floor(nextY),Math.floor(t.position.z)))?.collidable){
        t.position.y=Math.floor(nextY)+1.001;t.velocity.y=0;t.velocity.x*=.72;t.velocity.z*=.72;
      }else{
        t.position.y=nextY;
      }
      if(t.fuse<=0){
        this.primedTnt.splice(i,1);
        this.explode({x:t.position.x,y:t.position.y+.45,z:t.position.z},4.0);
      }
    }
  }

  explode(origin:Vec3,radius:number):void{
    const ox=Math.floor(origin.x),oy=Math.floor(origin.y),oz=Math.floor(origin.z);
    const inFluid=this.world.getBlock(ox,oy,oz)===B.water;
    if(!inFluid){
      const rCeil=Math.ceil(radius),touchedChunks=new Set<string>();
      for(let dy=-rCeil;dy<=rCeil;dy++){
        const y=oy+dy;if(y<1||y>=H)continue;
        for(let dz=-rCeil;dz<=rCeil;dz++){
          for(let dx=-rCeil;dx<=rCeil;dx++){
            const x=ox+dx,z=oz+dz;
            if(!this.world.isLoaded(x,z))continue;
            const dist=Math.hypot(x+.5-origin.x,y+.5-origin.y,z+.5-origin.z);
            const jitter=.84+hash3(x,y,z,this.world.generator.seed^9137)*.32;
            if(dist>radius*jitter)continue;
            const id=this.world.getBlock(x,y,z);
            if(!id||id===B.bedrock||id===B.obsidian||id===B.water||id===B.lava)continue;
            if(id===B.tnt){
              this.primeTNT(x,y,z,.55+Math.random()*.65);
              continue;
            }
            const def=BLOCK_BY_ID.get(id);
            if(!def||!def.breakable||def.hardness>18)continue;
            if(def.id===B.bed||def.id===B.bedHead){
              const pz=def.id===B.bed?z-1:z+1;
              if(this.world.getBlock(x,y,pz)===(def.id===B.bed?B.bedHead:B.bed))this.world.setBlock(x,y,pz,0);
            }
            if(def.id===B.oakDoor||def.id===B.oakDoorTop){
              const py=def.id===B.oakDoor?y+1:y-1;
              if(this.world.getBlock(x,py,z)===(def.id===B.oakDoor?B.oakDoorTop:B.oakDoor))this.world.setBlock(x,py,z,0);
            }
            this.world.setBlock(x,y,z,0,{restoreWater:true});
            touchedChunks.add(`${x},${z}`);
            if(Math.random()<.42){
              for(const d of def.drops)if(Math.random()<=d.chance)this.onDrop(d.item,{x:x+.5,y:y+.5,z:z+.5});
            }
          }
        }
      }
      for(const pair of touchedChunks){
        const[cx,cz]=pair.split(',').map(Number);
        this.world.flushVisibleEdit?.(cx,cz);
      }
    }
    this.onExplode(origin,radius);
  }

  private breakCrossBlock(id:number,x:number,y:number,z:number,px:number,pz:number):void{
    const crossed=BLOCK_BY_ID.get(id);
    if(crossed?.render==='cross'&&id!==B.cobweb){
      this.world.setBlock(x,y,z,0,{restoreWater:false});
      for(const drop of crossed.drops)if(Math.random()<=drop.chance)for(let n=0;n<drop.amount;n++)this.onDrop(drop.item,{x:px,y:y+.3,z:pz});
    }
  }

  private updateFalling(dt:number):void{
    if(!this.falling.length)return;
    // Process bottom-to-top so lower blocks in a falling column always land before upper blocks
    if(this.falling.length>1)this.falling.sort((a,b)=>a.position.y-b.position.y);
    const colTop=new Map<string,number>();

    for(let i=0;i<this.falling.length;i++){
      const f=this.falling[i],p=f.position,x=Math.floor(p.x),z=Math.floor(p.z);
      if(!this.world.isLoaded(x,z))continue;

      const sampleCell=this.world.getBlock(x,Math.floor(p.y+.25),z);
      const submerged=sampleCell===B.water;
      if(submerged&&!f.inWater){
        f.inWater=true;
        if(f.velocity<-2.0)this.onSplash({x:p.x,y:Math.floor(p.y+.25)+.94,z:p.z},-f.velocity);
        f.velocity*=.48;
      }else if(!submerged){
        f.inWater=false;
      }

      if(submerged){
        const drag=Math.exp(-3.2*dt);
        f.velocity=Math.max(-6.4,f.velocity*drag-9.8*dt);
        f.bubbleClock=(f.bubbleClock??0)+dt;
        if(f.bubbleClock>=.15){
          f.bubbleClock=0;
          this.onBubble({x:p.x+(Math.random()-.5)*.38,y:p.y+.55,z:p.z+(Math.random()-.5)*.38});
        }
      }else{
        f.velocity=Math.max(-26,f.velocity-24*dt);
      }

      const colKey=`${x},${z}`;
      const minAllowedY=colTop.get(colKey);
      let next=p.y+f.velocity*dt;
      if(minAllowedY!==undefined&&next<minAllowedY){
        next=minAllowedY;
        if(f.velocity<-6.4)f.velocity=-6.4;
      }

      let landed=false;
      for(let y=Math.floor(p.y-.001);y>=Math.floor(next-.001);y--){
        if(y<0){landed=true;break;}
        const id=this.world.getBlock(x,y,z);
        if(this.canFallInto(id)){
          this.breakCrossBlock(id,x,y,z,p.x,p.z);
          continue;
        }
        let at=y+1;
        while(at<H&&at<=Math.ceil(p.y)+2&&!this.canFallInto(this.world.getBlock(x,at,z))&&BLOCK_BY_ID.get(this.world.getBlock(x,at,z))?.falling)at++;
        if(at<H&&this.canFallInto(this.world.getBlock(x,at,z))){
          const existing=this.world.getBlock(x,at,z);
          if(existing)this.breakCrossBlock(existing,x,at,z,p.x,p.z);
          this.world.setBlock(x,at,z,f.id,{restoreWater:true});
          this.world.flushVisibleEdit?.(x,z);
          this.onLand(f.id,{x:p.x,y:at+.5,z:p.z});
        }else{
          this.onDrop(f.id,{x:p.x,y:p.y+.5,z:p.z});
        }
        landed=true;break;
      }
      if(landed){
        this.falling.splice(i,1);i--;
      }else{
        p.y=next;
        colTop.set(colKey,next+.98);
      }
    }
  }

  serialize():FallingBlock[]{return this.falling.map(f=>({id:f.id,position:{...f.position},velocity:f.velocity}));}
  restore(falling:FallingBlock[]):void{for(const f of falling)if(BLOCK_BY_ID.get(f.id)?.falling)this.falling.push({id:f.id,position:{...f.position},velocity:f.velocity});}
  serializeFire():{fires:FireState[];burning:BurningState[]}{return{fires:Array.from(this.fires.values(),s=>({...s,next:Math.max(0,s.next-this.clock)})),burning:Array.from(this.burning.values(),s=>({...s}))};}
  restoreFire(state?:{fires:FireState[];burning:BurningState[]}):void{for(const fire of state?.fires??[])this.fires.set(`${fire.x},${fire.y},${fire.z}`,{...fire,next:this.clock+Math.min(1,fire.next)});for(const burn of state?.burning??[])this.burning.set(`${burn.x},${burn.y},${burn.z}`,{...burn});}
  dispose():void{this.queue.clear();this.scans=[];this.falling.length=0;this.fires.clear();this.burning.clear();this.world.onChange=()=>{};this.world.onLoad=()=>{};}
}
