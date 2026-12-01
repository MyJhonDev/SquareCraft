import { B,BLOCK_BY_ID,armorSlotIndex,canHoldInOffhand,itemInfo } from '../blocks/registry';
import { INVENTORY_SIZE } from '../core/constants';
import { moveStack } from './stack-transfer';

export interface Stack { id:number;count:number;durability?:number }
export interface InventoryState { slots:(Stack|null)[];selected:number;cursor:Stack|null;offhand?:Stack|null;crafting?:(Stack|null)[];armor?:(Stack|null)[]; }
export class Inventory {
  slots:(Stack|null)[]=Array.from({length:INVENTORY_SIZE},()=>null);
  selected=0;cursor:Stack|null=null;revision=0;
  offhand:Stack|null=null;crafting:(Stack|null)[]=Array.from({length:9},()=>null);
  /** Helmet, chest, legs and boots. */
  armor:(Stack|null)[]=Array.from({length:4},()=>null);
  constructor(public creative=false){}
  getStack(index:number):Stack|null{return index<36?this.slots[index]:index===36?this.offhand:index<46?this.crafting[index-37]??null:this.armor[index-46]??null;}
  private putStack(index:number,stack:Stack|null):void{if(index<36)this.slots[index]=stack;else if(index===36)this.offhand=stack;else if(index<46)this.crafting[index-37]=stack;else this.armor[index-46]=stack;}
  swapOffhand():boolean{if(this.current&&!canHoldInOffhand(this.current.id))return false;const s=this.current;this.slots[this.selected]=this.offhand;this.offhand=s;this.revision++;return true;}
  get current():Stack|null{return this.slots[this.selected];}
  select(i:number):void{this.selected=((i%9)+9)%9;this.revision++;}
  add(id:number,count:number,durability?:number):number {
    if(count<=0)return 0;
    const info=itemInfo(id),max=info.stackSize,maxDur=info.tool?.durability??info.armor?.durability;
    for(const slot of this.slots)if(slot&&slot.id===id&&slot.count<max&&slot.durability===durability){const n=Math.min(count,max-slot.count);slot.count+=n;count-=n;if(!count){this.revision++;return 0;}}
    for(let i=0;i<this.slots.length&&count;i++)if(!this.slots[i]){const n=Math.min(count,max);this.slots[i]={id,count:n,...(maxDur!==undefined?{durability:durability??maxDur}:{})};count-=n;}
    this.revision++;return count;
  }
  count(id:number):number{return this.slots.reduce((n,s)=>n+(s?.id===id?s.count:0),0);}
  remove(id:number,count:number):boolean{
    if(this.count(id)<count)return false;
    for(let i=0;i<this.slots.length&&count;i++){const s=this.slots[i];if(s?.id===id){const n=Math.min(s.count,count);s.count-=n;count-=n;if(!s.count)this.slots[i]=null;}}
    this.revision++;return true;
  }
  consumeSelected():boolean{
    const s=this.current;if(!s)return false;if(this.creative)return true;
    s.count--;if(s.count<=0)this.slots[this.selected]=null;this.revision++;return true;
  }
  damageTool():void{
    const s=this.current;if(!s||s.durability===undefined||this.creative)return;
    s.durability--;if(s.durability<=0)this.slots[this.selected]=null;this.revision++;
  }
  armorPoints():number{
    let total=0;
    for(const piece of this.armor)if(piece)total+=itemInfo(piece.id).armor?.defense??0;
    return Math.min(20,total);
  }
  damageArmor(amount=1):void{
    if(this.creative||amount<=0)return;
    const loss=Math.max(1,Math.floor(amount));
    let changed=false;
    for(let i=0;i<4;i++){
      const piece=this.armor[i];if(!piece)continue;
      const maxDur=itemInfo(piece.id).armor?.durability;
      if(maxDur===undefined)continue;
      piece.durability=(piece.durability??maxDur)-loss;
      if(piece.durability<=0)this.armor[i]=null;
      changed=true;
    }
    if(changed)this.revision++;
  }
  hasShield():boolean{
    return this.offhand?.id===B.shield||this.current?.id===B.shield;
  }
  damageShield(amount=1):void{
    if(this.creative||amount<=0)return;
    const loss=Math.max(1,Math.floor(amount));
    if(this.offhand?.id===B.shield){
      this.offhand.durability=(this.offhand.durability??336)-loss;
      if(this.offhand.durability<=0)this.offhand=null;
      this.revision++;return;
    }
    if(this.current?.id===B.shield){
      this.current.durability=(this.current.durability??336)-loss;
      if(this.current.durability<=0)this.slots[this.selected]=null;
      this.revision++;
    }
  }
  equipSelectedArmor():boolean{
    const cur=this.current;if(!cur)return false;
    const slotIdx=armorSlotIndex(cur.id);
    if(slotIdx<0)return false;
    const existing=this.armor[slotIdx];
    this.armor[slotIdx]={...cur,count:1};
    if(existing){
      this.slots[this.selected]=existing;
    }else if(!this.creative){
      cur.count--;
      if(cur.count<=0)this.slots[this.selected]=null;
    }
    this.revision++;
    return true;
  }
  /** Left click carries/swaps a stack, right click splits or places one item. */
  click(index:number,right=false,quick=false):void{
    if(index<0||index>=50)return;
    const s=this.getStack(index);
    if(index===36&&this.cursor&&!canHoldInOffhand(this.cursor.id))return;
    if(index>=46&&index<50&&this.cursor&&armorSlotIndex(this.cursor.id)!==index-46)return;
    if(quick&&s&&!this.cursor){
      // Shift-clicking an armor piece in 0..35 equips it directly if that armor slot is empty!
      if(index<36){
        const aIdx=armorSlotIndex(s.id);
        if(aIdx>=0&&!this.armor[aIdx]){
          this.armor[aIdx]={...s,count:1};
          s.count--;
          if(!s.count)this.putStack(index,null);
          this.revision++;return;
        }
        if(s.id===B.shield&&!this.offhand){
          this.offhand={...s,count:1};
          s.count--;
          if(!s.count)this.putStack(index,null);
          this.revision++;return;
        }
      }
      const indices=index<9?Array.from({length:27},(_,i)=>i+9):index>=36?Array.from({length:36},(_,i)=>i):Array.from({length:9},(_,i)=>i);
      for(const i of indices){const to=this.slots[i];if(to&&to.id===s.id&&to.durability===s.durability){const n=Math.min(s.count,itemInfo(s.id).stackSize-to.count);to.count+=n;s.count-=n;}}
      for(const i of indices)if(!this.slots[i]&&s.count){this.slots[i]={...s};s.count=0;break;}
      if(!s.count)this.putStack(index,null);this.revision++;return;
    }
    const moved=moveStack(s,this.cursor,right);this.putStack(index,moved.slot);this.cursor=moved.cursor;
    this.revision++;
  }
  returnCursor():boolean{
    if(!this.cursor)return true;
    const remaining=this.add(this.cursor.id,this.cursor.count,this.cursor.durability);
    if(remaining)this.cursor.count=remaining;else this.cursor=null;this.revision++;return!this.cursor;
  }
  giveCreative(id:number):void{
    if(!this.creative||BLOCK_BY_ID.get(id)?.creativeVisible===false)return;
    const info=itemInfo(id),maxDur=info.tool?.durability??info.armor?.durability;
    this.slots[this.selected]={id,count:info.stackSize,...(maxDur!==undefined?{durability:maxDur}:{})};this.revision++;
  }
  starter():void{
    if(this.creative){for(const[id,count]of[[B.grass,64],[B.dirt,64],[B.stone,64],[B.oakLog,64],[B.oakPlanks,64],[B.oakDoor,3],[B.glass,64],[B.stoneBricks,64],[B.torch,64],[B.glowstone,64]])this.add(id,count);return;}
    // Survival starts from the land itself. Existing saves are loaded above and remain untouched.
  }
  load(state:InventoryState):void{
    this.slots=Array.from({length:INVENTORY_SIZE},(_,i)=>state.slots[i]?{...state.slots[i]!}:null);this.selected=state.selected??0;this.cursor=state.cursor?{...state.cursor}:null;this.revision++;
    this.offhand=state.offhand&&canHoldInOffhand(state.offhand.id)?{...state.offhand}:null;this.crafting=Array.from({length:9},(_,i)=>state.crafting?.[i]?{...state.crafting[i]!}:null);
    this.armor=Array.from({length:4},(_,i)=>state.armor?.[i]?{...state.armor[i]!}:null);
    if(this.creative)this.slots=this.slots.map(s=>s&&BLOCK_BY_ID.get(s.id)?.creativeVisible===false?null:s);
  }
  serialize():InventoryState{return{slots:this.slots.map(s=>s?{...s}:null),selected:this.selected,cursor:this.cursor?{...this.cursor}:null,offhand:this.offhand?{...this.offhand}:null,crafting:this.crafting.map(s=>s?{...s}:null),armor:this.armor.map(s=>s?{...s}:null)};}
}
