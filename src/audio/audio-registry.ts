import catalog from '../content/audio.json';

export type SoundCategory='music'|'ambient'|'weather'|'blocks'|'player'|'ui';
export interface SoundEvent{files:string[];category:SoundCategory;gain:number;spatial:boolean;referenceDistance:number;maxDistance:number;loop:boolean;}
export interface MaterialSounds{steps:string;hit:string;place:string;break:string;land:string;}

/** Avoids immediate repetition while keeping every supplied variation eligible. */
export class SoundPool{
  private previous=new Map<string,number>();
  pick(key:string,files:readonly string[]):string|undefined{if(!files.length)return;let index=Math.floor(Math.random()*files.length),last=this.previous.get(key);if(files.length>1&&index===last)index=(index+1+Math.floor(Math.random()*(files.length-1)))%files.length;this.previous.set(key,index);return files[index];}
  clear():void{this.previous.clear();}
}
export class AudioRegistry{
  readonly events=catalog.events as Record<string,SoundEvent>;readonly materials=catalog.materials as Record<string,MaterialSounds>;readonly audit=catalog.audit;readonly pool=new SoundPool();
  get available():boolean{return Object.keys(this.events).length>0;}
  event(key:string):SoundEvent|undefined{return this.events[key];}
  material(type:string,action:keyof MaterialSounds):string|undefined{return this.materials[type]?.[action];}
  variation(key:string):{event:SoundEvent;url:string}|undefined{const event=this.event(key),url=event&&this.pool.pick(key,event.files);return event&&url?{event,url}:undefined;}
  first(key:string):string|undefined{return this.event(key)?.files[0];}
}
/** Schedules sparse music without loading a track before it is actually needed. */
export class MusicManager{
  private wait=8;private playing=false;private context='';
  tick(dt:number,context:'overworld'|'creative'|'nether'):string|null{if(context!==this.context){this.context=context;if(!this.playing)this.wait=Math.min(this.wait,5);}if(this.playing)return null;this.wait-=dt;if(this.wait>0)return null;this.playing=true;return`music.${context}`;}
  ended():void{this.playing=false;this.wait=150+Math.random()*270;}
  failed():void{this.playing=false;this.wait=30;}
  reset():void{this.playing=false;this.wait=8;this.context='';}
}
