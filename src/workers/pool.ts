import type { WorkerJob, WorkerResult } from '../world/types';

interface Task { job:WorkerJob; priority:number; resolve:(v:WorkerResult)=>void; reject:(e:Error)=>void; transfer:Transferable[] }
export const recommendedWorkerCount=(hardware:number,mobile:boolean):number=>Math.min(mobile?2:4,Math.max(1,(Number.isFinite(hardware)?hardware:4)-2));
export class WorkerPool {
  private readonly workers:{worker:Worker;task:Task|null}[]=[];
  private queue:Task[]=[];
  private nextId=1;
  constructor(count=recommendedWorkerCount(navigator.hardwareConcurrency||4,typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches)){
    for(let i=0;i<count;i++){
      const entry={worker:new Worker(new URL('./terrain.worker.ts',import.meta.url),{type:'module'}),task:null as Task|null};
      entry.worker.onmessage=(e:MessageEvent<WorkerResult>)=>{
        const task=entry.task;entry.task=null;
        if(task){if(e.data.error)task.reject(new Error(e.data.error));else task.resolve(e.data);}
        this.pump();
      };
      entry.worker.onerror=e=>{entry.task?.reject(new Error(e.message||'Erro no worker de terreno'));entry.task=null;this.pump();};
      this.workers.push(entry);
    }
  }
  run(job:Omit<Extract<WorkerJob,{type:'generate'}>,'id'>|Omit<Extract<WorkerJob,{type:'mesh'}>,'id'>,priority=0,transfer:Transferable[]=[]):Promise<WorkerResult>{
    return new Promise((resolve,reject)=>{
      const task:Task={job:{...job,id:this.nextId++} as WorkerJob,priority,resolve,reject,transfer};
      // Binary-insert by priority while preserving FIFO order for equal priorities.
      let lo=0,hi=this.queue.length;
      while(lo<hi){const mid=(lo+hi)>>>1;if(this.queue[mid].priority<=priority)lo=mid+1;else hi=mid;}
      this.queue.splice(lo,0,task);
      this.pump();
    });
  }
  private pump():void{
    for(const entry of this.workers)if(!entry.task&&this.queue.length){entry.task=this.queue.shift()!;entry.worker.postMessage(entry.task.job,entry.task.transfer);}
  }
  get pending():number{return this.queue.length+this.workers.filter(w=>w.task).length;}
  get pendingGenerations():number{
    let n=0;
    for(let i=0;i<this.queue.length;i++)if(this.queue[i].job.type==='generate')n++;
    for(let i=0;i<this.workers.length;i++)if(this.workers[i].task?.job.type==='generate')n++;
    return n;
  }
  get pendingMeshes():number{
    let n=0;
    for(let i=0;i<this.queue.length;i++)if(this.queue[i].job.type==='mesh')n++;
    for(let i=0;i<this.workers.length;i++)if(this.workers[i].task?.job.type==='mesh')n++;
    return n;
  }
  cancelQueuedGenerations():void{
    const keep:Task[]=[];
    for(const task of this.queue)if(task.job.type==='generate')task.reject(new Error('cancelled'));else keep.push(task);
    this.queue=keep;
  }
  cancelOutOfRange(centerX:number,centerZ:number,maxRadius:number):void{
    if(!this.queue.length)return;
    const limitSq=maxRadius*maxRadius;
    const keep:Task[]=[];
    for(const task of this.queue){
      if(task.job.type==='generate'){
        const dx=task.job.cx-centerX,dz=task.job.cz-centerZ;
        if(dx*dx+dz*dz>limitSq){task.reject(new Error('cancelled'));continue;}
      }
      keep.push(task);
    }
    this.queue=keep;
  }
  dispose():void{for(const w of this.workers){w.worker.terminate();w.task?.reject(new Error('cancelled'));}for(const t of this.queue)t.reject(new Error('cancelled'));this.queue=[];}
}
