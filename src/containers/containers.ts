import { B,BLOCK_BY_ID,itemInfo } from '../blocks/registry';
import systems from '../content/systems.json';
import type { Inventory,Stack } from '../inventory/inventory';
import { moveStack,mergeStack } from '../inventory/stack-transfer';
import type { VoxelWorld } from '../world/world';
import type { Dimension } from '../world/types';
import type { Chunk } from '../world/types';
import type { Vec3 } from '../utils/math';
import { hash3 } from '../utils/math';

export interface SmeltingRecipe{input:number;output:number;amount:number;cookTime:number;}
export const SMELTING=systems.smelting as SmeltingRecipe[];
const SMELT_BY_INPUT=new Map(SMELTING.map(r=>[r.input,r]));
export interface ContainerData{dimension:Dimension;x:number;y:number;z:number;kind:'chest'|'furnace';slots:(Stack|null)[];burn:number;fuelDuration:number;progress:number;recipeInput:number;active:boolean;}
export const containerKey=(d:Dimension,x:number,y:number,z:number)=>`${d}:${x},${y},${z}`;
export function smeltingRecipe(id:number):SmeltingRecipe|undefined{return SMELT_BY_INPUT.get(id);}
export function furnaceAccept(index:number,stack:Stack):boolean{return index===0?SMELT_BY_INPUT.has(stack.id):index===1?(itemInfo(stack.id).fuelTime??0)>0:false;}
/** Offline and unloaded machines pause. Only loaded, registered furnaces receive simulation time. */
export function stepFurnace(c:ContainerData,dt:number):boolean{
  const input=c.slots[0],recipe=input?SMELT_BY_INPUT.get(input.id):undefined,output=c.slots[2];
  const canCook=!!recipe&&(!output||output.id===recipe.output&&output.count+recipe.amount<=itemInfo(recipe.output).stackSize);
  if(c.recipeInput!==(recipe?.input??0)){c.progress=0;c.recipeInput=recipe?.input??0;}
  if(!canCook){c.progress=0;c.burn=Math.max(0,c.burn-dt);c.active=c.burn>0;return false;}
  if(c.burn<=0){const fuel=c.slots[1],info=fuel?itemInfo(fuel.id):undefined,duration=info?.fuelTime??0;if(duration>0){c.burn=duration;c.fuelDuration=duration;if(--fuel!.count===0)c.slots[1]=info?.fuelRemainder?{id:info.fuelRemainder,count:1}:null;}}
  const used=Math.min(dt,c.burn);c.burn=Math.max(0,c.burn-dt);c.active=c.burn>0;
  if(used<=0)return false;c.progress+=used;
  if(c.progress+1e-6>=recipe!.cookTime){c.progress-=recipe!.cookTime;if(--input!.count===0)c.slots[0]=null;if(output)output.count+=recipe!.amount;else c.slots[2]={id:recipe!.output,count:recipe!.amount};return true;}return false;
}
function populateGeneratedLoot(slots:(Stack|null)[],x:number,y:number,z:number,seed:number,blockId:number):void{
  const h=(salt:number)=>hash3(x+salt*13,y+salt*7,z-salt*11,seed^(salt*8941));
  const place=(stack:Stack,salt:number)=>{
    const start=Math.floor(h(salt)*slots.length);
    for(let i=0;i<slots.length;i++){
      const idx=(start+i)%slots.length;
      if(!slots[idx]){slots[idx]=stack;return;}
    }
    mergeStack(slots,stack);
  };
  if(blockId===B.barrel){
    // Barrels hold provisions, crops, planks, coal, and basic supplies.
    place({id:h(1)<.5?101:100,count:2+Math.floor(h(2)*5)},3);
    place({id:108,count:3+Math.floor(h(4)*7)},5);
    place({id:h(6)<.5?B.oakPlanks:B.sprucePlanks,count:4+Math.floor(h(7)*9)},8);
    if(h(9)>.35)place({id:103,count:2+Math.floor(h(10)*5)},11);
    if(h(12)>.55)place({id:106,count:1+Math.floor(h(13)*3)},14);
    if(h(15)>.65)place({id:B.torch,count:4+Math.floor(h(16)*6)},17);
    return;
  }
  // Chests hold richer adventurer/village/ruin treasure across randomized slots.
  place({id:h(1)<.55?101:100,count:2+Math.floor(h(2)*5)},3);
  place({id:103,count:3+Math.floor(h(4)*6)},5);
  place({id:B.torch,count:4+Math.floor(h(6)*8)},7);
  const metalRoll=h(8);
  if(metalRoll<.45)place({id:106,count:2+Math.floor(h(9)*4)},10);
  else if(metalRoll<.78)place({id:116,count:3+Math.floor(h(9)*5)},10);
  else place({id:131,count:2+Math.floor(h(9)*5)},10);

  if(h(11)>.32){
    const gearPool:[number,number][]=[[110,180],[122,180],[124,180],[111,350],[127,350],[117,90],[135,55]];
    const [toolId,dur]=gearPool[Math.floor(h(12)*gearPool.length)];
    place({id:toolId,count:1,durability:dur},13);
  }
  if(h(14)>.45)place({id:h(15)<.5?B.oakPlanks:102,count:4+Math.floor(h(16)*8)},17);
  if(h(18)>.58)place({id:h(19)<.5?B.obsidian:B.bookshelf,count:1+Math.floor(h(20)*3)},21);
  if(h(22)>.74)place({id:131,count:1+Math.floor(h(23)*4)},24);
  if(h(25)>.84)place({id:107,count:1+Math.floor(h(26)*2)},27);
}

