import * as THREE from 'three';
import { B,BLOCK_BY_ID,ITEMS,RECIPES,armorSlotIndex,itemInfo,isFluid } from '../blocks/registry';
import { prepareRecipe,recipeFitsGrid,takeCraftResult } from '../crafting/crafting';
import { Drops } from '../entities/drops';
import { ProjectileSystem } from '../entities/projectiles';
import { executeVillagerTrade,profileForVillager } from '../entities/villager-trades';
import { Inventory } from '../inventory/inventory';
import { boxesIntersect,blockBox,blockBoxes } from '../physics/collision';
import { waterSurfaceAt } from '../physics/water';
import { loadSettings,normalizeSettings,saveSettings,type Settings } from '../persistence/settings';
import { TextureOverrideStore } from '../persistence/texture-store';
import { PlayerSkinStore } from '../persistence/player-skin-store';
import { clearTextureOverrideURL,setTextureOverrideURL } from '../blocks/texture-overrides';
import { decodeTexturePNG } from '../rendering/texture-import';
import { loadPlayerSkinImage } from '../rendering/player-skin';
import { SaveStore,type Stats,type WorldSave,type DimensionSave } from '../persistence/store';
import { Input,type Action } from '../player/input';
import { Player } from '../player/player';
import { effectiveRenderDistance,GameRenderer,isMobileGPUDevice } from '../rendering/renderer';
import { GameUI,type Screen } from '../ui/ui';
import { TouchControls } from '../ui/touch-controls';
import { clamp,damp,type Vec3 } from '../utils/math';
import { VoxelWorld } from '../world/world';
import { voxelRaycast,type VoxelHit } from '../world/raycast';
import { BlockSimulation } from '../world/simulation';
import { Weather } from '../weather/weather';
import { createCommands } from '../chat/commands';
import { GAMEMODES,type GameMode } from '../player/gamemode';
import { CAMERA_LABELS } from '../player/perspective';
import { miningSeconds,resolveBlockDrops } from '../player/mining';
import { ContainerSystem,containerKey } from '../containers/containers';
import type { Dimension } from '../world/types';
import { SpatialAudio } from '../audio/spatial-audio';
import { NetherPortalSystem,playerTouchesPortal,type PortalFrame } from '../world/nether-portal';
import { DAY_LENGTH,EYE_HEIGHT,FIXED_STEP,REACH,SEA_LEVEL,WORLD_HEIGHT,chunkCoord } from './constants';
import { MobSystem } from '../entities/mobs';
import type { MobKind,MobState } from '../entities/mob-types';
import { locateNearestStructure,STRUCTURE_LABELS,structureSurfaceY } from '../terrain/structures';
import { MultiplayerClient } from '../multiplayer/client';
import type { NetworkPlayer,NetworkSnapshot } from '../multiplayer/protocol';

