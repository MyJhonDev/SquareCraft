import { B,BLOCK_BY_ID } from '../blocks/registry';
import type { ContainerData } from '../containers/containers';
import type { Settings } from '../persistence/settings';
import type { Player } from '../player/player';
import type { Vec3 } from '../utils/math';
import { padIndex } from '../core/constants';
import { voxelRaycast } from '../world/raycast';
import type { FireState } from '../world/simulation';
import type { VoxelWorld } from '../world/world';
import { AudioRegistry,MusicManager,type SoundCategory } from './audio-registry';
import { mixLoopBed } from './loop-bed';

interface Voice{source:AudioBufferSourceNode;panner?:PannerNode;gain:GainNode;filter:BiquadFilterNode;event:string;baseGain:number;ended?:()=>void;}
interface AmbientRegion{key:string;event:string;position:Vec3;presence:number;}
export interface WorldAudioSources{fires?:Iterable<FireState>;containers?:Iterable<ContainerData>;}
export function regionPresence(count:number,distance:number):number{return Math.min(1,Math.sqrt(count)/5)*Math.max(0,1-distance/48);}
export function isCaveAudioZone(dimension:'overworld'|'nether',underRoof:boolean,cover:number,skylight:number):boolean{
  return dimension==='overworld'&&underRoof&&cover>=6&&skylight<=5;
}