export class ContainerSystem{
  readonly data=new Map<string,ContainerData>();revision=0;private furnaces=new Set<ContainerData>();private clock=0;
  onDrop:(stack:Stack,position:Vec3)=>void=()=>{};
  private readonly changed=(x:number,y:number,z:number,old:number,id:number)=>{
    const previous=BLOCK_BY_ID.get(old)?.container,current=BLOCK_BY_ID.get(id)?.container;
    if(previous&&previous!==current)this.remove(x,y,z);
    if(current)this.get(x,y,z);
  };
  private readonly loaded=(c:Chunk)=>{const points=c.mesh.containers??[];for(let i=0;i<points.length;i+=4)this.get(c.cx*16+points[i],points[i+1],c.cz*16+points[i+2]);};
  constructor(readonly world:VoxelWorld,saved:ContainerData[]=[]){
    for(const c of saved){const copy={...c,slots:c.slots.map(s=>s?{...s}:null)};this.data.set(containerKey(c.dimension,c.x,c.y,c.z),copy);if(c.kind==='furnace')this.furnaces.add(copy);}
    world.changeListeners.add(this.changed);
    world.loadListeners.add(this.loaded);for(const c of world.chunks.values())this.loaded(c);
  }
  get(x:number,y:number,z:number):ContainerData|undefined{
    const blockId=this.world.getBlock(x,y,z),kind=BLOCK_BY_ID.get(blockId)?.container;if(!kind)return;
    const key=containerKey(this.world.dimension,x,y,z);let c=this.data.get(key);
    if(!c){c={dimension:this.world.dimension,x,y,z,kind,slots:Array.from({length:kind==='chest'?27:3},()=>null),burn:0,fuelDuration:0,progress:0,recipeInput:0,active:false};
      // Generated treasure uses the position and seed. The emptied record is saved to prevent loot respawning.
      if(kind==='chest'&&!this.world.edits.has(`${x},${y},${z}`)){
        populateGeneratedLoot(c.slots,x,y,z,this.world.generator.seed,blockId);
      }
      this.data.set(key,c);if(kind==='furnace')this.furnaces.add(c);this.revision++;
    }return c;
  }
  remove(x:number,y:number,z:number):void{
    const key=containerKey(this.world.dimension,x,y,z),c=this.data.get(key);if(!c)return;this.data.delete(key);this.furnaces.delete(c);
    for(const stack of c.slots)if(stack)this.onDrop({...stack},{x:x+.5,y:y+.5,z:z+.5});c.slots.fill(null);this.revision++;
  }
  openChestPair(x:number,y:number,z:number):[ContainerData,ContainerData|undefined]|undefined{
    const base=this.get(x,y,z);if(!base)return undefined;
    if(base.kind!=='chest'||this.world.getBlock(x,y,z)!==B.chest)return[base,undefined];
    for(const[dx,dz]of[[-1,0],[1,0],[0,-1],[0,1]]as const){
      const nx=x+dx,nz=z+dz;
      if(this.world.getBlock(nx,y,nz)===B.chest){
        const other=this.get(nx,y,nz);
        if(other&&other.kind==='chest')return(nx<x||nz<z)?[other,base]:[base,other];
      }
    }
    return[base,undefined];
  }
  click(c:ContainerData,inv:Inventory,index:number,right=false,quick=false,partner?:ContainerData):void{
    const external=index>=100;
    const raw=external?index-100:index;
    const inPartner=external&&!!partner&&raw>=c.slots.length;
    const target=inPartner?partner!:c;
    const i=inPartner?raw-c.slots.length:raw;
    const slot=external?target.slots[i]:inv.getStack(i);
    if(i<0||external&&i>=target.slots.length)return;
    if(quick&&slot&&!inv.cursor){
      if(external){slot.count=mergeStack(inv.slots,slot);if(!slot.count)target.slots[i]=null;}
      else if(i<36){
        slot.count=mergeStack(c.slots,slot,c.kind==='furnace'?furnaceAccept:()=>true);
        if(slot.count>0&&partner&&partner.kind==='chest')slot.count=mergeStack(partner.slots,slot);
        if(!slot.count)inv.slots[i]=null;
      }
    }else if(external){const moved=moveStack(slot,inv.cursor,right,s=>target.kind==='chest'||furnaceAccept(i,s));target.slots[i]=moved.slot;inv.cursor=moved.cursor;}
    else{inv.click(index,right,false);}
    inv.revision++;this.revision++;
  }
  update(dt:number):void{
    this.clock+=dt;if(this.clock<.1)return;const step=Math.min(this.clock,.2);this.clock=0;
    for(const c of this.furnaces){if(c.dimension!==this.world.dimension||!this.world.isLoaded(c.x,c.z))continue;
      const id=this.world.getBlock(c.x,c.y,c.z);if(BLOCK_BY_ID.get(id)?.container!=='furnace')continue;
      const active=c.active;stepFurnace(c,step);if(active!==c.active)this.world.setBlock(c.x,c.y,c.z,c.active?B.furnaceLit:B.furnace,{restoreWater:false});this.revision++;
    }
  }
  serialize():ContainerData[]{return Array.from(this.data.values(),c=>({...c,slots:c.slots.map(s=>s?{...s}:null)}));}
  dispose():void{this.world.changeListeners.delete(this.changed);this.world.loadListeners.delete(this.loaded);this.furnaces.clear();}
}
