import type { InventoryState } from '../inventory/inventory';
import type { GameMode } from '../player/gamemode';
import type { ContainerData } from '../containers/containers';
import type { MobState } from '../entities/mob-types';
import type { WeatherState } from '../weather/weather';
import type { Dimension } from '../world/types';
import type { Vec3 } from '../utils/math';
import { MULTIPLAYER_PROTOCOL,type ClientPlayerState,type ConnectionOptions,type MultiplayerWelcome,type NetworkBlockEdit,type NetworkSnapshot,type ServerMessage } from './protocol';

type Status='connecting'|'connected'|'reconnecting'|'closed';
type RelayMessage={type:'RELAY_WAIT'}|{type:'RELAY_RESUME'}|{type:'RELAY_PING';at?:number};
export class MultiplayerClient {
  socket?:WebSocket;welcome?:MultiplayerWelcome;status:Status='closed';latency=0;leader=false;
  onStatus:(status:Status,message:string)=>void=()=>{};
  onSnapshot:(snapshot:NetworkSnapshot)=>void=()=>{};
  onBlock:(edit:NetworkBlockEdit)=>void=()=>{};
  onChat:(message:Extract<ServerMessage,{type:'CHAT'|'SYSTEM'}>)=>void=()=>{};
  onContainer:(container:ContainerData)=>void=()=>{};
  onMobDamage:(id:string,amount:number,source:Vec3)=>void=()=>{};
  onTeleport:(message:Extract<ServerMessage,{type:'TELEPORT'}>)=>void=()=>{};
  onGamemode:(mode:GameMode)=>void=()=>{};
  onFatal:(message:string)=>void=()=>{};
  private reconnectToken='';private intentional=false;private attempts=0;private pingTimer?:ReturnType<typeof setInterval>;private blockTimer?:ReturnType<typeof setTimeout>;private connectPromise?:Promise<MultiplayerWelcome>;private reconnectPromise?:Promise<void>;private inventoryStamp='';private lastClose='';
  private pendingBlocks=new Map<string,{dimension:Dimension;x:number;y:number;z:number;id:number}>();
  constructor(readonly options:ConnectionOptions){
    const key=this.tokenKey();this.reconnectToken=localStorage.getItem(key)??'';
  }
  private tokenKey():string{return`fronteira-mp:${this.options.server}:${this.options.name.toLocaleLowerCase()}`;}
  static normalizeURL(value:string):string{
    const raw=value.trim();if(!raw)throw new Error('Informe o endereço do servidor.');
    const url=new URL(/^wss?:\/\//i.test(raw)?raw:/^https?:\/\//i.test(raw)?raw.replace(/^http/i,'ws'):`wss://${raw}`);
    if(!url.pathname||url.pathname==='/')url.pathname='/play';url.hash='';return url.toString();
  }
  connect():Promise<MultiplayerWelcome>{if(this.connectPromise)return this.connectPromise;this.intentional=false;this.connectPromise=this.open(false).finally(()=>{this.connectPromise=undefined;});return this.connectPromise;}
  private open(reconnect:boolean):Promise<MultiplayerWelcome>{
    this.status=reconnect?'reconnecting':'connecting';if(!reconnect)this.onStatus(this.status,'Abrindo conexão segura…');
    return new Promise((resolve,reject)=>{
      let settled=false,welcomed=false;const socket=new WebSocket(MultiplayerClient.normalizeURL(this.options.server));this.socket=socket;
      const hello=()=>socket.send(JSON.stringify({type:'HELLO',protocol:MULTIPLAYER_PROTOCOL,name:this.options.name,inviteCode:this.options.inviteCode,adminToken:this.options.adminToken??'',reconnectToken:this.reconnectToken}));
      const timeout=setTimeout(()=>{if(!settled&&this.socket===socket){settled=true;socket.close();reject(new Error('O servidor demorou demais para responder.'));}},20000);
      socket.addEventListener('open',()=>{if(this.socket===socket)hello();else socket.close();});
      socket.addEventListener('message',event=>{if(this.socket!==socket)return;let message:ServerMessage|RelayMessage;try{message=JSON.parse(String(event.data))as ServerMessage|RelayMessage;}catch{return;}
        if(message.type==='RELAY_WAIT'){this.status='reconnecting';this.stopPing();this.onStatus('reconnecting','O host está retomando a conexão…');return;}
        if(message.type==='RELAY_RESUME'){this.status='reconnecting';this.onStatus('reconnecting','Retomando o mundo…');hello();return;}
        if(message.type==='RELAY_PING'){socket.send(JSON.stringify({type:'RELAY_PONG',at:message.at??0}));return;}
        if(message.type==='WELCOME'){
          clearTimeout(timeout);settled=true;welcomed=true;this.welcome=message;this.reconnectToken=message.reconnectToken;this.leader=message.leader;this.attempts=0;this.inventoryStamp='';this.lastClose='';localStorage.setItem(this.tokenKey(),this.reconnectToken);this.status='connected';this.onStatus('connected',`Conectado a ${message.server.name}.`);this.startPing();this.flushBlocks();resolve(message);return;
        }
        if(message.type==='ERROR'){if(!settled){settled=true;clearTimeout(timeout);reject(new Error(message.message));}else this.onFatal(message.message);return;}this.handle(message);
      });
      socket.addEventListener('error',()=>{if(this.socket===socket&&!settled){settled=true;clearTimeout(timeout);reject(new Error('Não foi possível alcançar o servidor. Confira o endereço e se ele está ligado.'));}});
      socket.addEventListener('close',event=>{clearTimeout(timeout);if(this.socket!==socket)return;this.socket=undefined;this.stopPing();this.lastClose=`código ${event.code||1006}${event.reason?` · ${event.reason}`:''}`;if(this.intentional)return;if(!welcomed){if(!settled){settled=true;reject(new Error(`A conexão foi encerrada antes da entrada (${this.lastClose}).`));}return;}void this.reconnect();});
    });
  }
  private handle(message:ServerMessage):void{
    if(message.type==='SNAPSHOT'){this.leader=message.leaderId===this.welcome?.id;this.onSnapshot(message);}
    else if(message.type==='BLOCK_EDIT')this.onBlock(message);
    else if(message.type==='BLOCK_EDITS')for(const edit of message.edits)this.onBlock(edit);
    else if(message.type==='CHAT'||message.type==='SYSTEM')this.onChat(message);
    else if(message.type==='CONTAINER_STATE')this.onContainer(message.container);
    else if(message.type==='MOB_DAMAGE')this.onMobDamage(message.id,message.amount,message.source);
    else if(message.type==='TELEPORT')this.onTeleport(message);
    else if(message.type==='GAMEMODE')this.onGamemode(message.mode);
    else if(message.type==='LEADER')this.leader=message.leader;
    else if(message.type==='PONG')this.latency=Math.max(0,Math.round(performance.now()-message.at));
  }
  private reconnect():Promise<void>{
    if(this.intentional)return Promise.resolve();if(this.reconnectPromise)return this.reconnectPromise;
    this.reconnectPromise=this.reconnectLoop().finally(()=>{this.reconnectPromise=undefined;});return this.reconnectPromise;
  }
  private async reconnectLoop():Promise<void>{
    while(!this.intentional&&this.attempts<8){this.status='reconnecting';this.attempts++;this.onStatus('reconnecting',`Reconectando… tentativa ${this.attempts}/8${this.lastClose?` (${this.lastClose})`:''}`);await new Promise(resolve=>setTimeout(resolve,Math.min(8000,600*2**(this.attempts-1))));try{await this.open(true);return;}catch{/* tenta novamente sem abrir um segundo ciclo */}}
    if(!this.intentional){this.status='closed';this.onFatal(`A conexão caiu${this.lastClose?` (${this.lastClose})`:''}. Confira se o terminal do host continua aberto.`);}
  }
  private startPing():void{this.stopPing();this.pingTimer=setInterval(()=>this.send({type:'PING',at:performance.now()}),5000);}
  private stopPing():void{if(this.pingTimer)clearInterval(this.pingTimer);this.pingTimer=undefined;}
  send(value:unknown):boolean{if(this.socket?.readyState!==WebSocket.OPEN)return false;try{this.socket.send(JSON.stringify(value));return true;}catch{return false;}}
  state(player:ClientPlayerState,inventory:InventoryState,mode:GameMode):void{
    const stamp=JSON.stringify(inventory),changed=stamp!==this.inventoryStamp;
    if(this.send({type:'STATE',player,mode,...(changed?{inventory}:null)}))this.inventoryStamp=stamp;
  }
  block(dimension:Dimension,x:number,y:number,z:number,id:number):void{
    const key=`${dimension}:${x},${y},${z}`;this.pendingBlocks.set(key,{dimension,x,y,z,id});
    if(this.pendingBlocks.size>=128)this.flushBlocks();else if(!this.blockTimer)this.blockTimer=setTimeout(()=>this.flushBlocks(),40);
  }
  private flushBlocks():void{
    if(this.blockTimer)clearTimeout(this.blockTimer);this.blockTimer=undefined;if(!this.pendingBlocks.size)return;
    const entries=[...this.pendingBlocks.entries()].slice(0,256),edits=entries.map(([,edit])=>edit);
    const sent=this.send({type:'BLOCK_BATCH',edits});if(sent)for(const[key,edit]of entries)if(this.pendingBlocks.get(key)===edit)this.pendingBlocks.delete(key);
    if(sent&&this.pendingBlocks.size&&!this.blockTimer)this.blockTimer=setTimeout(()=>this.flushBlocks(),40);
  }
  chat(text:string):void{this.send({type:'CHAT',text});}
  dimension(value:Dimension):void{this.send({type:'DIMENSION',dimension:value});}
  authority(world:{dimension:Dimension;mobs:MobState[];defeatedMobs:string[];containers:ContainerData[];weather:WeatherState}):void{if(this.leader)this.send({type:'AUTHORITY_STATE',world});}
  container(value:ContainerData):void{this.send({type:'CONTAINER_STATE',container:value});}
  mobDamage(id:string,amount:number,source:Vec3):void{this.send({type:'MOB_DAMAGE',id,amount,source});}
  respawn():void{this.send({type:'RESPAWN'});}
  close():void{this.intentional=true;this.status='closed';this.stopPing();if(this.blockTimer)clearTimeout(this.blockTimer);this.blockTimer=undefined;this.pendingBlocks.clear();this.socket?.close(1000,'Saída do jogador');this.socket=undefined;}
}