export class SpatialAudio{
  readonly registry=new AudioRegistry();readonly available=this.registry.available;
  private context?:AudioContext;private master?:GainNode;private buses=new Map<SoundCategory,GainNode>();
  private buffers=new Map<string,Promise<AudioBuffer>>();private rainBedPromise?:Promise<AudioBuffer>;private voices=new Set<Voice>();private loops=new Map<string,Voice>();private loadingLoops=new Set<string>();private wantedLoops=new Set<string>();
  private regionClock=0;private stepDistance=0;private grounded=false;private wet=false;private sub=false;private swimClock=0;private caveClock=12;private thunderClock=35;private accentClock=18;private settings:Settings;
  private paused=true;
  private readonly music=new MusicManager();private musicVoice?:Voice;
  private lastWorld?:VoxelWorld;private readonly lastListener={x:0,y:0,z:0};
  constructor(settings:Settings){this.settings=settings;}
  async unlock():Promise<void>{
    if(!this.available)return;
    if(!this.context){
      const context=new AudioContext();this.context=context;this.master=context.createGain();this.master.connect(context.destination);
      for(const category of['music','ambient','weather','blocks','player','ui'] as SoundCategory[]){const gain=context.createGain();gain.connect(this.master);this.buses.set(category,gain);}this.configure(this.settings);
      // Only common, small events are warmed. Everything else remains lazy.
      for(const key of['ui.click','material.stone.step']){const url=this.registry.first(key);if(url)void this.buffer(url).catch(()=>{});}
    }
    await this.context.resume();
  }
  configure(settings:Settings):void{
    this.settings=settings;const t=this.context?.currentTime??0;this.master?.gain.setTargetAtTime(settings.volume,t,.08);
    const values:Record<SoundCategory,number>={music:settings.musicVolume,ambient:settings.ambientVolume,weather:settings.weatherVolume,blocks:settings.blocksVolume,player:settings.playerVolume,ui:settings.uiVolume};
    if(this.paused){values.music=0;values.ambient=0;values.weather=0;values.blocks=0;values.player=0;}
    for(const[category,gain]of this.buses)gain.gain.setTargetAtTime(values[category],t,.08);
  }
  /** Freeze world ambience while keeping short UI and container feedback audible. */
  setPaused(paused:boolean):void{if(this.paused===paused)return;this.paused=paused;this.configure(this.settings);}
  private buffer(url:string):Promise<AudioBuffer>{let promise=this.buffers.get(url);if(promise)return promise;promise=(async()=>{const response=await fetch(`${import.meta.env.BASE_URL}${url}`);if(!response.ok)throw new Error(`Áudio fornecido ausente: ${url}`);return this.context!.decodeAudioData(await response.arrayBuffer());})();this.buffers.set(url,promise);promise.catch(()=>this.buffers.delete(url));return promise;}
  private rainBed(context:AudioContext):Promise<AudioBuffer>{
    if(this.rainBedPromise)return this.rainBedPromise;const event=this.registry.event('rain.loop');
    this.rainBedPromise=(async()=>{if(!event?.files.length)throw new Error('Sons contínuos de chuva ausentes.');const decoded=await Promise.all(event.files.map(file=>this.buffer(file))),mixed=mixLoopBed(decoded.map(buffer=>({length:buffer.length,channels:Array.from({length:buffer.numberOfChannels},(_,channel)=>buffer.getChannelData(channel))})),Math.floor(context.sampleRate*.22)),result=context.createBuffer(mixed.length,mixed[0]?.length??1,context.sampleRate);for(let channel=0;channel<mixed.length;channel++)result.copyToChannel(new Float32Array(mixed[channel]),channel);return result;})();
    this.rainBedPromise.catch(()=>{this.rainBedPromise=undefined;});return this.rainBedPromise;
  }
  private async create(key:string,position:Vec3={x:0,y:0,z:0},volume=1,loopOverride?:boolean,ended?:()=>void,busOverride?:SoundCategory):Promise<Voice|undefined>{
    const context=this.context,event=this.registry.event(key),choice=key==='rain.loop'?undefined:this.registry.variation(key);if(!context||!event||(key!=='rain.loop'&&!choice)||this.voices.size>=32)return;const buffer=key==='rain.loop'?await this.rainBed(context):await this.buffer(choice!.url);if(!this.context||this.context!==context)return;
    const source=context.createBufferSource(),gain=context.createGain(),filter=context.createBiquadFilter();source.buffer=buffer;source.loop=loopOverride??event.loop;source.playbackRate.value=source.loop?1:.96+Math.random()*.08;filter.type='lowpass';filter.frequency.value=20000;gain.gain.value=event.gain*volume;
    let panner:PannerNode|undefined;if(event.spatial){panner=context.createPanner();panner.panningModel='HRTF';panner.distanceModel='inverse';panner.refDistance=event.referenceDistance;panner.maxDistance=event.maxDistance;panner.rolloffFactor=1.35;panner.positionX.value=position.x;panner.positionY.value=position.y;panner.positionZ.value=position.z;source.connect(panner).connect(filter);}else source.connect(filter);
    if(panner&&this.lastWorld){const p=this.lastListener,delta={x:position.x-p.x,y:position.y-p.y,z:position.z-p.z},length=Math.hypot(delta.x,delta.y,delta.z);if(length>2&&voxelRaycast(this.lastWorld,p,{x:delta.x/length,y:delta.y/length,z:delta.z/length},Math.min(length-.5,48)))filter.frequency.value=1800;}
    filter.connect(gain).connect(this.buses.get(busOverride??event.category)!);const voice={source,panner,gain,filter,event:key,baseGain:event.gain,ended};this.voices.add(voice);source.onended=()=>this.release(voice);source.start();return voice;
  }
  private release(v:Voice):void{if(!this.voices.delete(v))return;for(const[key,voice]of this.loops)if(voice===v)this.loops.delete(key);if(this.musicVoice===v)this.musicVoice=undefined;v.source.disconnect();v.panner?.disconnect();v.filter.disconnect();v.gain.disconnect();v.ended?.();}
  play(key:string,position?:Vec3,volume=1):void{void this.create(key,position,volume).catch(error=>console.warn('Áudio:',error));}
  playDuringPause(key:string,position?:Vec3,volume=1):void{void this.create(key,position,volume,undefined,undefined,'ui').catch(error=>console.warn('Áudio:',error));}
  ui(key:'click'|'open'|'close'):void{this.play(`ui.${key}`);}
  material(id:number,action:'steps'|'hit'|'place'|'break'|'land',position:Vec3,volume=1):void{const b=BLOCK_BY_ID.get(id),type=action==='steps'||action==='land'?b?.footstepSoundType:b?.soundMaterialType,key=this.registry.material(type??'',action);if(key)this.play(key,position,volume);}
  private regions(world:VoxelWorld,player:Player,rain:number,sources:WorldAudioSources):AmbientRegion[]{
    const p=player.position,regions:AmbientRegion[]=[];
    for(const[key,c]of world.chunks){const cx=c.cx*16+8,cz=c.cz*16+8;if(Math.hypot(cx-p.x,cz-p.z)>44)continue;const counts={water:0,lava:0},sums={water:{x:0,y:0,z:0},lava:{x:0,y:0,z:0}};
      for(let y=Math.max(1,Math.floor(p.y)-12);y<Math.min(112,Math.floor(p.y)+12);y+=3)for(let z=1;z<16;z+=4)for(let x=1;x<16;x+=4){const id=c.data[padIndex(x,y,z)],type=id===B.water?'water':id===B.lava?'lava':null;if(!type)continue;counts[type]++;sums[type].x+=c.cx*16+x+.5;sums[type].y+=y+.5;sums[type].z+=c.cz*16+z+.5;}
      for(const type of['water','lava']as const)if(counts[type]){const sum=sums[type],n=counts[type],position={x:sum.x/n,y:sum.y/n,z:sum.z/n},distance=Math.hypot(position.x-p.x,position.y-p.y,position.z-p.z);regions.push({key:`${type}:${key}`,event:`${type}.loop`,position,presence:regionPresence(n,distance)});}
    }
    const grouped=(event:string,values:Iterable<Vec3>)=>{const map=new Map<string,{n:number;x:number;y:number;z:number}>();for(const q of values){if(Math.hypot(q.x-p.x,q.z-p.z)>48)continue;const key=`${Math.floor(q.x/16)},${Math.floor(q.z/16)}`,g=map.get(key)??{n:0,x:0,y:0,z:0};g.n++;g.x+=q.x+.5;g.y+=q.y+.5;g.z+=q.z+.5;map.set(key,g);}for(const[key,g]of map){const position={x:g.x/g.n,y:g.y/g.n,z:g.z/g.n},distance=Math.hypot(position.x-p.x,position.y-p.y,position.z-p.z);regions.push({key:`${event}:${key}`,event,position,presence:regionPresence(g.n,distance)});}};
    grouped('fire.loop',Array.from(sources.fires??[],f=>({x:f.x,y:f.y,z:f.z})));
    grouped('portal.loop',Array.from(world.edits.values()).filter(e=>e[3]===B.netherPortal).map(([x,y,z])=>({x,y,z})));
    grouped('furnace.loop',Array.from(sources.containers??[]).filter(c=>c.active).map(c=>({x:c.x,y:c.y,z:c.z})));
    if(rain>.01)regions.push({key:'rain',event:'rain.loop',position:{...p},presence:rain});if(player.headSubmerged)regions.push({key:'underwater',event:'underwater.loop',position:{...p},presence:1});if(world.dimension==='nether')regions.push({key:'nether',event:'nether.loop',position:{...p},presence:1});
    return regions.sort((a,b)=>b.presence-a.presence).slice(0,9);
  }
  private syncLoops(regions:AmbientRegion[],underRoof:boolean):void{
    const context=this.context;if(!context)return;this.wantedLoops=new Set(regions.map(r=>r.key));for(const[key,v]of this.loops)if(!this.wantedLoops.has(key)){v.source.stop();this.loops.delete(key);}
    for(const r of regions){let v=this.loops.get(r.key);if(!v&&!this.loadingLoops.has(r.key)){this.loadingLoops.add(r.key);void this.create(r.event,r.position,r.presence,true).then(voice=>{this.loadingLoops.delete(r.key);if(!voice)return;if(!this.wantedLoops.has(r.key)){voice.source.stop();return;}this.loops.set(r.key,voice);}).catch(()=>this.loadingLoops.delete(r.key));continue;}if(!v)continue;if(v.panner){v.panner.positionX.value=r.position.x;v.panner.positionY.value=r.position.y;v.panner.positionZ.value=r.position.z;}const roof=r.event==='rain.loop'&&underRoof?.3:1;v.gain.gain.setTargetAtTime(v.baseGain*r.presence*roof,context.currentTime,.3);}
  }
  update(world:VoxelWorld|undefined,player:Player|undefined,dt:number,rain:number,viewPosition?:Vec3,forward?:Vec3,sources:WorldAudioSources={}):void{
    if(!this.context||!world||!player)return;const t=this.context.currentTime,p=viewPosition??player.eye,d=forward??player.direction,listener=this.context.listener;this.lastWorld=world;Object.assign(this.lastListener,p);listener.positionX.value=p.x;listener.positionY.value=p.y;listener.positionZ.value=p.z;listener.forwardX.value=d.x;listener.forwardY.value=d.y;listener.forwardZ.value=d.z;listener.upX.value=0;listener.upY.value=1;listener.upZ.value=0;
    const roofHeight=world.skyHeight(Math.floor(player.position.x),Math.floor(player.position.z)),underRoof=roofHeight>player.eye.y+1;
    const skylight=world.lightAt(Math.floor(player.position.x),Math.floor(player.eye.y),Math.floor(player.position.z)).sky;
    const caveZone=isCaveAudioZone(world.dimension,underRoof,roofHeight-player.eye.y,skylight);
    for(const v of this.voices){const environmental=!!v.panner||v.event==='rain.loop'||v.event==='underwater.loop'||v.event==='nether.loop';v.filter.frequency.setTargetAtTime(environmental?(player.headSubmerged?850:underRoof?4200:19000):20000,t,.15);}
    if(player.mode!=='spectator'&&player.grounded&&!player.bodyWet&&player.distanceWalked-this.stepDistance>(player.crouching?1.7:player.sprinting?1.8:1.5)){const floor=world.getBlock(Math.floor(player.position.x),Math.floor(player.position.y-.05),Math.floor(player.position.z));this.material(floor,'steps',player.position,player.crouching?.28:player.sprinting?.95:.62);this.stepDistance=player.distanceWalked;}
    if(player.grounded&&!this.grounded)this.material(world.getBlock(Math.floor(player.position.x),Math.floor(player.position.y-.05),Math.floor(player.position.z)),'land',player.position,.8);
    if(player.bodyWet!==this.wet)this.play(player.bodyWet?'water.enter':'water.exit',player.position);if(player.headSubmerged&&!this.sub)this.play('water.enter',player.eye,.55);this.grounded=player.grounded;this.wet=player.bodyWet;this.sub=player.headSubmerged;
    this.swimClock+=dt;if(player.bodyWet&&Math.hypot(player.velocity.x,player.velocity.y,player.velocity.z)>.8&&this.swimClock>1){this.play('water.swim',player.position,.5);this.swimClock=0;}
    this.regionClock+=dt;if(this.regionClock>=1){this.regionClock=0;this.syncLoops(this.regions(world,player,rain,sources),underRoof);}
    this.caveClock-=dt;if(caveZone&&this.caveClock<=0){this.play('cave.accent',{x:p.x+4,y:p.y,z:p.z-5});this.caveClock=22+Math.random()*45;}else if(!caveZone)this.caveClock=Math.max(this.caveClock,9);
    this.accentClock-=dt;if(world.dimension==='nether'&&this.accentClock<=0){this.play('nether.accent',{x:p.x-5,y:p.y+2,z:p.z+4});this.accentClock=18+Math.random()*38;}
    this.thunderClock-=dt;if(rain>.65&&!underRoof&&this.thunderClock<=0){this.play('weather.thunder',{x:p.x+(Math.random()-.5)*60,y:p.y+30,z:p.z+(Math.random()-.5)*60});this.thunderClock=22+Math.random()*55;}
    const musicKey=world.dimension==='nether'?'nether':player.creative?'creative':'overworld',event=this.music.tick(dt,musicKey);if(event&&!this.musicVoice&&this.settings.musicVolume>0){void this.create(event,p,1,false,()=>this.music.ended()).then(v=>{if(v)this.musicVoice=v;else this.music.failed();}).catch(()=>this.music.failed());}
    // Occlusion is only applied to actual spatial emitters; UI, weather beds and music stay centered.
    for(const v of this.voices)if(v.panner){const vp={x:v.panner.positionX.value,y:v.panner.positionY.value,z:v.panner.positionZ.value},delta={x:vp.x-p.x,y:vp.y-p.y,z:vp.z-p.z},length=Math.hypot(delta.x,delta.y,delta.z);if(length>2&&voxelRaycast(world,p,{x:delta.x/length,y:delta.y/length,z:delta.z/length},Math.min(length-.5,48)))v.filter.frequency.setTargetAtTime(1800,t,.2);}
  }
  suspend():void{void this.context?.suspend();}
  changeWorld():void{for(const v of this.loops.values())v.source.stop();this.loops.clear();this.loadingLoops.clear();this.wantedLoops.clear();this.lastWorld=undefined;this.regionClock=1;this.grounded=this.wet=this.sub=false;}
  reset():void{for(const v of[...this.voices])v.source.stop();this.loops.clear();this.loadingLoops.clear();this.wantedLoops.clear();this.musicVoice=undefined;this.music.reset();this.registry.pool.clear();this.stepDistance=0;this.grounded=this.wet=this.sub=false;this.regionClock=0;this.lastWorld=undefined;}
  dispose():void{this.reset();void this.context?.close();this.buffers.clear();this.rainBedPromise=undefined;}
}