const PREVIEW_SEED='Fronteira 2026';
export const PREVIEW_RENDER_DISTANCE=2;
export const menuFrameRate=(mobile:boolean):number=>mobile?20:30;
export const gameplayFrameRate=(configured:number,mobile:boolean):number=>mobile?(configured===0?60:Math.min(configured,60)):configured;
export const simulationStep=(mobile:boolean):number=>mobile?1/60:FIXED_STEP;
export const frameLimitDue=(now:number,nextFrameAt:number):boolean=>nextFrameAt<=0||now>=nextFrameAt-.5;
export const opaqueMenu=(screen:Screen):boolean=>['boot','loading','settings','error'].includes(screen);
const initialStats=():Stats=>({broken:0,placed:0,crafted:0,distance:0,playSeconds:0});
export const shouldSimulateWorld=(screen:Screen,_inputActive:boolean,hasPlayer:boolean):boolean=>screen==='playing'&&hasPlayer;
export class Game {
  readonly ui:GameUI;
  readonly input:Input;
  readonly store=new SaveStore();
  readonly textureStore=new TextureOverrideStore();
  readonly playerSkinStore=new PlayerSkinStore();
  readonly view:GameRenderer;
  private readonly textureOverrideKeys=new Set<string>();
  private playerSkinApplied=false;
  readonly touch:TouchControls;
  settings=loadSettings();
  world?:VoxelWorld;player?:Player;inventory?:Inventory;drops?:Drops;
  mobs?:MobSystem;
  readonly projectiles:ProjectileSystem;
  simulation?:BlockSimulation;weather?:Weather;readonly commands=createCommands();
  containers?:ContainerSystem;private containerStamp='';
  private portal?:NetherPortalSystem;private portalCharge=0;private portalCooldown=0;private portalTravelling=false;
  private dimensionStates:Partial<Record<Dimension,DimensionSave>>={};
  readonly audio=new SpatialAudio(this.settings);
  meta?:Pick<WorldSave,'id'|'name'|'seed'|'mode'|'createdAt'>;
  spawn:Vec3={x:0,y:50,z:0};stats=initialStats();dayTime=.36;
  hit:VoxelHit|null=null;miningProgress=0;
  bowPull=0;private bowDrawing=false;shieldBlocking=false;
  private attackClock=0;
  private hitSoundClock=0;
  private underwaterBubbleClock=0;
  private miningKey='';private elapsed=0;private simulationElapsed=0;private previousFrame=0;private nextFrameAt=0;private accumulator=0;
  private streamingClock=0;private autosaveClock=0;private hudClock=0;private renderedAt=0;
  private debugEnabled=false;private debugClock=0;private fps=60;private frameMs=16;
  private previewCenter=new THREE.Vector3();private readonly cameraForward=new THREE.Vector3();private settingsReturn:Screen='title';private helpReturn:Screen='title';
  private saveQueue:Promise<void>=Promise.resolve();private lastEdit=0;private saveDirty=false;private starting=false;
  private noticeAt=0;private contextLost=false;
  private readonly mobileGPU=isMobileGPUDevice();
  private networkClock=0;private authorityClock=0;private networkLeader=false;private networkPlayers:NetworkPlayer[]=[];private networkSnapshot?:NetworkSnapshot;private applyingNetworkEdit=false;private applyingNetworkTravel=false;
  private readonly networkChange=(x:number,y:number,z:number,_old:number,id:number)=>{if(this.multiplayer&&!this.applyingNetworkEdit&&this.world)this.multiplayer.block(this.world.dimension,x,y,z,id);};
  multiplayer?:MultiplayerClient;
  constructor(canvas:HTMLCanvasElement,root:HTMLElement,multiplayer?:MultiplayerClient){
    this.multiplayer=multiplayer;
    this.input=new Input(canvas,this.settings);
    this.ui=new GameUI(root,{
      play:id=>void this.play(id),multiplayer:()=>this.ui.show('multiplayer'),multiplayerJoin:client=>this.joinMultiplayer(client),create:(name,seed,mode)=>void this.create(name,seed,mode),resume:()=>void this.resume(),
      save:()=>void this.save(true),quit:()=>void this.quit(),respawn:()=>void this.respawn(),
      openSettings:()=>this.openSettings(),settings:s=>this.applySettings(s),previewWater:w=>this.view?.materials?.applyWaterSettings(w),
      textureOverrideKeys:()=>this.textureOverrideKeys,importTexture:(key,file)=>this.importTexture(key,file),restoreTexture:key=>this.restoreTexture(key),
      playerSkinApplied:()=>this.playerSkinApplied,importPlayerSkin:file=>this.importPlayerSkin(file),restorePlayerSkin:()=>this.restorePlayerSkin(),
      back:()=>this.back(),help:()=>this.help(),
      inventoryClick:(i,r,q)=>{if(this.ui.screen==='container'&&this.ui.container&&this.inventory){this.containers?.click(this.ui.container,this.inventory,i,r,q,this.ui.partnerContainer);if(this.multiplayer){this.multiplayer.container(this.ui.container);if(this.ui.partnerContainer)this.multiplayer.container(this.ui.partnerContainer);}}else this.inventory?.click(i,r,q);this.ui.refreshInventory();this.saveDirty=true;},
      inventoryMutated:()=>{if(this.ui.screen==='container'&&this.ui.container&&this.multiplayer){this.multiplayer.container(this.ui.container);if(this.ui.partnerContainer)this.multiplayer.container(this.ui.partnerContainer);}this.ui.refreshInventory();this.saveDirty=true;},
      craft:(key,many)=>this.craft(key,many),creative:id=>{this.inventory?.giveCreative(id);this.ui.refreshInventory();},select:i=>this.inventory?.select(i),
      trade:tradeId=>this.executeTrade(tradeId),
      dropCursor:()=>this.dropCursor(),deleteWorld:id=>void this.deleteWorld(id),exportWorld:()=>this.exportWorld(),
      screen:screen=>{const playing=screen==='playing';this.input.setPlaying(playing);if(!playing)this.touch?.clear();this.audio.setPaused(!playing);this.touch?.updateVisibility();},
      captureBinding:(device,axisOnly,callback)=>this.input.beginCapture(device,axisOnly,callback),
      cancelCapture:()=>this.input.cancelCapture(),clearCapture:()=>this.input.clearCapture(),
      chat:line=>this.chat(line),closeChat:()=>void this.resume(),craftResult:many=>this.craftResult(many),
    });
    this.ui.configure(this.settings);this.ui.setDevice(this.input.device);this.ui.show('boot');
    this.touch=new TouchControls(root,this.input,this.settings);
    this.view=new GameRenderer(canvas,this.settings);
    this.projectiles=new ProjectileSystem(this.view.scene);
    this.projectiles.onHitMob=(mobId,dmg,origin)=>{
      if(this.multiplayer)this.multiplayer.mobDamage(mobId,dmg,origin);
      else this.mobs?.damage(mobId,dmg,origin);
      if(this.audio.available)this.audio.play?.('arrow.hit',origin,.45);
    };
    this.projectiles.onHitPlayer=(dmg,origin)=>this.applyCombatDamage(dmg,origin,'arrow');
    this.projectiles.onStickBlock=pos=>{if(this.audio.available)this.audio.play?.('arrow.hit',pos,.35);};
    this.projectiles.onPickupArrow=()=>{if(!this.inventory)return false;const left=this.inventory.add(B.arrow,1);if(left===0){this.saveDirty=true;return true;}return false;};
    this.view.viewmodel.onError=error=>this.fail(error);
    this.input.onLook=(dx,dy)=>this.player?.look(dx,dy,1);
    this.input.onSelect=i=>this.inventory?.select(i);this.input.onScroll=delta=>this.inventory?.select((this.inventory.selected??0)+delta);
    this.input.onPlace=()=>this.place();this.input.onAction=a=>this.action(a);
    this.input.onNavigate=action=>this.ui.navigate(action);
    this.input.onDevice=device=>{this.ui.setDevice(device);this.touch.updateVisibility();};
    this.input.onGamepadStatus=status=>this.ui.setPadStatus(status);
    if(multiplayer)this.connectMultiplayer(multiplayer);
    root.addEventListener('pointerdown',event=>{const target=event.target as HTMLElement;if(!target.closest('button, summary, select, input[type="checkbox"]'))return;void this.audio.unlock().then(()=>this.audio.ui('click')).catch(()=>{});},{capture:true});
    this.input.onLock=locked=>{
      // Pointer Lock may be revoked by the browser without an Escape press.
      // Stop the current interaction, but do not manufacture a pause command.
      if(!locked&&this.input.device==='keyboard'&&this.ui.screen==='playing'&&this.player){this.miningProgress=0;this.miningKey='';this.accumulator=0;this.view.target(null,0);}
      if(locked&&this.player&&!this.starting&&this.input.playing){this.ui.show('playing');this.accumulator=0;}
    };
    canvas.addEventListener('webglcontextlost',e=>{e.preventDefault();this.contextLost=true;this.input.unlock();this.ui.toast('A conexão com a placa gráfica foi interrompida. Recuperando…');void this.save(false);});
    canvas.addEventListener('webglcontextrestored',()=>{this.contextLost=false;this.view.configure(this.settings);this.ui.show(this.player?'pause':'title');this.ui.toast('Gráficos recuperados. Você pode continuar.');});
    document.addEventListener('visibilitychange',()=>{if(document.hidden){if(this.player&&this.ui.screen==='playing')this.pause();this.audio.suspend();void this.save(false);}});
    window.addEventListener('pagehide',()=>{void this.save(false);});
    window.addEventListener('error',event=>console.error('Fronteira:',event.message));
    window.addEventListener('unhandledrejection',event=>console.error('Fronteira:',event.reason));
  }
  async boot():Promise<void>{
    try{
      await Promise.all([this.ui.loadAssets(),this.projectiles.load(),this.view.load(p=>this.ui.progress(p*.45,'Carregando texturas','Usando exclusivamente os arquivos do seu pacote.'))]);
      await this.loadTextureOverrides();
      await this.loadPlayerSkin();
      this.view.setInterfaceMode(true);
      if(this.multiplayer){await this.startMultiplayer();this.previousFrame=performance.now();requestAnimationFrame(t=>this.frame(t));return;}
      this.ui.worlds=await this.store.list();
      await this.preparePreview();this.ui.show('title');
      this.previousFrame=performance.now();requestAnimationFrame(t=>this.frame(t));
    }catch(error){this.fail(error);}
  }
  private async loadTextureOverrides():Promise<void>{
    try{
      for(const override of await this.textureStore.list()){
        try{
          if(!this.view.materials.canOverrideTexture(override.key))throw new Error('Textura não compatível.');
          const pixels=await decodeTexturePNG(override.blob);
          this.view.materials.applyTexturePixels(override.key,pixels);
          setTextureOverrideURL(override.key,override.blob);this.textureOverrideKeys.add(override.key);
        }catch(error){console.warn(`PNG personalizado ignorado (${override.key}):`,error);}
      }
    }catch(error){console.warn('Texturas personalizadas:',error);}
  }
  private async loadPlayerSkin():Promise<void>{
    try{
      const blob=await this.playerSkinStore.get();if(!blob)return;
      const image=await loadPlayerSkinImage(blob);
      this.view.avatar.applySkinImage(image);this.ui.avatarPreview.applySkinImage(image);this.playerSkinApplied=true;
    }catch(error){console.warn('Skin personalizada ignorada:',error);}
  }
  private async importPlayerSkin(file:File):Promise<void>{
    const image=await loadPlayerSkinImage(file);
    await this.playerSkinStore.put(file);
    try{
      this.view.avatar.applySkinImage(image);this.ui.avatarPreview.applySkinImage(image);this.playerSkinApplied=true;
    }catch(error){
      this.view.avatar.restoreDefaultSkin();this.ui.avatarPreview.restoreDefaultSkin();
      this.playerSkinApplied=false;await this.playerSkinStore.delete();throw error;
    }
  }
  private async restorePlayerSkin():Promise<void>{
    await this.playerSkinStore.delete();this.view.avatar.restoreDefaultSkin();this.ui.avatarPreview.restoreDefaultSkin();this.playerSkinApplied=false;
  }
  private async importTexture(key:string,file:File):Promise<void>{
    if(!this.view.materials.canOverrideTexture(key))throw new Error('Escolha uma textura estática de bloco compatível.');
    const pixels=await decodeTexturePNG(file);
    await this.textureStore.put(key,file);
    try{
      this.view.materials.applyTexturePixels(key,pixels);setTextureOverrideURL(key,file);this.textureOverrideKeys.add(key);this.ui.refreshTextureIcons();
    }catch(error){await this.textureStore.delete(key);throw error;}
  }
  private async restoreTexture(key:string):Promise<void>{
    if(!this.view.materials.canOverrideTexture(key))throw new Error('Essa textura não pode ser restaurada.');
    await this.textureStore.delete(key);this.view.materials.restoreTexture(key);clearTextureOverrideURL(key);this.textureOverrideKeys.delete(key);this.ui.refreshTextureIcons();
  }
  private connectMultiplayer(client:MultiplayerClient):void{
    client.onStatus=(status,message)=>{const indicator=this.ui.root.querySelector<HTMLElement>('#multiplayer-status');if(indicator){indicator.textContent=status==='connected'?`Online · ${client.latency||'--'} ms`:message;indicator.hidden=false;}};
    client.onSnapshot=snapshot=>{
      this.networkSnapshot=snapshot;this.networkPlayers=snapshot.players;this.dayTime=snapshot.time;
      if(this.weather)Object.assign(this.weather.state,snapshot.weather);
      if(!client.leader)this.mobs?.synchronize(snapshot.mobs);
    };
    client.onBlock=edit=>{
      if(!this.world)return;
      if(edit.dimension!==this.world.dimension){const state=this.dimensionStates[edit.dimension],edits=state?.edits??[],index=edits.findIndex(([x,y,z])=>x===edit.x&&y===edit.y&&z===edit.z),value:[number,number,number,number]=[edit.x,edit.y,edit.z,edit.id];if(index>=0)edits[index]=value;else edits.push(value);if(state)state.edits=edits;else this.dimensionStates[edit.dimension]={edits,displacedWater:[],fluids:[],supports:[],falling:[],drops:[],mobs:[],defeatedMobs:[],spawn:this.world.generator.findSpawn(),generationVersion:this.world.generationVersion};return;}
      this.applyingNetworkEdit=true;try{this.world.applyAuthoritativeEdit(edit.x,edit.y,edit.z,edit.id);}finally{this.applyingNetworkEdit=false;}
    };
    client.onContainer=container=>{const current=this.containers?.data.get(containerKey(container.dimension,container.x,container.y,container.z));if(current)Object.assign(current,structuredClone(container));else this.containers?.data.set(containerKey(container.dimension,container.x,container.y,container.z),structuredClone(container));if(this.ui.container&&containerKey(this.ui.container.dimension,this.ui.container.x,this.ui.container.y,this.ui.container.z)===containerKey(container.dimension,container.x,container.y,container.z)){this.ui.container=this.containers?.data.get(containerKey(container.dimension,container.x,container.y,container.z));this.ui.refreshInventory();}};
    client.onMobDamage=(id,amount,source)=>{this.mobs?.damage(id,amount,source);};
    client.onChat=message=>{if(message.type==='CHAT')this.ui.chat.add(message.text,false,message.name);else this.ui.chat.add(message.message,true);};
    client.onTeleport=message=>void this.applyNetworkTeleport(message.position,message.dimension,message.reason,message.mobs,message.defeatedMobs);
    client.onGamemode=mode=>this.setGamemode(mode);
    client.onFatal=message=>{this.networkPlayers=[];this.networkSnapshot=undefined;this.view.remotePlayers.clear();this.input.unlock();this.ui.toast(message);this.ui.chat.add(message,true);};
  }
  private async joinMultiplayer(client:MultiplayerClient):Promise<void>{this.multiplayer=client;this.connectMultiplayer(client);await this.startMultiplayer();}
  private async startMultiplayer():Promise<void>{
    const welcome=this.multiplayer?.welcome;if(!welcome)throw new Error('A conexão multiplayer não foi concluída.');
    const dimension=welcome.player.dimension,editsFor=(target:Dimension)=>welcome.world.edits.filter(edit=>edit[0]===target).map(([,x,y,z,id])=>[x,y,z,id]as[number,number,number,number]);
    const stateFor=(target:Dimension):DimensionSave=>({edits:editsFor(target),displacedWater:[],fluids:[],supports:[],falling:[],fire:{fires:[],burning:[]},drops:[],mobs:welcome.world.mobs,defeatedMobs:welcome.world.defeatedMobs,player:target===dimension?welcome.player:undefined,spawn:target===dimension?welcome.player.position:undefined,generationVersion:welcome.world.generationVersion});
    const meta={id:`multiplayer:${welcome.id}`,name:welcome.server.name,seed:welcome.world.seed,mode:welcome.player.mode,createdAt:Date.now()};
    const save:WorldSave={version:2,saveVersion:4,...meta,updatedAt:Date.now(),player:welcome.player,spawn:{...welcome.player.position},inventory:welcome.player.inventory,edits:editsFor(dimension),displacedWater:[],fluids:[],supports:[],falling:[],fire:{fires:[],burning:[]},containers:welcome.world.containers,dimension,dimensions:{overworld:stateFor('overworld'),nether:stateFor('nether')},weather:welcome.world.weather,generationVersion:welcome.world.generationVersion,drops:[],mobs:welcome.world.mobs,defeatedMobs:welcome.world.defeatedMobs,time:welcome.world.time,settings:structuredClone(this.settings),stats:initialStats()};
    this.ui.networked=true;this.ui.chat.setMultiplayer(true);await this.start(meta,save);this.ui.chat.clear();this.ui.chat.add(welcome.server.message,true);this.ui.chat.add(`Conectado como ${welcome.player.name}.`,true);
    const status=document.createElement('div');status.id='multiplayer-status';status.setAttribute('aria-live','polite');status.textContent='Online · -- ms';this.ui.root.append(status);document.body.classList.remove('multiplayer-entry');(this.view.canvas as HTMLCanvasElement).hidden=false;
  }
  private connectWorld(world:VoxelWorld):void{
    world.onMesh=(key,cx,cz,data,immediate)=>this.view.scheduleChunk?this.view.scheduleChunk(key,cx,cz,data,immediate):this.view.setChunk(key,cx,cz,data);
    world.onUnload=key=>this.view.removeChunk(key);
    world.onError=error=>this.fail(error);
    if(this.multiplayer)world.changeListeners.add(this.networkChange);
  }
  private connectPortal(world:VoxelWorld):void{
    this.portal?.dispose();this.portal=new NetherPortalSystem(world);this.portal.onDeactivate=position=>{this.portalCharge=0;this.audio.playDuringPause('portal.travel',position,.35);this.saveDirty=true;};
  }
  private connectMobs(world:VoxelWorld,entities:MobState[]=[],defeated:string[]=[]):void{
    this.mobs?.dispose();if(!this.view.mobs){this.mobs=undefined;return;}this.mobs=new MobSystem(world,this.view.mobs,{entities,defeated});
    this.mobs.onStep=(block,position)=>{if(this.audio.available)this.audio.material(block,'steps',position,.18);};
    this.mobs.onDeath=(kind,position,state)=>this.mobDrops(kind,position,state);
    this.mobs.onDropItem=(itemId,position)=>this.drops?.add(itemId,1,position);
    this.mobs.onHurtPlayer=(amount,source)=>void this.applyCombatDamage(amount,source,'melee');
    this.mobs.onCreeperHiss=position=>{if(this.audio.available)this.audio.play?.('tnt.fuse',position,.75);};
    this.mobs.onCreeperExplode=(position,radius)=>{this.simulation?.explode(position,radius);};
    this.mobs.onSkeletonShoot=(origin,velocity)=>{
      this.projectiles?.spawn(origin,velocity,'mob',4);
      if(this.audio.available)this.audio.play?.('bow.shoot',origin,.55);
    };
  }
  private connectSimulation(world:VoxelWorld,dimension:Dimension,falling?:WorldSave['falling'],fire?:WorldSave['fire']):void{
    this.simulation=new BlockSimulation(world,{scanLoaded:!this.multiplayer});
    this.simulation.onDrop=(id,p)=>this.drops?.add(id,1,p);
    this.simulation.onSplash=(p,speed)=>{
      const surf=waterSurfaceAt(world,p.x,p.y-.2,p.z)??p.y;
      this.view.waterParticles?.splash(p,surf);
      this.view.materials?.addWaterRipple?.(p.x,p.z,Math.min(1.4,.45+speed*.07));
      if(this.audio.available)this.audio.play?.('water.enter',p,Math.min(.55,.18+speed*.025));
    };
    this.simulation.onBubble=p=>{
      const surf=waterSurfaceAt(world,p.x,p.y,p.z);
      if(surf!==null)this.view.waterParticles?.bubble(p,surf);
    };
    this.simulation.onLand=(id,p)=>{if(this.audio.available)this.audio.material?.(id,'land',p,.32);};
    this.simulation.onFizz=p=>{
      this.view.worldParticles?.spawnFizz(p);
      if(this.audio.available)this.audio.play?.('lava.fizz',p,.5);
    };
    this.simulation.onExplode=(origin,radius)=>{
      this.view.worldParticles?.spawnExplosion(origin,radius);
      if(this.audio.available)this.audio.play?.('explosion',origin,.9);
      this.mobs?.damageExplosion(origin,radius,28);
      if(this.player&&this.player.rules.damage){
        const d=Math.hypot(this.player.position.x-origin.x,this.player.position.y+.9-origin.y,this.player.position.z-origin.z);
        if(d<radius*1.9){
          const factor=Math.max(0,1-d/(radius*1.9));
          this.applyCombatDamage(Math.max(1,Math.round(22*factor*factor)),origin,'explosion');
          const kLen=Math.max(.001,Math.hypot(this.player.position.x-origin.x,this.player.position.z-origin.z));
          this.player.velocity.x+=(this.player.position.x-origin.x)/kLen*6*factor;
          this.player.velocity.z+=(this.player.position.z-origin.z)/kLen*6*factor;
          this.player.velocity.y=Math.max(this.player.velocity.y,4.5*factor);
        }
      }
      this.saveDirty=true;
    };
    this.simulation.restore(falling??[]);
    this.simulation.restoreFire(fire);
    this.simulation.rain=()=>dimension==='overworld'?this.weather?.state.intensity??0:0;
  }
  applyCombatDamage(rawAmount:number,source:Vec3,kind:'melee'|'arrow'|'explosion'):boolean{
    if(!this.player||!this.inventory||!this.player.rules.damage||rawAmount<=0)return false;
    if(this.shieldBlocking&&this.inventory.hasShield()){
      const toSrcX=source.x-this.player.position.x,toSrcZ=source.z-this.player.position.z;
      const len=Math.hypot(toSrcX,toSrcZ);
      const facingDot=len<1e-4?1:(this.player.direction.x*toSrcX+this.player.direction.z*toSrcZ)/len;
      if(facingDot>-0.2){
        this.inventory.damageShield(Math.max(1,Math.ceil(rawAmount*.6)));
        if(this.audio.available)this.audio.play?.('shield.block',this.player.position,.7);
        if(kind==='explosion'){
          const leak=Math.floor(rawAmount*.15);
          if(leak>0)this.player.damage(leak);
        }
        this.saveDirty=true;
        return true;
      }
    }
    const armorPts=this.inventory.armorPoints();
    const multiplier=1-Math.min(.8,armorPts*.04);
    const reduced=Math.max(1,Math.round(rawAmount*multiplier));
    if(armorPts>0)this.inventory.damageArmor(Math.max(1,Math.ceil(rawAmount*.25)));
    this.player.damage(reduced);
    this.saveDirty=true;
    return false;
  }
  private executeTrade(tradeId:string):void{
    if(!this.inventory)return;
    const profile=profileForVillager(this.ui.villagerKey??'villager');
    const trade=profile.trades.find(t=>t.id===tradeId);
    if(!trade)return;
    if(executeVillagerTrade(this.inventory,trade)){
      if(this.audio.available)this.audio.playDuringPause?.('villager.trade',this.player?.position??{x:0,y:0,z:0},.6);
      this.ui.refreshInventory();
      this.saveDirty=true;
    }else{
      this.notice('Itens insuficientes ou inventário cheio.');
    }
  }
  private mobDrops(kind:MobKind,position:Vec3,state?:MobState):void{
    const give=(id:number,count:number)=>{if(id&&count>0)this.drops?.add(id,count,position);};
    if(kind==='sheep'){give(B.rawMutton,1+Math.floor(Math.random()*2));if(!state?.sheared)give(B.whiteWool,1);}
    else if(kind==='cow'){give(B.rawBeef,1+Math.floor(Math.random()*3));give(B.leather,Math.floor(Math.random()*3));}
    else if(kind==='pig'){give(B.rawPorkchop,1+Math.floor(Math.random()*3));}
    else if(kind==='chicken'){give(B.rawChicken,1);give(B.feather,Math.floor(Math.random()*3));}
    else if(kind==='creeper'){give(B.gunpowder,1+Math.floor(Math.random()*2));}
    else if(kind==='skeleton'){give(B.bone,Math.floor(Math.random()*3));give(B.arrow,Math.floor(Math.random()*3));}
    else if(kind==='cod'){give(B.rawCod,1);}
    else if(kind==='squid'){give(B.inkSac,1+Math.floor(Math.random()*3));}
    else if(kind==='zombie'){give(B.rottenFlesh,Math.floor(Math.random()*3));}
    this.saveDirty=true;
  }
  private async preparePreview():Promise<void>{
    this.portal?.dispose();this.portal=undefined;this.mobs?.dispose();this.mobs=undefined;this.world?.dispose();this.drops?.dispose();this.view.clearWorld();
    const world=new VoxelWorld(PREVIEW_SEED,[],[],[],5);this.world=world;this.connectWorld(world);
    const center=world.generator.findSpawn();this.previewCenter.set(center.x,center.y,center.z);
    world.onInitialProgress=(done,total)=>this.ui.progress(.45+done/total*.55,'Preparando o horizonte',`${done} de ${total} regiões prontas`);
    await world.prepare(center,PREVIEW_RENDER_DISTANCE);
    this.view.camera.position.set(center.x+25,center.y+17,center.z+26);this.view.camera.lookAt(center.x-9,center.y+1,center.z-18);
    this.view.update(0,.36,0);this.view.render();
  }
  private async create(name:string,seed:string,mode:'survival'|'creative'):Promise<void>{
    if(this.starting)return;
    const actualSeed=seed||`${Date.now().toString(36)}-${Math.floor(Math.random()*9999)}`;
    await this.start({id:crypto.randomUUID(),name:name||'Minha fronteira',seed:actualSeed,mode,createdAt:Date.now()});
  }
  private async play(id?:string):Promise<void>{
    if(this.starting)return;
    if(id){try{const save=await this.store.read(id);if(!save)throw new Error('Esse mundo não foi encontrado no armazenamento local.');await this.start(save,save);}catch(e){this.fail(e);}}
    else await this.start({id:crypto.randomUUID(),name:'Minha fronteira',seed:PREVIEW_SEED,mode:'survival',createdAt:Date.now()});
  }
  async start(meta:Pick<WorldSave,'id'|'name'|'seed'|'mode'|'createdAt'>,save?:WorldSave):Promise<void>{
    if(this.starting)return;this.starting=true;
    void this.audio.unlock().catch(e=>this.ui.toast(String(e)));this.audio.reset();
    this.ui.show('loading');this.ui.progress(0,'Preparando seu mundo','Carregando as regiões próximas do ponto inicial.');
    // Capture the initiating user gesture before async chunk generation.
    if(!this.input.locked)void this.input.lock();
    try{
      const canReuse=!save&&!this.player&&this.world?.seed===meta.seed;
      this.portal?.dispose();this.portal=undefined;this.simulation?.dispose();this.simulation=undefined;this.containers?.dispose();this.mobs?.dispose();this.mobs=undefined;this.drops?.dispose();this.drops=undefined;this.projectiles?.clear();this.view.waterParticles.clear();
      this.dimensionStates=save?.dimensions??{};
      if(!canReuse){this.world?.dispose();this.view.clearWorld();this.world=new VoxelWorld(meta.seed,save?.edits??[],save?.displacedWater,save?.fluids??[],save?.generationVersion??(save?1:6),save?.supports??[],save?.dimension??'overworld');this.connectWorld(this.world);}
      const world=this.world!;this.connectPortal(world);this.meta=meta;this.stats=save?.stats?{...save.stats}:initialStats();this.dayTime=save?.time??.36;this.portalCharge=0;this.portalCooldown=0;this.portalTravelling=false;
      this.spawn=save?.spawn?{...save.spawn}:world.generator.findSpawn();
      const position=save?.player.position??this.spawn;
      world.onInitialProgress=(done,total)=>this.ui.progress(done/total,'Preparando seu mundo',`${done} de ${total} regiões carregadas`);
      if(!canReuse)await world.prepare(position,2);
      this.inventory=new Inventory(meta.mode==='creative');if(save)this.inventory.load(save.inventory);else this.inventory.starter();
      this.player=new Player(world,this.input,meta.mode);
      if(save)this.player.load(save.player);else this.player.respawn(world.findSafeSpawn(this.spawn));
      this.player.distanceWalked=this.stats.distance;
      if(this.player.mode!=='spectator'&&!this.player.canOccupy(this.player.position))this.player.respawn(world.findSafeSpawn(this.player.position));
      if(!save)this.spawn={...this.player.position};
      this.player.onDamage=()=>this.ui.damage();this.drops=new Drops(this.view.scene,this.view.materials,world,this.view.waterParticles);
      this.drops.onError=error=>this.fail(error);
      this.drops.onPickup=(id,count)=>{this.ui.toast(`+${count} ${itemInfo(id).name}`);this.saveDirty=true;};
      for(const drop of save?.drops??[])this.drops.restore(drop);
      this.connectMobs(world,save?.mobs??[],save?.defeatedMobs??[]);
      this.weather=new Weather(meta.seed,save?.weather);this.ui.chat.clear();this.view.perspective.reset();
      this.connectSimulation(world,world.dimension,save?.falling,save?.fire);
      this.containers=new ContainerSystem(world,save?.containers??[]);this.containers.onDrop=(s,p)=>this.drops?.add(s.id,s.count,p,s.durability);
      this.ui.inventory=this.inventory;this.ui.player=this.player;this.ui.meta=meta;this.ui.stats=this.stats;
      this.ui.setCraftingSize(2);
      this.ui.progress(1,'Seu horizonte está pronto','Boa expedição.');this.saveDirty=true;this.autosaveClock=0;
      this.starting=false;
      this.updateCamera(0);
      if(this.player.health<=0){this.input.unlock();this.ui.show('dead');}
      else if(this.inventory.cursor){this.input.unlock();this.ui.show('inventory');}
      else await this.resume();
      await this.save(false);
    }catch(error){this.starting=false;this.fail(error);}
  }
  private async resume():Promise<void>{
    if(!this.player)return;
    if(!this.inventory?.returnCursor()){this.ui.toast('Libere um slot ou solte o item em mão antes de continuar.');return;}
    if(this.player.health<=0){this.ui.show('dead');return;}
    const closedContainer=this.ui.screen==='container'?this.ui.container:undefined;
    if(closedContainer){this.ui.partnerContainer=undefined;this.ui.containerBlockId=undefined;}
    this.miningProgress=0;this.miningKey='';this.accumulator=0;this.previousFrame=performance.now();this.nextFrameAt=0;this.ui.show('playing');
    void this.audio.unlock().catch(e=>this.ui.toast(String(e)));
    if(closedContainer?.kind==='chest')this.audio.playDuringPause('chest.close',{x:closedContainer.x+.5,y:closedContainer.y+.5,z:closedContainer.z+.5});
    else if(closedContainer)this.audio.ui('close');
    if(!this.input.locked){const locked=await this.input.lock();if(!locked)this.ui.show('pause');}
  }
  private pause(screen:Screen='pause'):void{this.ui.show(screen);this.input.unlock();this.accumulator=0;this.previousFrame=performance.now();this.nextFrameAt=0;this.miningProgress=0;this.view.target(null,0);if(this.meta)void this.save(false);}
  private action(action:Action):void{
    if(action==='fullscreen'){void this.fullscreen();return;}
    if(action==='debug'){this.debugEnabled=!this.debugEnabled;return;}
    if(action==='save'){if(this.meta)void this.save(true);return;}
    if(action==='help'){this.help();return;}
    if(action==='pause'){
      if(this.ui.screen==='chat'){void this.resume();return;}
      if(this.ui.screen==='playing'){this.pause();return;}
      if(this.ui.screen==='pause'){void this.resume();return;}
      if(this.ui.screen==='inventory'||this.ui.screen==='container'||this.ui.screen==='trading'){if(!this.inventory?.returnCursor())return;this.pause();return;}
      if(this.ui.screen==='help'||this.ui.screen==='settings'){this.back();return;}
      if(this.ui.screen==='create'||this.ui.screen==='worlds')this.ui.show('title');return;
    }
    if(action==='inventory'&&this.player){if(this.ui.screen==='inventory'||this.ui.screen==='container'||this.ui.screen==='trading')void this.resume();else if(this.ui.screen==='playing'){this.ui.setCraftingSize(2);this.audio.ui('open');this.pause('inventory');}return;}
    if(action==='chat'&&this.ui.screen==='playing'){this.pause('chat');return;}
    if(this.ui.screen!=='playing')return;
    if(action==='camera'){this.settings.cameraMode=this.view.perspective.cycle();saveSettings(this.settings);this.saveDirty=true;this.ui.toast(CAMERA_LABELS[this.settings.cameraMode]);return;}
    if(action==='hideHUD'){this.ui.toggleHUD();return;}
    if(this.player?.mode==='spectator')return;
    if(action==='offhand'){if(!this.inventory?.swapOffhand())this.notice('A mão secundária aceita tochas e escudos.');this.saveDirty=true;}
    if(action==='drop')this.dropSelected();if(action==='eat')this.eat();
  }
  private openSettings():void{this.settingsReturn=this.player?'pause':'title';if(this.player)this.pause('settings');else this.ui.show('settings');}
  private applySettings(settings:Settings):void{
    try{this.settings=normalizeSettings(settings);saveSettings(this.settings);this.ui.configure(this.settings);this.input.configure(this.settings);this.touch.configure(this.settings);this.view.configure(this.settings);this.audio.configure(this.settings);this.nextFrameAt=0;this.saveDirty=true;this.ui.show(this.settingsReturn);this.ui.toast('Ajustes aplicados.');}catch(e){this.ui.toast(e instanceof Error?e.message:String(e));}
  }
  private help():void{this.helpReturn=this.player?'pause':'title';if(this.player)this.pause('help');else this.ui.show('help');}
  private back():void{
    if(this.ui.screen==='settings'&&this.ui.settingsPanel.cancelLayoutEditor())return;
    if(this.ui.screen==='settings'){this.view?.materials?.applyWaterSettings(this.settings.water);this.ui.show(this.settingsReturn);}else if(this.ui.screen==='help')this.ui.show(this.helpReturn);else this.ui.show('title');
  }
  private updateCamera(dt:number):void{
    if(!this.player)return;const p=this.player,speed=Math.hypot(p.velocity.x,p.velocity.z);
    const bob=p.grounded&&this.input.active&&this.settings.headBob&&!this.settings.reducedMotion?Math.sin(p.distanceWalked*2.8)*Math.min(speed/4.3,1.3)*.025:0;
    this.view.perspective.update(p,this.world!,dt,bob);
    const targetFov=this.settings.fov+(p.sprinting?4:0),fov=damp(this.view.camera.fov,targetFov,8,dt);
    if(Math.abs(fov-this.view.camera.fov)>.01){this.view.camera.fov=fov;this.view.camera.updateProjectionMatrix();}
  }
  private updateUnderwaterBubbles(dt:number):void{
    const player=this.player,world=this.world;
    if(!player?.headSubmerged||!world){this.underwaterBubbleClock=0;return;}
    this.underwaterBubbleClock+=dt;
    if(this.underwaterBubbleClock<.42)return;
    this.underwaterBubbleClock%=.42;
    const eye=player.eye,surface=waterSurfaceAt(world,eye.x,eye.y,eye.z);
    if(surface!==null&&surface>eye.y+.5)this.view.waterParticles?.bubble({
      x:eye.x+(Math.random()-.5)*.36,y:eye.y-.1,z:eye.z+(Math.random()-.5)*.36,
    },surface);
  }
  private frame(now:number):void{
    const playing=shouldSimulateWorld(this.ui.screen,this.input.active,!!this.player);
    const fps=playing?gameplayFrameRate(this.settings.fpsLimit,this.mobileGPU):menuFrameRate(this.mobileGPU),interval=fps?1000/fps:0;
    if(interval>0&&!frameLimitDue(now,this.nextFrameAt)){requestAnimationFrame(t=>this.frame(t));return;}
    this.nextFrameAt=interval>0?now+interval:0;
    requestAnimationFrame(t=>this.frame(t));
    const raw=(now-this.previousFrame)/1000;this.previousFrame=now;if(this.contextLost)return;
    const dt=clamp(raw,0,.06);this.elapsed+=dt;this.frameMs=damp(this.frameMs,raw*1000,2,dt);this.fps=damp(this.fps,1/Math.max(raw,.001),2,dt);
    this.input.tick(dt);
    this.view.setInterfaceMode(!playing);
    if(playing){
      this.accumulator+=dt;
      const step=simulationStep(this.mobileGPU),distance=effectiveRenderDistance(this.settings.renderDistance,this.mobileGPU);
      while(this.accumulator>=step){
        const authority=!this.multiplayer||this.multiplayer.leader;
        this.player!.update(step);
        if(authority){
          this.mobs?.update(step,this.player!,this.dayTime);
          this.simulation?.update(step);
          this.containers?.update(step);
        }
        if(this.mobs)this.projectiles?.update(step,this.world!,this.mobs,this.player!);
        this.drops!.update(step,this.player!.position,this.inventory!,distance,this.player!.mode!=='spectator');
        if(!this.multiplayer&&this.world?.dimension==='overworld')this.weather?.update(step);
        this.updatePortal(step);this.stats.playSeconds+=step;if(!this.multiplayer)this.dayTime=(this.dayTime+step/DAY_LENGTH)%1;this.simulationElapsed+=step;this.accumulator-=step;
      }
      this.stats.distance=this.player!.distanceWalked;
      if((this.player!.feetWet||this.player!.bodyWet)&&Math.hypot(this.player!.velocity.x,this.player!.velocity.z)>.65){
        this.view.materials?.addWaterRipple?.(this.player!.position.x,this.player!.position.z,this.player!.bodyWet?.68:.45);
      }
      this.updateCamera(dt);this.updateUnderwaterBubbles(dt);if(playing)this.updateInteraction(dt);else{this.miningProgress=0;this.view.target(null,0);}
      if(this.player!.health<=0){this.pause('dead');void this.save(false);}
      this.saveDirty=true;
    }else{this.accumulator=0;this.miningProgress=0;this.view.target(null,0);}
    if(!this.player&&this.world){
      const c=this.previewCenter,angle=this.elapsed*.008;
      this.view.camera.position.set(c.x+Math.cos(angle)*25,c.y+17,c.z+26+Math.sin(angle)*7);this.view.camera.lookAt(c.x-9,c.y+1,c.z-18);
    }
    this.streamingClock+=dt;
    this.view.camera.getWorldDirection(this.cameraForward);
    if(this.streamingClock>.10){this.streamingClock=0;if(this.world&&!this.starting&&(!this.player||playing||this.world.hasMissingStreamChunks))this.world.update(this.player?.position??{x:this.previewCenter.x,y:this.previewCenter.y,z:this.previewCenter.z},this.player?effectiveRenderDistance(this.settings.renderDistance,this.mobileGPU):PREVIEW_RENDER_DISTANCE,this.cameraForward);}
    const renderTime=this.player?this.simulationElapsed:this.elapsed;
    this.updateNetwork(dt);
    this.ui.chat.update();
    const submersion=this.ui.root.querySelector<HTMLElement>('#underwater');
    if(submersion){const playingScreen=this.ui.screen==='playing',lava=playingScreen&&this.view.cameraInLava;submersion.classList.toggle('active',playingScreen&&(this.view.cameraSubmerged||this.view.cameraInLava));submersion.classList.toggle('lava-submerged',lava);}
    if(playing&&this.audio.available)this.audio.update(this.world,this.player,dt,this.world?.dimension==='nether'?0:this.weather?.state.intensity??0,this.view.camera.position,this.cameraForward,{fires:this.simulation?.fires.values(),containers:this.containers?.data.values()});
    if(this.ui.screen==='container'&&this.ui.container){const c=this.ui.container,stamp=JSON.stringify(c.slots);if(stamp!==this.containerStamp){this.containerStamp=stamp;this.ui.refreshInventory();}this.ui.updateContainerProgress();if(BLOCK_BY_ID.get(this.world!.getBlock(c.x,c.y,c.z))?.container!==c.kind)void this.resume();}
    this.autosaveClock+=dt;
    if(this.meta&&this.saveDirty&&(this.autosaveClock>20||(this.lastEdit>0&&this.elapsed-this.lastEdit>2))){this.autosaveClock=0;this.lastEdit=0;void this.save(false);}
    this.hudClock+=dt;
    if(this.player&&this.hudClock>.1){this.hudClock=0;const c=this.world!.generator.column(Math.floor(this.player.position.x),Math.floor(this.player.position.z));this.ui.updateHUD(c.biome,this.dayTime,this.hit?BLOCK_BY_ID.get(this.hit.id)!.name:'',this.miningProgress,this.stats.playSeconds);}
    this.debugClock+=dt;if(this.debugClock>.35){this.debugClock=0;this.updateDebug();}
    if(!opaqueMenu(this.ui.screen)&&now-this.renderedAt>=interval-.5){
      const presentationDt=playing?dt:Math.min((now-this.renderedAt)/1000,.08);
      this.mobs?.render(playing?presentationDt:0,renderTime);
      this.view.update(this.player&&!playing?0:presentationDt,this.player?this.dayTime:.36,renderTime);
      const dayCount=Math.floor(this.stats.playSeconds/DAY_LENGTH);
      this.view.updateGameplay(
        this.world,this.player,this.inventory,this.simulation?.falling??[],
        this.world?.dimension==='nether'?0:this.weather?.state.intensity??0,
        this.player?this.dayTime:.36,renderTime,playing?presentationDt:0,
        playing&&this.input.mining&&this.miningProgress>0,
        this.simulation?.primedTnt??[],this.bowPull,this.shieldBlocking,dayCount,
      );
      if(this.multiplayer&&this.world)this.view.remotePlayers.sync(this.networkPlayers,this.multiplayer.welcome?.id??'',this.world.dimension,presentationDt,renderTime);
      this.view.render();this.renderedAt=now;
    }
  }
  private updateNetwork(dt:number):void{
    const client=this.multiplayer,player=this.player,inventory=this.inventory;if(!client||!player||!inventory)return;
    if(client.leader!==this.networkLeader){this.networkLeader=client.leader;this.simulation?.queue.clear();}
    this.networkClock+=dt;this.authorityClock+=dt;
    if(this.networkClock>=.15){this.networkClock=0;client.state({...player.serialize(),velocity:{...player.velocity},grounded:player.grounded,sprinting:player.sprinting},inventory.serialize(),player.mode);}
    if(client.leader&&this.authorityClock>=.75&&this.world){this.authorityClock=0;const mobs=this.mobs?.serialize();client.authority({dimension:this.world.dimension,mobs:mobs?.entities??[],defeatedMobs:mobs?.defeated??[],containers:this.containers?.serialize()??[],weather:this.weather?.serialize()??{raining:false,remaining:1200,intensity:0,event:0}});}
    const status=this.ui.root.querySelector<HTMLElement>('#multiplayer-status');if(status&&this.networkSnapshot&&client.status==='connected'){status.hidden=false;status.textContent=`${this.networkSnapshot.players.length} jogador${this.networkSnapshot.players.length===1?'':'es'} · ${client.latency||'--'} ms`;}
  }
  private updateInteraction(dt:number):void{
    const world=this.world!,player=this.player!,inv=this.inventory!;
    if(player.mode==='spectator'){this.hit=null;this.miningProgress=0;this.bowPull=0;this.bowDrawing=false;this.shieldBlocking=false;this.view.target(null,0);return;}

    // Bow progressive draw & Arrow release + Shield continuous blocking
    const curId=inv.current?.id??0;
    const rightHeld=this.input.held('place');
    if(curId===B.bow&&rightHeld&&(player.creative||inv.count(B.arrow)>0)){
      this.bowDrawing=true;
      this.bowPull=Math.min(1,this.bowPull+dt);
      this.shieldBlocking=false;
    }else{
      if(this.bowDrawing){
        if(this.bowPull>=.12){
          const speed=9+this.bowPull*23,dmg=Math.ceil(2+this.bowPull*7);
          const dir=player.direction,eye=player.eye;
          this.projectiles?.spawn(
            {x:eye.x+dir.x*.42,y:eye.y-.08+dir.y*.42,z:eye.z+dir.z*.42},
            {x:dir.x*speed,y:dir.y*speed+1.2,z:dir.z*speed},
            'player',dmg,
          );
          if(!player.creative)inv.remove(B.arrow,1);
          inv.damageTool();
          if(this.audio.available)this.audio.play?.('bow.shoot',player.position,.65);
          this.saveDirty=true;
        }
        this.bowDrawing=false;
      }
      this.bowPull=0;
      this.shieldBlocking=rightHeld&&inv.hasShield()&&curId!==B.bow;
    }

    this.hit=voxelRaycast(world,player.eye,player.direction,REACH);
    const selectedTool=this.inventory!.current?itemInfo(this.inventory!.current.id).tool:null;
    this.attackClock=Math.max(0,this.attackClock-dt);
    this.hitSoundClock=Math.max(0,this.hitSoundClock-dt);
    const mobHit=this.mobs?.raycast(player.eye,player.direction,REACH,this.hit?.distance??REACH)??null;
    if(this.input.mining&&mobHit&&this.attackClock===0){
      // Creative mode removes player damage/cooldown constraints, not the mob's health bar.
      // Bare-hand hits stay light; weapons still use their normal registered attack damage.
      const damage=selectedTool?.attackDamage??1;
      const damaged=this.multiplayer?(this.multiplayer.mobDamage(mobHit.id,damage,player.position),true):this.mobs?.damage(mobHit.id,damage,player.position);
      if(damaged){this.view.viewmodel.action('attack');this.attackClock=.42;if(selectedTool)this.inventory?.damageTool();this.saveDirty=true;}
      this.miningProgress=0;this.miningKey='';this.view.target(null,0);return;
    }
    if(this.input.mining&&(!this.hit||selectedTool?.type==='sword')&&this.attackClock===0){this.view.viewmodel.action('attack');this.attackClock=.4;}
    const key=this.hit?`${this.hit.x},${this.hit.y},${this.hit.z}/${this.hit.id}/${this.inventory?.selected}/${this.inventory?.current?.id??0}`:'';
    if(key!==this.miningKey){this.miningProgress=0;this.miningKey=key;}
    if(player.rules.build&&this.input.mining&&this.hit){
      const block=BLOCK_BY_ID.get(this.hit.id)!;
      if(block.breakable||(player.creative&&block.id!==B.bedrock)){
        if(this.audio.available&&this.hitSoundClock===0){this.audio.material(block.id,'hit',{x:this.hit.x+.5,y:this.hit.y+.5,z:this.hit.z+.5},.5);this.hitSoundClock=.25;}
        this.miningProgress+=dt/miningSeconds(block,selectedTool,player.mode);
        if(this.miningProgress>=1){this.breakBlock(this.hit);this.miningProgress=0;this.miningKey='';}
      }else this.miningProgress=0;
    }else this.miningProgress=0;
    this.view.target(this.ui.hudHidden?null:this.hit,this.miningProgress);
  }
  private updatePortal(dt:number):void{
    if(!this.world||!this.player||this.portalTravelling)return;
    this.portalCooldown=Math.max(0,this.portalCooldown-dt);
    if(this.portalCooldown>0){this.portalCharge=0;return;}
    if(!playerTouchesPortal(this.world,this.player.position,this.player.height)){this.portalCharge=Math.max(0,this.portalCharge-dt*3);return;}
    this.portalCharge+=dt;
    if(this.portalCharge<1.15)return;
    this.portalTravelling=true;this.portalCharge=0;const target=this.world.dimension==='overworld'?'nether':'overworld';
    this.audio.playDuringPause('portal.travel',this.player.position);void this.travel(target,true).finally(()=>{this.portalTravelling=false;this.portalCooldown=2.25;});
  }
  breakBlock(hit:VoxelHit):boolean{
    if(!this.world||!this.player||!this.inventory||!this.player.rules.build)return false;
    const block=BLOCK_BY_ID.get(this.world.getBlock(hit.x,hit.y,hit.z));
    if(!block||(!block.breakable&&!this.player.creative)||block.id===B.bedrock)return false;
    if(!this.world.setBlock(hit.x,hit.y,hit.z,0))return false;
    this.view.worldParticles?.spawnBlockBreak(block.id,hit.x,hit.y,hit.z);
    const tool=this.inventory.current?itemInfo(this.inventory.current.id).tool:null;
    if(block.id===B.bed||block.id===B.bedHead){
      const partnerZ=block.id===B.bed?hit.z-1:hit.z+1,expected=block.id===B.bed?B.bedHead:B.bed;
      if(this.world.getBlock(hit.x,hit.y,partnerZ)===expected){this.world.setBlock(hit.x,hit.y,partnerZ,0);this.world.flushVisibleEdit(hit.x,partnerZ);}
      if(!this.player.creative)this.drops!.add(B.bed,1,{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
    }else if(block.id===B.oakDoor||block.id===B.oakDoorTop){
      const partnerY=block.id===B.oakDoor?hit.y+1:hit.y-1,expected=block.id===B.oakDoor?B.oakDoorTop:B.oakDoor;
      if(this.world.getBlock(hit.x,partnerY,hit.z)===expected){this.world.setBlock(hit.x,partnerY,hit.z,0);this.world.flushVisibleEdit(hit.x,hit.z);}
      if(!this.player.creative)this.drops!.add(B.oakDoor,1,{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
    }else if(!this.player.creative)for(const drop of resolveBlockDrops(block,tool))this.drops!.add(drop.item,drop.amount,{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
    this.inventory.damageTool();this.view.viewmodel.action('mine');
    this.audio.material(block.id,'break',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
    this.stats.broken++;this.saveDirty=true;this.lastEdit=this.elapsed;
    // Unsupported plants are removed together with their support, including their real drops.
    const above=this.world.getBlock(hit.x,hit.y+1,hit.z),plant=BLOCK_BY_ID.get(above);
    if(plant?.render==='cross'&&this.world.setBlock(hit.x,hit.y+1,hit.z,0)&&!this.player.creative)for(const drop of plant.drops)if(Math.random()<=drop.chance)this.drops!.add(drop.item,drop.amount,{x:hit.x+.5,y:hit.y+1.5,z:hit.z+.5});
    if(!this.multiplayer||this.multiplayer.leader)this.simulation?.detachColumnFrom?.(hit.x,hit.y+1,hit.z);
    if(this.world.getBlock(hit.x,hit.y,hit.z)===B.water)this.view.materials?.addWaterRipple?.(hit.x+.5,hit.z+.5,.75);
    this.world.flushVisibleEdit(hit.x,hit.z);
    return true;
  }
  /** Allow lighting the opening itself even when the ray has no solid block behind it. */
  private portalAlongAim():PortalFrame|null{
    if(!this.portal||!this.player||!this.world)return null;
    const origin=this.player.eye,direction=this.player.direction,visited=new Set<string>();
    for(let distance=.1;distance<=REACH;distance+=.2){
      const x=Math.floor(origin.x+direction.x*distance),y=Math.floor(origin.y+direction.y*distance),z=Math.floor(origin.z+direction.z*distance),key=`${x},${y},${z}`;
      if(visited.has(key))continue;
      visited.add(key);
      const id=this.world.getBlock(x,y,z);
      if(id!==0&&id!==B.fire)break;
      const frame=this.portal.activate({x,y,z});
      if(frame)return frame;
    }
    return null;
  }
  private finishPortalActivation(frame:PortalFrame):boolean{
    this.inventory!.damageTool();this.view.viewmodel.action('place');this.audio.play('portal.activate',frame.center);
    this.saveDirty=true;this.lastEdit=this.elapsed;return true;
  }
  place():boolean{
    if(!this.player||!this.world||!this.inventory||this.ui.screen!=='playing'||this.player.mode==='spectator')return false;
    const stack=this.inventory.current;

    // 1. Mob right-click interactions (Villager trading & Sheep shearing)
    const solidHit=voxelRaycast(this.world,this.player.eye,this.player.direction,REACH);
    const mobHit=this.mobs?.raycast(this.player.eye,this.player.direction,REACH,solidHit?.distance??REACH)??null;
    if(mobHit){
      if(mobHit.kind==='villager'&&!this.input.held('sprint')){
        const state=this.mobs?.get(mobHit.id);
        this.ui.openTrading(state?.spawnKey??mobHit.id);
        if(this.audio.available)this.audio.playDuringPause?.('villager.trade',mobHit.position,.55);
        this.pause('trading');
        return false;
      }
      if(mobHit.kind==='sheep'&&stack?.id===B.shears){
        const shearedAt=this.mobs?.shear(mobHit.id);
        if(shearedAt){
          const woolCount=1+Math.floor(Math.random()*3);
          this.drops?.add(B.whiteWool,woolCount,shearedAt);
          this.inventory.damageTool();
          this.view.viewmodel.action('place');
          if(this.audio.available)this.audio.play?.('sheep.shear',shearedAt,.75);
          this.saveDirty=true;
          return true;
        }
      }
    }

    // 2. Empty Bucket fluid collection (raycast INCLUDING fluids!)
    if(stack?.id===B.bucket){
      const fluidHit=voxelRaycast(this.world,this.player.eye,this.player.direction,REACH,true);
      if(fluidHit&&(fluidHit.id===B.water||fluidHit.id===B.lava)&&this.world.fluidState(fluidHit.x,fluidHit.y,fluidHit.z).source){
        const filled=fluidHit.id===B.water?B.waterBucket:B.lavaBucket;
        this.world.setBlock(fluidHit.x,fluidHit.y,fluidHit.z,0,{restoreWater:false});
        this.world.flushVisibleEdit(fluidHit.x,fluidHit.z);
        if(!this.player.creative){
          this.inventory.consumeSelected();
          if(!this.inventory.current)this.inventory.slots[this.inventory.selected]={id:filled,count:1};
          else{const rem=this.inventory.add(filled,1);if(rem)this.drops?.add(filled,rem,this.player.position);}
          this.inventory.revision++;
        }
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('bucket.fill',fluidHit.point,.65);
        this.saveDirty=true;this.lastEdit=this.elapsed;
        return true;
      }
    }

    // 3. Quick Armor equip on right-click (when not opening an interactive block)
    if(stack&&armorSlotIndex(stack.id)>=0&&(!solidHit||this.input.held('sprint')||(!BLOCK_BY_ID.get(solidHit.id)?.container&&solidHit.id!==B.workbench))){
      if(this.inventory.equipSelectedArmor()){
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.ui('click');
        this.saveDirty=true;
        return true;
      }
    }

    const hit=solidHit;
    if(!hit){
      if(stack&&itemInfo(stack.id).tool?.type==='igniter'){
        const frame=this.portalAlongAim();if(frame)return this.finishPortalActivation(frame);
      }
      if(stack&&itemInfo(stack.id).food){this.eat();}
      return false;
    }

    // 4. Interactive block toggles (Doors, Trapdoors, Fence Gates, Beds, Workbench, Chests/Furnaces, TNT ignition)
    if(!this.input.held('sprint')){
      if(hit.id===B.oakDoor||hit.id===B.oakDoorTop){
        const curSup=this.world.supportAt(hit.x,hit.y,hit.z);
        const nextOpen=curSup.y>0?0:1;
        this.world.updateSupport(hit.x,hit.y,hit.z,{x:curSup.x||0,y:nextOpen,z:curSup.z||1});
        const py=hit.id===B.oakDoor?hit.y+1:hit.y-1;
        if(this.world.getBlock(hit.x,py,hit.z)===(hit.id===B.oakDoor?B.oakDoorTop:B.oakDoor)){
          this.world.updateSupport(hit.x,py,hit.z,{x:curSup.x||0,y:nextOpen,z:curSup.z||1});
        }
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('door.toggle',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5},.65);
        this.saveDirty=true;this.lastEdit=this.elapsed;return true;
      }
      if(hit.id===B.oakTrapdoor){
        const curSup=this.world.supportAt(hit.x,hit.y,hit.z);
        const nextY=curSup.y===1?0:1;
        this.world.updateSupport(hit.x,hit.y,hit.z,{x:curSup.x||0,y:nextY,z:curSup.z||1});
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('door.toggle',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5},.65);
        this.saveDirty=true;this.lastEdit=this.elapsed;return true;
      }
      if(hit.id===B.oakFenceGate){
        const curSup=this.world.supportAt(hit.x,hit.y,hit.z);
        const nextOpen=curSup.y>0?0:1;
        this.world.updateSupport(hit.x,hit.y,hit.z,{x:curSup.x||0,y:nextOpen,z:curSup.z||1});
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('door.toggle',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5},.65);
        this.saveDirty=true;this.lastEdit=this.elapsed;return true;
      }
      if(hit.id===B.bed||hit.id===B.bedHead){
        if(this.world.dimension!=='overworld'){this.notice('Camas só podem ser usadas na superfície.');return false;}
        this.spawn=this.world.findSafeSpawn({x:hit.x+.5,y:hit.y+1,z:hit.z+.5});
        if(!this.multiplayer&&(this.dayTime<.23||this.dayTime>.77)){this.dayTime=.26;this.weather?.set('clear');this.ui.toast('Bom dia! Ponto de renascimento definido.');}
        else this.ui.toast('Ponto de renascimento definido na cama.');
        this.saveDirty=true;return false;
      }
      if(hit.id===B.workbench){this.ui.setCraftingSize(3);this.audio.ui('open');this.pause('inventory');return false;}
      const pair=this.containers?.openChestPair(hit.x,hit.y,hit.z);
      if(pair){
        const[container,partner]=pair;this.ui.container=container;this.ui.partnerContainer=partner;this.ui.containerBlockId=hit.id;
        if(container.kind==='chest')this.audio.playDuringPause('chest.open',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});else this.audio.ui('open');
        this.pause('container');return false;
      }
    }

    if(!this.player.rules.build||!stack)return false;
    const info=itemInfo(stack.id);

    // 5. Flint & Steel ignites TNT, Nether Portal, or Fire!
    if(info.tool?.type==='igniter'){
      if(hit.id===B.tnt&&this.simulation?.primeTNT(hit.x,hit.y,hit.z,4.0)){
        this.inventory.damageTool();this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('tnt.fuse',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5},.8);
        this.saveDirty=true;this.lastEdit=this.elapsed;return true;
      }
      const x=hit.x+hit.normal.x,y=hit.y+hit.normal.y,z=hit.z+hit.normal.z;
      const frame=this.portalAlongAim()??this.portal?.activate({x,y,z});
      if(frame)return this.finishPortalActivation(frame);
      if(this.simulation?.ignite(x,y,z)){this.inventory.damageTool();this.view.viewmodel.action('place');this.audio.play('fire.ignite',{x:x+.5,y:y+.5,z:z+.5});this.saveDirty=true;return true;}
      return false;
    }

    // 6. Hoe tilling grass/dirt into farmland!
    if(info.tool?.type==='hoe'){
      if((hit.id===B.grass||hit.id===B.dirt)&&this.world.getBlock(hit.x,hit.y+1,hit.z)===0){
        this.world.setBlock(hit.x,hit.y,hit.z,B.farmland,{restoreWater:false});
        this.world.flushVisibleEdit(hit.x,hit.z);
        this.simulation?.queue.enqueue(hit.x,hit.y,hit.z,'farmland-tick',15);
        this.inventory.damageTool();
        this.view.viewmodel.action('place');
        this.audio.material(B.dirt,'place',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
        this.saveDirty=true;this.lastEdit=this.elapsed;
        return true;
      }
      return false;
    }

    // 7. Bone Meal fertilizing crops & grass!
    if(stack.id===B.boneMeal){
      if(this.simulation?.applyBoneMeal(hit.x,hit.y,hit.z)){
        this.view.worldParticles?.spawnBoneMeal(hit.x,hit.y,hit.z);
        this.inventory.consumeSelected();
        this.view.viewmodel.action('place');
        this.audio.material(B.grass,'place',{x:hit.x+.5,y:hit.y+.5,z:hit.z+.5});
        this.saveDirty=true;this.lastEdit=this.elapsed;
        return true;
      }
      return false;
    }

    // 8. Planting Seeds / Carrots / Potatoes on Farmland!
    if((stack.id===B.wheatSeeds||stack.id===B.carrot||stack.id===B.potato)&&(hit.id===B.farmland||hit.id===B.farmlandMoist)&&hit.normal.y===1&&this.world.getBlock(hit.x,hit.y+1,hit.z)===0){
      const cropId=stack.id===B.wheatSeeds?B.wheatStage0:stack.id===B.carrot?B.carrotsStage0:B.potatoesStage0;
      if(this.world.setBlock(hit.x,hit.y+1,hit.z,cropId,{restoreWater:false})){
        this.world.flushVisibleEdit(hit.x,hit.z);
        this.simulation?.queue.enqueue(hit.x,hit.y+1,hit.z,'crop-tick',90);
        this.inventory.consumeSelected();
        this.view.viewmodel.action('place');
        this.audio.material(B.grass,'place',{x:hit.x+.5,y:hit.y+1.2,z:hit.z+.5});
        this.stats.placed++;this.saveDirty=true;this.lastEdit=this.elapsed;
        return true;
      }
    }

    // 9. Water Bucket & Lava Bucket fluid placement!
    if(stack.id===B.waterBucket||stack.id===B.lavaBucket){
      const x=hit.x+hit.normal.x,y=hit.y+hit.normal.y,z=hit.z+hit.normal.z;
      const targetOld=this.world.getBlock(x,y,z),targetDef=BLOCK_BY_ID.get(targetOld);
      if(y>=1&&y<WORLD_HEIGHT&&this.world.isLoaded(x,z)&&(!targetOld||isFluid(targetOld)||targetDef?.replaceable)){
        if(stack.id===B.waterBucket&&this.world.dimension==='nether'){
          this.view.worldParticles?.spawnFizz({x:x+.5,y:y+.5,z:z+.5});
          if(this.audio.available)this.audio.play?.('lava.fizz',{x:x+.5,y:y+.5,z:z+.5},.6);
        }else{
          const fluidBlock=stack.id===B.waterBucket?B.water:B.lava;
          this.world.setBlock(x,y,z,fluidBlock,{restoreWater:false,fluid:{level:0,source:true,falling:false}});
          this.world.flushVisibleEdit(x,z);
          this.simulation?.queue.enqueue(x,y,z,'bucket-place',1);
        }
        if(!this.player.creative){
          this.inventory.slots[this.inventory.selected]={id:B.bucket,count:1};
          this.inventory.revision++;
        }
        this.view.viewmodel.action('place');
        if(this.audio.available)this.audio.play?.('bucket.empty',{x:x+.5,y:y+.5,z:z+.5},.65);
        this.saveDirty=true;this.lastEdit=this.elapsed;
        return true;
      }
      return false;
    }

    if(info.food){this.eat();return false;}
    const block=BLOCK_BY_ID.get(stack.id);if(!block)return false;
    if(this.player.creative&&!block.creativeVisible)return false;
    const x=hit.x+hit.normal.x,y=hit.y+hit.normal.y,z=hit.z+hit.normal.z;
    const old=this.world.getBlock(x,y,z),oldBlock=BLOCK_BY_ID.get(old);
    if(y<1||y>=WORLD_HEIGHT||!this.world.isLoaded(x,z)||(old&&!isFluid(old)&&oldBlock?.render!=='cross'))return false;

    if(block.id===B.torch){
      if(oldBlock?.fluid||old===B.torch||hit.normal.y<0||!BLOCK_BY_ID.get(hit.id)?.canSupportTorch){this.notice('A tocha precisa de apoio seco e firme.');return false;}
    }
    if(block.id===B.ladder){
      if(hit.normal.y!==0||!BLOCK_BY_ID.get(hit.id)?.solid){this.notice('A escada de mão precisa ser fixada na lateral de um bloco sólido.');return false;}
    }
    if(block.id===B.oakDoor){
      if(y+1>=WORLD_HEIGHT||this.world.getBlock(x,y+1,z)!==0||!BLOCK_BY_ID.get(this.world.getBlock(x,y-1,z))?.collidable){
        this.notice('A porta precisa de 2 blocos livres acima de um piso firme.');return false;
      }
    }

    // Compute aim-dependent architectural support vector!
    const dir=this.player.direction;
    const cardX=Math.abs(dir.x)>=Math.abs(dir.z)?(dir.x>=0?1:-1):0;
    const cardZ=Math.abs(dir.x)>=Math.abs(dir.z)?0:(dir.z>=0?1:-1);
    const hitUpperHalf=hit.normal.y===-1||(hit.normal.y===0&&(hit.point.y-hit.y)>.5);
    let support:Vec3|undefined;
    if(block.shape==='slab'){
      support={x:0,y:hitUpperHalf?1:0,z:0};
    }else if(block.shape==='stairs'){
      support={x:cardX,y:hitUpperHalf?1:0,z:cardZ};
    }else if(block.shape==='doorBottom'){
      support={x:-cardX,y:0,z:-cardZ};
    }else if(block.shape==='trapdoor'){
      const wallX=hit.normal.y===0?-hit.normal.x:-cardX;
      const wallZ=hit.normal.y===0?-hit.normal.z:-cardZ;
      support={x:wallX,y:hitUpperHalf?2:0,z:wallZ};
    }else if(block.shape==='fenceGate'){
      support={x:cardX,y:0,z:cardZ};
    }else if(block.requiresSupport){
      support={x:-hit.normal.x,y:-hit.normal.y,z:-hit.normal.z};
    }

    if(block.collidable){
      const testBoxes=blockBoxes(block.id,x,y,z,support);
      if(testBoxes.some(b=>boxesIntersect(this.player!.box,b))){this.notice('Esse bloco ocuparia o seu espaço.');return false;}
    }

    if(!this.world.setBlock(x,y,z,stack.id,{support}))return false;
    if(block.id===B.oakDoor){
      this.world.setBlock(x,y+1,z,B.oakDoorTop,{support});
    }
    if(block.id===B.bed&&this.world.isLoaded(x,z-1)&&this.world.getBlock(x,y,z-1)===0&&BLOCK_BY_ID.get(this.world.getBlock(x,y-1,z-1))?.collidable&&!boxesIntersect(this.player.box,blockBox(B.bedHead,x,y,z-1))){
      this.world.setBlock(x,y,z-1,B.bedHead);this.world.flushVisibleEdit(x,z-1);
    }
    if(old===B.water){
      const surf=waterSurfaceAt(this.world,x+.5,y,z+.5)??y+.95;
      this.view.waterParticles?.splash({x:x+.5,y:surf,z:z+.5},surf);
      this.view.materials?.addWaterRipple?.(x+.5,z+.5,.92);
    }
    if(!this.multiplayer||this.multiplayer.leader)this.simulation?.detachUnsupportedAt?.(x,y,z);
    this.world.flushVisibleEdit(x,z);
    this.inventory.consumeSelected();this.view.viewmodel.action('place');this.audio.material(block.id,'place',{x:x+.5,y:y+.5,z:z+.5});this.stats.placed++;this.saveDirty=true;this.lastEdit=this.elapsed;return true;
  }
  private craft(key:string,many:boolean):void{
    if(!this.inventory)return;const recipe=RECIPES.find(r=>r.key===key);if(!recipe)return;
    if(!recipeFitsGrid(recipe,this.ui.craftingSize)){this.notice('Essa receita precisa de uma bancada 3×3.');return;}
    if(!prepareRecipe(this.inventory,recipe,many?10:1)){this.notice('Libere espaço ou reúna os ingredientes.');return;}
    if(many)this.craftResult(true);else{this.saveDirty=true;this.ui.refreshInventory();}
  }
  private craftResult(many:boolean):void{if(!this.inventory)return;let n=0;while(n<(many?64:1)&&takeCraftResult(this.inventory,many))n++;if(n){this.stats.crafted+=n;this.saveDirty=true;this.ui.refreshInventory();}}
  setGamemode(mode:GameMode):void{
    if(!this.player||!this.meta||!this.world||!this.inventory)return;
    this.input.clear();this.player.setMode(mode,()=>this.world!.findSafeSpawn(this.spawn));this.meta.mode=mode;this.inventory.creative=mode==='creative';this.inventory.revision++;
    if(mode==='creative')this.inventory.slots=this.inventory.slots.map(s=>s&&BLOCK_BY_ID.get(s.id)?.creativeVisible===false?null:s);
    this.miningProgress=0;this.hit=null;this.saveDirty=true;if(this.ui.screen==='inventory')this.ui.refreshInventory();
  }
  private chat(line:string):void{
    if(!this.player||!this.meta)return;
    if(this.multiplayer){this.multiplayer.chat(line);return;}
    if(!line.startsWith('/')){this.ui.chat.add(line,false);return;}
    const result=this.commands.execute(line,{seed:this.meta.seed,position:this.player.position,mode:m=>this.setGamemode(m),time:t=>{this.dayTime=t;this.saveDirty=true;},weather:s=>{this.weather?.set(s);this.saveDirty=true;},clear:()=>this.ui.chat.clear(),dimension:d=>void this.travel(d),teleport:position=>void this.teleport(position),locate:kind=>{
      const anchor=locateNearestStructure(this.world!.generator,this.player!.position.x,this.player!.position.z,kind);if(!anchor)return null;
      return{id:anchor.id,kind:anchor.kind,label:STRUCTURE_LABELS[anchor.kind],x:anchor.x,y:structureSurfaceY(this.world!.generator,anchor),z:anchor.z,distance:Math.hypot(anchor.x-this.player!.position.x,anchor.z-this.player!.position.z)};
    }});
    for(const text of result)this.ui.chat.add(text);
  }
  private async teleport(requested:Vec3):Promise<void>{
    if(this.starting||!this.player||!this.world)return;this.starting=true;this.pause('loading');
    this.ui.progress(0,'Viajando pelo mundo',`Preparando ${Math.floor(requested.x)} / ${Math.floor(requested.y)} / ${Math.floor(requested.z)}`);
    try{
      await this.world.prepare(requested,2);
      const destination=this.player.canOccupy(requested)?requested:this.world.findSafeSpawn(requested);
      if(!this.player.canOccupy(destination))throw new Error('Não existe espaço livre próximo dessas coordenadas.');
      this.player.position={...destination};this.player.velocity={x:0,y:0,z:0};this.player.grounded=false;
      this.view.perspective.reset();this.streamingClock=.2;this.accumulator=0;this.saveDirty=true;this.starting=false;
      this.ui.chat.add(`Destino alcançado — XYZ: ${destination.x.toFixed(2)} / ${destination.y.toFixed(2)} / ${destination.z.toFixed(2)}`);await this.resume();await this.save(false);
    }catch(error){this.starting=false;this.ui.chat.add(error instanceof Error?error.message:'O teleporte falhou.');this.ui.show('pause');}
  }
  private eat():void{
    const s=this.inventory?.current;if(!s||!this.player)return;const info=itemInfo(s.id);
    if(!info.food){this.notice('Selecione uma maçã ou pão para comer.');return;}
    if(this.player.eat(info.food)){this.inventory!.consumeSelected();this.saveDirty=true;this.ui.toast(`${info.name}: energia restaurada.`);}else this.notice('Sua energia já está cheia.');
  }
  private dropSelected():void{
    const s=this.inventory?.current;if(!s||!this.player)return;
    const d=this.player.direction,p=this.player.eye;this.drops?.add(s.id,1,{x:p.x+d.x,y:p.y-.25,z:p.z+d.z},s.durability);this.inventory!.consumeSelected();this.saveDirty=true;
  }
  private dropCursor():void{
    const s=this.inventory?.cursor;if(!s||!this.player)return;this.drops?.add(s.id,s.count,{x:this.player.position.x,y:this.player.position.y+1,z:this.player.position.z},s.durability);this.inventory!.cursor=null;this.inventory!.revision++;this.ui.refreshInventory();this.saveDirty=true;
  }
  private notice(message:string):void{if(this.elapsed-this.noticeAt>.8){this.noticeAt=this.elapsed;this.ui.toast(message);}}
  snapshot():WorldSave|undefined{
    if(!this.meta||!this.player||!this.inventory||!this.world)return;
    this.dimensionStates[this.world.dimension]=this.dimensionSnapshot();
    const mobs=this.mobs?.serialize();
    return{version:2,saveVersion:4,...this.meta,updatedAt:Date.now(),player:this.player.serialize(),spawn:{...this.spawn},inventory:this.inventory.serialize(),edits:this.world.modifications,displacedWater:this.world.waterDisplacements,fluids:this.world.fluidEdits,supports:this.world.supportEdits,falling:this.simulation?.serialize(),fire:this.simulation?.serializeFire(),containers:this.containers?.serialize(),dimension:this.world.dimension,dimensions:structuredClone(this.dimensionStates),weather:this.weather?.serialize(),generationVersion:this.world.generationVersion,drops:this.drops?.serialize()??[],mobs:mobs?.entities??[],defeatedMobs:mobs?.defeated??[],time:this.dayTime,settings:structuredClone(this.settings),stats:{...this.stats}};
  }
  private dimensionSnapshot():DimensionSave{const mobs=this.mobs?.serialize();return{edits:this.world!.modifications,displacedWater:this.world!.waterDisplacements,fluids:this.world!.fluidEdits,supports:this.world!.supportEdits,falling:this.simulation?.serialize(),fire:this.simulation?.serializeFire(),drops:this.drops?.serialize()??[],mobs:mobs?.entities??[],defeatedMobs:mobs?.defeated??[],player:this.player!.serialize(),spawn:{...this.spawn},generationVersion:this.world!.generationVersion};}
  private createArrivalPortal(world:VoxelWorld,near:Vec3):Vec3{
    const base={x:Math.floor(near.x),y:Math.max(3,Math.min(WORLD_HEIGHT-5,Math.floor(near.y))),z:Math.floor(near.z)};
    for(let u=-1;u<=2;u++)for(const y of[-1,3])world.setBlock(base.x+u,base.y+y,base.z,B.obsidian,{restoreWater:false});
    for(let y=0;y<3;y++)for(const u of[-1,2])world.setBlock(base.x+u,base.y+y,base.z,B.obsidian,{restoreWater:false});
    for(let y=0;y<3;y++)for(let u=0;u<2;u++)world.setBlock(base.x+u,base.y+y,base.z,0,{restoreWater:false});
    for(let x=-1;x<=2;x++){world.setBlock(base.x+x,base.y-1,base.z+1,B.obsidian,{restoreWater:false});for(let y=0;y<3;y++)world.setBlock(base.x+x,base.y+y,base.z+1,0,{restoreWater:false});}
    const frame=this.portal?.activate(base);if(frame)this.audio.playDuringPause('portal.activate',frame.center,.8);
    return{x:base.x+.5,y:base.y+.01,z:base.z+1.5};
  }
  private async applyNetworkTeleport(position:Vec3,dimension:Dimension|undefined,reason:string,mobs?:MobState[],defeatedMobs?:string[]):Promise<void>{
    if(!this.player||!this.world)return;
    try{
      if(dimension&&dimension!==this.world.dimension){this.applyingNetworkTravel=true;try{await this.travel(dimension);}finally{this.applyingNetworkTravel=false;}}
      if(!this.world||!this.player)return;if(!this.world.isLoaded(position.x,position.z))await this.world.prepare(position,2);
      if(mobs)this.mobs?.synchronize(mobs,defeatedMobs??[]);
      const destination=this.player.canOccupy(position)?position:this.world.findSafeSpawn(position);this.player.position={...destination};this.player.velocity={x:0,y:0,z:0};this.player.grounded=false;this.view.perspective.reset();this.ui.toast(reason);
    }catch(error){this.ui.toast(error instanceof Error?error.message:'O servidor não conseguiu concluir a viagem.');}
  }
  async travel(dimension:Dimension,viaPortal=false):Promise<void>{
    if(this.starting||!this.player||!this.meta||!this.world||!this.inventory||dimension===this.world.dimension)return;
    if(this.multiplayer&&!this.applyingNetworkTravel){this.multiplayer.dimension(dimension);return;}
    if(!this.inventory.returnCursor()){this.ui.toast('Libere o item em mão antes de viajar.');return;}
    this.starting=true;this.pause('loading');
    try{
      this.dimensionStates[this.world.dimension]=this.dimensionSnapshot();await this.save(false);
      const state=this.dimensionStates[dimension],containers=this.containers?.serialize()??[],playerState=this.player.serialize(),sourceGeneration=this.world.generationVersion;
      this.audio.changeWorld();this.portal?.dispose();this.portal=undefined;this.simulation?.dispose();this.containers?.dispose();this.mobs?.dispose();this.mobs=undefined;this.drops?.dispose();this.projectiles?.clear();this.world.dispose();this.view.clearWorld();
      const world=new VoxelWorld(this.meta.seed,state?.edits??[],state?.displacedWater,state?.fluids??[],state?.generationVersion??sourceGeneration,state?.supports??[],dimension);this.world=world;this.connectWorld(world);
      this.spawn=state?.spawn??world.generator.findSpawn();let position=state?.player?.position??this.spawn;
      world.onInitialProgress=(done,total)=>this.ui.progress(done/total,dimension==='nether'?'Travessia ao Nether':'Voltando à superfície',`${done} de ${total} regiões preparadas`);await world.prepare(position,2);
      this.connectPortal(world);if(viaPortal&&!state)position=this.createArrivalPortal(world,position);
      const player=new Player(world,this.input,this.meta.mode);player.load({...playerState,position:{...position},yaw:state?.player?.yaw??playerState.yaw,pitch:state?.player?.pitch??playerState.pitch});player.distanceWalked=this.stats.distance;
      if(player.mode!=='spectator'&&!player.canOccupy(player.position))player.position=world.findSafeSpawn(this.spawn);player.onDamage=()=>this.ui.damage();this.player=player;this.ui.player=player;
      this.drops=new Drops(this.view.scene,this.view.materials,world,this.view.waterParticles);this.drops.onError=e=>this.fail(e);this.drops.onPickup=(id,n)=>{this.ui.toast(`+${n} ${itemInfo(id).name}`);this.saveDirty=true;};for(const drop of state?.drops??[])this.drops.restore(drop);
      this.connectMobs(world,state?.mobs??[],state?.defeatedMobs??[]);
      this.connectSimulation(world,dimension,state?.falling,state?.fire);
      this.containers=new ContainerSystem(world,containers);this.containers.onDrop=(s,p)=>this.drops?.add(s.id,s.count,p,s.durability);this.ui.container=undefined;
      this.view.perspective.reset();this.starting=false;this.portalCooldown=2.25;this.updateCamera(0);this.saveDirty=true;await this.resume();await this.save(false);
    }catch(e){this.starting=false;this.fail(e);}
  }
  async save(notify:boolean):Promise<void>{
    if(this.multiplayer&&this.player&&this.inventory){this.multiplayer.state({...this.player.serialize(),velocity:{...this.player.velocity},grounded:this.player.grounded,sprinting:this.player.sprinting},this.inventory.serialize(),this.player.mode);if(notify)this.ui.toast('Estado enviado ao servidor.');this.saveDirty=false;return;}
    const snapshot=this.snapshot();if(!snapshot)return;
    this.saveDirty=false;
    this.saveQueue=this.saveQueue.catch(()=>{}).then(()=>this.store.write(snapshot));
    try{await this.saveQueue;this.ui.setText('save-label',`Salvo às ${new Date().toLocaleTimeString('pt-BR',{hour:'2-digit',minute:'2-digit'})}`);if(notify)this.ui.toast('Seu progresso está salvo.');}
    catch(error){this.saveDirty=true;this.ui.toast(error instanceof Error?error.message:'Falha ao salvar o progresso.');}
  }
  private async respawn():Promise<void>{
    if(!this.player||!this.world)return;
    this.ui.show('loading');this.ui.progress(0,'Recomeçando a expedição','Retornando ao ponto inicial.');
    if(!this.world.isLoaded(this.spawn.x,this.spawn.z))await this.world.prepare(this.spawn,2);
    this.player.respawn(this.world.findSafeSpawn(this.spawn));this.multiplayer?.respawn();this.saveDirty=true;this.starting=false;await this.resume();await this.save(false);
  }
  private async quit():Promise<void>{
    if(this.multiplayer){await this.save(false);this.multiplayer.close();location.assign(`${location.origin}/multiplayer`);return;}
    this.pause();await this.save(false);this.portal?.dispose();this.portal=undefined;this.simulation?.dispose();this.simulation=undefined;this.containers?.dispose();this.containers=undefined;this.mobs?.dispose();this.mobs=undefined;this.projectiles?.clear();this.ui.container=undefined;this.audio.reset();this.weather=undefined;this.input.unlock();this.drops?.dispose();this.drops=undefined;this.player=undefined;this.inventory=undefined;this.meta=undefined;this.ui.player=undefined;this.ui.inventory=undefined;this.ui.meta=undefined;
    this.ui.show('loading');this.ui.progress(.45,'Voltando ao horizonte','Seu progresso foi salvo.');
    try{this.ui.worlds=await this.store.list();await this.preparePreview();this.ui.show('title');}catch(e){this.fail(e);}
  }
  private async deleteWorld(id:string):Promise<void>{
    const w=this.ui.worlds.find(w=>w.id===id);if(!w||!window.confirm(`Excluir o mundo “${w.name}” e seu progresso neste navegador?`))return;
    try{await this.store.delete(id);this.ui.worlds=await this.store.list();this.ui.show('worlds');}catch(e){this.ui.toast(String(e));}
  }
  private exportWorld():void{
    const save=this.snapshot();if(!save)return;
    const blob=new Blob([JSON.stringify(save,null,2)],{type:'application/json'}),url=URL.createObjectURL(blob),a=document.createElement('a');a.href=url;a.download=`fronteira-${save.name.replace(/[^a-zA-Z0-9_-]/g,'_')}.json`;a.click();setTimeout(()=>URL.revokeObjectURL(url),1000);this.ui.toast('Arquivo de backup exportado.');
  }
  private async fullscreen():Promise<void>{
    try{
      if(document.fullscreenElement)await document.exitFullscreen();
      else if(document.documentElement.requestFullscreen)await document.documentElement.requestFullscreen();
      else this.ui.toast('Tela cheia não está disponível neste navegador.');
    }catch{this.ui.toast('Toque ou clique em Tela cheia para abrir neste navegador.');}
  }
  private updateDebug():void{
    const p=this.player?.position??{x:this.previewCenter.x,y:this.previewCenter.y,z:this.previewCenter.z},info=this.view.renderer.info;
    this.ui.debug(`FRONTEIRA / DIAGNÓSTICO\nFPS: ${this.fps.toFixed(0)}  |  frame: ${this.frameMs.toFixed(1)} ms\nXYZ: ${p.x.toFixed(2)} / ${p.y.toFixed(2)} / ${p.z.toFixed(2)}\nChunk: ${chunkCoord(p.x)}, ${chunkCoord(p.z)}\nSeed: ${this.world?.seed}\nModo: ${this.player?.mode??'panorama'}  |  voo: ${this.player?.flying?'sim':'não'}\nChunks: ${this.world?.chunks.size??0}  |  fila: ${this.world?.pool.pending??0}\nBlock updates: ${this.simulation?.queue.size??0}  |  tick: ${(this.simulation?.tickMilliseconds??0).toFixed(2)} ms\nBlocos caindo: ${this.simulation?.falling.length??0}  |  chuva: ${((this.weather?.state.intensity??0)*100).toFixed(0)}%\nMobs ativos: ${this.mobs?.count??0}\nTriângulos: ${info.render.triangles.toLocaleString('pt-BR')}\nDraw calls: ${info.render.calls}  |  geometrias: ${info.memory.geometries}\nVoxels: ${(this.world?.voxelCount??0).toLocaleString('pt-BR')}\nMemória CPU aproximada: ${((this.world?.memoryBytes??0)/1048576).toFixed(1)} MB\nDireção: ${this.player?((this.player.yaw*180/Math.PI)%360).toFixed(0):0}°\nAlterações: ${this.world?.edits.size??0}  |  drops: ${this.drops?.count??0}`,this.debugEnabled);
  }
  private fail(error:unknown):void{console.error(error);this.input.unlock();this.ui.error=error instanceof Error?error.message:String(error);this.ui.show('error');}
}
