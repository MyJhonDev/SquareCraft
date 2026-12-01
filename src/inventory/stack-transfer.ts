import { itemInfo } from '../blocks/registry';
import type { Stack } from './inventory';
export function moveStack(slot:Stack|null,cursor:Stack|null,right=false,accept=(s:Stack)=>!!s):{slot:Stack|null;cursor:Stack|null}{
  let s=slot?{...slot}:null,c=cursor?{...cursor}:null;
  if(c&&!accept(c))return{slot:s,cursor:c};
  if(!c&&s){const amount=right?Math.ceil(s.count/2):s.count;c={...s,count:amount};s.count-=amount;if(!s.count)s=null;}
  else if(c&&!s){s={...c,count:right?1:c.count};c.count-=s.count;if(!c.count)c=null;}
  else if(c&&s&&c.id===s.id&&c.durability===s.durability){const amount=Math.min(right?1:c.count,itemInfo(s.id).stackSize-s.count);s.count+=amount;c.count-=amount;if(!c.count)c=null;}
  else if(c&&s&&!right){const old=s;s=c;c=old;}
  return{slot:s,cursor:c};
}
export function mergeStack(slots:(Stack|null)[],stack:Stack,accept:(index:number,stack:Stack)=>boolean=()=>true):number{
  let count=stack.count;const max=itemInfo(stack.id).stackSize;
  for(let i=0;i<slots.length&&count;i++){const s=slots[i];if(accept(i,stack)&&s&&s.id===stack.id&&s.durability===stack.durability){const n=Math.min(count,max-s.count);s.count+=n;count-=n;}}
  for(let i=0;i<slots.length&&count;i++)if(!slots[i]&&accept(i,stack)){const n=Math.min(count,max);slots[i]={...stack,count:n};count-=n;}
  return count;
}
