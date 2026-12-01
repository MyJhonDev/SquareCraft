export interface BlockUpdate {x:number;y:number;z:number;reason:string;priority:number;tick:number;key:string;}
/** Deduplicated scheduled min-heap. Neighbors are queued, never recursively evaluated. */
export class BlockUpdateQueue {
  private heap:BlockUpdate[]=[];private entries=new Map<string,BlockUpdate>();
  tick=0;processed=0;
  enqueue(x:number,y:number,z:number,reason='neighbor',delay=1,priority=0):void{
    const key=`${x},${y},${z}`,existing=this.entries.get(key),tick=this.tick+Math.max(1,delay);
    if(existing&&existing.tick<=tick&&existing.priority>=priority)return;
    if(this.entries.size>=60000&&!existing)return;
    const entry={x,y,z,reason,priority,tick,key};this.entries.set(key,entry);this.heap.push(entry);
    let i=this.heap.length-1;while(i){const parent=(i-1)>>1;if(!this.before(entry,this.heap[parent]))break;this.heap[i]=this.heap[parent];i=parent;}this.heap[i]=entry;
  }
  private before(a:BlockUpdate,b:BlockUpdate):boolean{return a.tick<b.tick||a.tick===b.tick&&a.priority>b.priority;}
  private pop():BlockUpdate{
    const result=this.heap[0],tail=this.heap.pop()!;if(this.heap.length){let i=0;while(i*2+1<this.heap.length){let child=i*2+1;if(child+1<this.heap.length&&this.before(this.heap[child+1],this.heap[child]))child++;if(!this.before(this.heap[child],tail))break;this.heap[i]=this.heap[child];i=child;}this.heap[i]=tail;}return result;
  }
  step(execute:(job:BlockUpdate)=>void,budget=96):number{
    this.tick++;let count=0,pops=0;
    while(this.heap.length&&this.heap[0].tick<=this.tick&&count<budget&&pops++<budget*8){const job=this.pop();if(this.entries.get(job.key)!==job)continue;this.entries.delete(job.key);execute(job);count++;}
    this.processed+=count;return count;
  }
  get size():number{return this.entries.size;}
  clear():void{this.heap=[];this.entries.clear();}
}
