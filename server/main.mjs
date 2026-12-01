#!/usr/bin/env node
import http from'node:http';
import crypto from'node:crypto';
import{appendFileSync,mkdirSync,writeFileSync}from'node:fs';
import path from'node:path';
import process from'node:process';
import readline from'node:readline';
import{fileURLToPath}from'node:url';
import{acceptWebSocket}from'./websocket.mjs';
import{RelayHostConnector}from'./relay.mjs';
import{ServerStorage}from'./storage.mjs';
import{PROTOCOL_VERSION,PLAYER_LIMIT,WORLD_HEIGHT,WORLD_LIMIT,cleanName,cleanText,finite,integer,keyForEdit,validDimension,validInventory,validMode,validPlayerState}from'./protocol.mjs';

const here=path.dirname(fileURLToPath(import.meta.url)),root=path.resolve(here,'..');
const SERVER_VERSION='1.3.0';
const now=()=>Date.now();
const id=()=>crypto.randomUUID();
const clone=value=>structuredClone(value);
const emptyInventory=()=>({slots:Array.from({length:36},()=>null),selected:0,cursor:null,offhand:null,crafting:Array.from({length:9},()=>null),armor:Array.from({length:4},()=>null)});
const defaultPlayer=name=>({name,dimension:'overworld',mode:'survival',position:{x:.5,y:50,z:.5},yaw:0,pitch:0,health:20,hunger:20,breath:20,flying:false,crouching:false,velocity:{x:0,y:0,z:0},grounded:false,sprinting:false,inventory:emptyInventory(),lastSeen:now()});
const publicPlayer=client=>({id:client.id,name:client.name,operator:client.operator,dimension:client.state.dimension,mode:client.state.mode,position:client.state.position,yaw:client.state.yaw,pitch:client.state.pitch,health:client.state.health,hunger:client.state.hunger,breath:client.state.breath,flying:client.state.flying,crouching:client.state.crouching,velocity:client.state.velocity,grounded:client.state.grounded,sprinting:client.state.sprinting,armor:(client.state.inventory?.armor??[null,null,null,null]).map(s=>s?.id??null)});
const html=value=>String(value).replace(/[&<>"']/g,char=>({'&':'&amp;','<':'&lt;','>':'&gt;','"':'&quot;',"'":'&#39;'}[char]));

class WindowLimit{
  constructor(limit,period){this.limit=limit;this.period=period;this.started=now();this.count=0;}
  take(){const time=now();if(time-this.started>this.period){this.started=time;this.count=0;}return++this.count<=this.limit;}
}

export class MultiplayerServer{
  clients=new Map();edits=new Map();dirty=false;closed=false;leaders={overworld:'',nether:''};lastTick=now();savePromise=Promise.resolve();timers=[];relay=undefined;
  constructor(options={}){this.options=options;const data=options.dataDir??path.join(root,'server-data'),config=options.configPath??path.join(root,'server-config.json');this.storage=new ServerStorage(data,config);this.logPath=path.join(this.storage.root,'logs','latest.log');}
  log(level,message,thread='Server thread'){
    const stamp=new Date().toLocaleTimeString('en-GB',{hour12:false}),line=`[${stamp}] [${thread}/${level}]: ${message}`;console.log(line);try{appendFileSync(this.logPath,`${line}\n`);}catch{/* logging must never stop the server */}
  }
  async start(){
    const started=now();mkdirSync(path.dirname(this.logPath),{recursive:true});writeFileSync(this.logPath,'');this.log('INFO',`Starting Fronteira dedicated server version ${SERVER_VERSION}`);this.log('INFO','Loading server properties');
    const loaded=await this.storage.load();this.config={...loaded.config,...this.options.config};this.world=loaded.world;const roomCode=String(this.options.roomCode??process.env.FRONTEIRA_ROOM_CODE??'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,6);if(roomCode.length===6)this.config.inviteCode=roomCode;
    this.log('INFO',`Preparing level "${this.world.name}" (seed: ${this.world.seed})`);
    this.world.mode=validMode(this.world.mode)?this.world.mode:'survival';for(const edit of this.world.edits)this.edits.set(keyForEdit(edit[0],edit[1],edit[2],edit[3]),edit);
    this.http=http.createServer((request,response)=>this.httpRequest(request,response));this.http.on('upgrade',(request,socket,head)=>{
      const url=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`);if(url.pathname!=='/play'){socket.destroy();return;}acceptWebSocket(request,socket,head,(peer,req)=>this.accept(peer,req));
    });
    await new Promise((resolve,reject)=>{this.http.once('error',reject);this.http.listen(this.config.port,this.config.host,()=>resolve());});
    const address=this.http.address();this.port=typeof address==='object'&&address?address.port:this.config.port;
    this.timers.push(setInterval(()=>this.tick(),250),setInterval(()=>this.flush(),5000),setInterval(()=>this.backup(),Math.max(1,this.config.backupMinutes)*60000),setInterval(()=>this.heartbeat(),15000));
    const relayUrl=String(this.options.relayUrl??process.env.FRONTEIRA_RELAY_HOST_URL??'');if(relayUrl){this.relay=new RelayHostConnector(relayUrl,(peer,request)=>this.accept(peer,request),(level,message)=>this.log(level,message,'Relay thread'));void this.relay.start();}
    this.log('INFO',`Listening on ${this.config.host}:${this.port}`);this.log('INFO',`Done (${((now()-started)/1000).toFixed(3)}s)! For help, type "help"`);
    return this;
  }
  httpRequest(request,response){
    const url=new URL(request.url??'/',`http://${request.headers.host??'localhost'}`);response.setHeader('Cache-Control','no-store');response.setHeader('X-Content-Type-Options','nosniff');
    if(url.pathname==='/health'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({ok:true,protocol:PROTOCOL_VERSION,players:this.clients.size,uptime:process.uptime()}));return;}
    if(url.pathname==='/status'){response.writeHead(200,{'Content-Type':'application/json'});response.end(JSON.stringify({name:this.config.name,players:this.clients.size,maxPlayers:this.config.maxPlayers,mode:this.world.mode,generationVersion:this.world.generationVersion,message:this.config.messageOfTheDay}));return;}
    const body=`<!doctype html><html lang="pt-BR"><meta charset="utf-8"><meta name="viewport" content="width=device-width"><title>${html(this.config.name)}</title><style>body{font:16px system-ui;background:#121711;color:#edf0e8;margin:0;padding:40px}main{max-width:640px;margin:auto}h1{font-size:28px}p{line-height:1.6;color:#bdc6b8}</style><main><h1>${html(this.config.name)}</h1><p>Servidor de Fronteira em execução.</p><p>${this.clients.size}/${this.config.maxPlayers} jogadores conectados.</p></main>`;response.writeHead(200,{'Content-Type':'text/html; charset=utf-8','Content-Security-Policy':"default-src 'none'; style-src 'unsafe-inline'; base-uri 'none'"});response.end(body);
  }
  accept(peer,request){
    if(this.clients.size>=Math.min(PLAYER_LIMIT,this.config.maxPlayers)){peer.send({type:'ERROR',code:'FULL',message:'O servidor está cheio.'});peer.close(1008,'Servidor cheio');return;}
    const client={peer,id:id(),name:'',operator:false,authenticated:false,connected:true,state:null,reconnectToken:'',lastStateAt:now(),lastPong:now(),movementSync:'join',lastMovementWarning:0,disconnectTimer:undefined,ip:String(request.socket.remoteAddress??''),limits:{chat:new WindowLimit(4,4000)}};
    const helloTimer=setTimeout(()=>{if(!client.authenticated)peer.close(1008,'Identificação não recebida');},8000);peer.on('pong',()=>client.lastPong=now());peer.on('message',message=>this.message(client,message));peer.once('close',(code,reason)=>{clearTimeout(helloTimer);this.disconnect(client,Number(code)||1006,String(reason||'Transporte encerrado'));});peer.on('error',error=>this.log('WARN',`Connection error: ${error.message}`));
  }
  message(client,message){
    if(!client.authenticated){if(message?.type!=='HELLO')return client.peer.close(1008,'Identificação obrigatória');this.hello(client,message);return;}
    switch(message?.type){
      case'STATE':this.playerState(client,message);break;
      case'BLOCK_ACTION':this.blockAction(client,message);break;
      case'BLOCK_BATCH':this.blockActions(client,message.edits);break;
      case'CHAT':this.chat(client,message.text);break;
      case'CONTAINER_STATE':this.containerState(client,message.container);break;
      case'MOB_DAMAGE':this.mobDamage(client,message);break;
      case'DIMENSION':this.dimension(client,message.dimension);break;
      case'AUTHORITY_STATE':this.authorityState(client,message);break;
      case'PING':client.lastPong=now();client.peer.send({type:'PONG',at:message.at,serverAt:now()});break;
      case'RESPAWN':client.state.health=20;client.state.hunger=20;client.state.breath=20;client.movementSync='respawn';client.lastStateAt=now();this.log('INFO',`${client.name} respawned`);this.mark();break;
    }
  }
  hello(client,message){
    if(message.protocol!==PROTOCOL_VERSION){client.peer.send({type:'ERROR',code:'VERSION',message:`Versão incompatível. Servidor: ${PROTOCOL_VERSION}.`});return client.peer.close(1008,'Versão incompatível');}
    const name=cleanName(message.name);if(name.length<2){client.peer.send({type:'ERROR',code:'NAME',message:'Use um nome com pelo menos 2 caracteres.'});return client.peer.close(1008,'Nome inválido');}
    if(String(message.inviteCode??'')!==String(this.config.inviteCode)){client.peer.send({type:'ERROR',code:'INVITE',message:'Código de convite incorreto.'});return client.peer.close(1008,'Convite incorreto');}
    if(this.config.bannedPlayers.map(value=>String(value).toLocaleLowerCase()).includes(name.toLocaleLowerCase())){client.peer.send({type:'ERROR',code:'BANNED',message:'Este jogador foi bloqueado neste servidor.'});return client.peer.close(1008,'Bloqueado');}
    if(this.config.whitelist&&!this.config.allowedPlayers.map(value=>String(value).toLocaleLowerCase()).includes(name.toLocaleLowerCase())){client.peer.send({type:'ERROR',code:'WHITELIST',message:'Seu nome não está na lista de acesso.'});return client.peer.close(1008,'Sem acesso');}
    const requested=cleanText(message.reconnectToken,100),sameName=[...this.clients.values()].find(other=>other.name.toLocaleLowerCase()===name.toLocaleLowerCase()),resuming=sameName&&requested&&sameName.reconnectToken===requested?sameName:null;
    if(sameName&&!resuming){client.peer.send({type:'ERROR',code:'NAME_USED',message:'Esse nome já está conectado.'});return client.peer.close(1008,'Nome em uso');}
    if(resuming){clearTimeout(resuming.disconnectTimer);this.clients.delete(resuming.id);resuming.authenticated=false;resuming.peer.close(1012,'Sessão retomada em outra conexão');client.id=resuming.id;this.log('INFO',`${name} resumed the previous session without leaving the world`);}
    const saved=resuming?clone(resuming.state):requested&&this.world.players[requested];client.reconnectToken=resuming?.reconnectToken||(saved?requested:crypto.randomBytes(24).toString('base64url'));client.name=name;
    client.operator=String(message.adminToken??'')===String(this.config.adminToken)||resuming?.operator===true||saved?.operator===true||this.config.firstPlayerOperator&&this.clients.size===0&&Object.keys(this.world.players).length===0;
    client.state={...defaultPlayer(name),...(saved??{}),name,mode:saved?.mode??this.world.mode,position:{...(saved?.position??{x:.5,y:50,z:.5})},velocity:{x:0,y:0,z:0},inventory:validInventory(saved?.inventory)?saved.inventory:emptyInventory()};
    client.state.dimension=validDimension(client.state.dimension)?client.state.dimension:'overworld';client.authenticated=true;this.clients.set(client.id,client);this.rebalanceLeaders();
    const dimension=client.state.dimension;client.peer.send({type:'WELCOME',protocol:PROTOCOL_VERSION,id:client.id,reconnectToken:client.reconnectToken,operator:client.operator,leader:client.id===this.leaders[dimension],server:{name:this.config.name,message:this.config.messageOfTheDay,maxPlayers:this.config.maxPlayers},world:{name:this.world.name,seed:this.world.seed,mode:this.world.mode,generationVersion:this.world.generationVersion,time:this.world.time,weather:this.world.weather,edits:this.world.edits,containers:this.world.containers,mobs:this.world.mobsByDimension[dimension]??[],defeatedMobs:this.world.defeatedByDimension[dimension]??[]},player:clone(client.state)});
    if(!resuming){this.broadcast({type:'SYSTEM',message:`${name} entrou no mundo.`},client.id);this.broadcast({type:'PRESENCE',event:'join',player:publicPlayer(client)});this.log('INFO',`${name} joined the game (${this.clients.size}/${this.config.maxPlayers})`);}this.mark();
  }
  playerState(client,message){
    if(!validPlayerState(message.player))return;
    const state=message.player,time=now(),elapsed=Math.min(2,Math.max(.05,(time-client.lastStateAt)/1000)),dx=state.position.x-client.state.position.x,dy=state.position.y-client.state.position.y,dz=state.position.z-client.state.position.z,horizontal=Math.hypot(dx,dz),vertical=Math.abs(dy),freeFlight=client.operator||client.state.mode==='creative'||client.state.mode==='spectator'||state.flying===true,maxHorizontal=Math.max(freeFlight?48:24,elapsed*(freeFlight?144:96)),maxVertical=Math.max(freeFlight?48:20,elapsed*(freeFlight?144:96)),synchronizing=client.movementSync!=='';
    if(!synchronizing&&(horizontal>maxHorizontal||vertical>maxVertical)){if(time-client.lastMovementWarning>1000){client.lastMovementWarning=time;client.peer.send({type:'TELEPORT',position:client.state.position,reason:'Movimento rejeitado pelo servidor.'});this.log('WARN',`${client.name} moved too quickly (${horizontal.toFixed(2)} horizontal, ${vertical.toFixed(2)} vertical)`);}client.lastStateAt=time;return;}
    const wasAlive=client.state.health>0;client.movementSync='';client.lastStateAt=time;Object.assign(client.state,{position:{...state.position},yaw:state.yaw,pitch:state.pitch,health:state.health,hunger:state.hunger,breath:state.breath,flying:state.flying===true,crouching:state.crouching===true,grounded:state.grounded===true,sprinting:state.sprinting===true,velocity:state.velocity&&finite(state.velocity.x,-50,50)&&finite(state.velocity.y,-50,50)&&finite(state.velocity.z,-50,50)?{...state.velocity}:{x:0,y:0,z:0}});
    if(wasAlive&&client.state.health<=0){this.log('INFO',`${client.name} died`);this.broadcast({type:'SYSTEM',message:`${client.name} morreu.`});}
    if(validInventory(message.inventory))client.state.inventory=clone(message.inventory);if(validMode(message.mode))client.state.mode=message.mode;client.state.lastSeen=now();this.mark();
  }
  blockAction(client,message){this.blockActions(client,[message]);}
  blockActions(client,messages){
    if(!Array.isArray(messages)||!messages.length||!client.operator&&client.state.mode==='spectator')return;const accepted=[],p=client.state.position,leader=client.id===this.leaders[client.state.dimension],reach=leader?32:8;
    for(const message of messages.slice(0,512)){
      const{x,y,z,id:block}=message??{};if(!integer(x,-WORLD_LIMIT,WORLD_LIMIT)||!integer(y,1,WORLD_HEIGHT-1)||!integer(z,-WORLD_LIMIT,WORLD_LIMIT)||!integer(block,0,4096)||!validDimension(message?.dimension))continue;
      if(!client.operator&&(message.dimension!==client.state.dimension||Math.hypot(x+.5-p.x,y+.5-p.y,z+.5-p.z)>reach))continue;
      const key=keyForEdit(message.dimension,x,y,z),existing=this.edits.get(key),revision=(existing?.[5]??0)+1,edit=[message.dimension,x,y,z,block,revision];this.edits.set(key,edit);accepted.push({dimension:message.dimension,x,y,z,id:block,revision,by:client.id});
    }
    if(!accepted.length)return;this.world.edits=[...this.edits.values()];if(accepted.length===1)this.broadcast({type:'BLOCK_EDIT',...accepted[0]});else this.broadcast({type:'BLOCK_EDITS',edits:accepted});this.mark();
  }
  dimension(client,dimension){if(!validDimension(dimension))return;client.state.dimension=dimension;client.state.position={x:.5,y:dimension==='nether'?40:50,z:.5};client.movementSync='dimension';client.lastStateAt=now();this.rebalanceLeaders();client.peer.send({type:'TELEPORT',dimension,position:client.state.position,mobs:this.world.mobsByDimension[dimension]??[],defeatedMobs:this.world.defeatedByDimension[dimension]??[],reason:`Viajando para ${dimension==='nether'?'o Nether':'a superfície'}.`});this.log('INFO',`${client.name} travelled to ${dimension}`);this.mark();}
  authorityState(client,message){
    const data=message.world;if(!data||!validDimension(data.dimension)||client.state.dimension!==data.dimension||(!client.operator&&client.id!==this.leaders[data.dimension])||Buffer.byteLength(JSON.stringify(data))>512*1024)return;
    if(Array.isArray(data.mobs)&&data.mobs.length<=64)this.world.mobsByDimension[data.dimension]=clone(data.mobs);if(Array.isArray(data.defeatedMobs)&&data.defeatedMobs.length<=4096)this.world.defeatedByDimension[data.dimension]=data.defeatedMobs.map(value=>cleanText(value,120));
    if(Array.isArray(data.containers)&&data.containers.length<=2048)this.world.containers=clone(data.containers);if(data.weather&&finite(data.weather.remaining,0,1e7)&&finite(data.weather.intensity,0,1))this.world.weather=clone(data.weather);this.mark();
  }
  containerState(client,container){
    if(!container||!validDimension(container.dimension)||!integer(container.x,-WORLD_LIMIT,WORLD_LIMIT)||!integer(container.y,1,WORLD_HEIGHT-1)||!integer(container.z,-WORLD_LIMIT,WORLD_LIMIT)||!['chest','furnace'].includes(container.kind)||!Array.isArray(container.slots)||container.slots.length>(container.kind==='chest'?27:3))return;
    const p=client.state.position;if(!client.operator&&(container.dimension!==client.state.dimension||Math.hypot(container.x+.5-p.x,container.y+.5-p.y,container.z+.5-p.z)>8))return;
    const clean=clone(container),key=`${container.dimension}:${container.x},${container.y},${container.z}`,index=this.world.containers.findIndex(value=>`${value.dimension}:${value.x},${value.y},${value.z}`===key);if(index>=0)this.world.containers[index]=clean;else this.world.containers.push(clean);this.broadcast({type:'CONTAINER_STATE',container:clean,by:client.id});this.mark();
  }
  mobDamage(client,message){
    const mobs=this.world.mobsByDimension[client.state.dimension]??[],mob=mobs.find(value=>value.id===String(message.id));if(!mob||!finite(message.amount,.1,1000)||!message.source||!finite(message.source.x,-WORLD_LIMIT,WORLD_LIMIT)||!finite(message.source.y,-16,WORLD_HEIGHT+16)||!finite(message.source.z,-WORLD_LIMIT,WORLD_LIMIT))return;
    if(!client.operator&&Math.hypot(mob.position.x-client.state.position.x,mob.position.y-client.state.position.y,mob.position.z-client.state.position.z)>48)return;
    mob.health-=message.amount;this.broadcast({type:'MOB_DAMAGE',id:mob.id,amount:message.amount,source:message.source,by:client.id});if(mob.health<=0){this.world.mobsByDimension[client.state.dimension]=mobs.filter(value=>value.id!==mob.id);this.world.defeatedByDimension[client.state.dimension]=[...new Set([...(this.world.defeatedByDimension[client.state.dimension]??[]),mob.spawnKey])];}this.mark();
  }
  chat(client,value){
    if(!client.limits.chat.take()){client.peer.send({type:'SYSTEM',message:'Espere um pouco antes de enviar outra mensagem.'});return;}const text=cleanText(value,180);if(!text)return;if(text.startsWith('/')){this.command(client,text);return;}this.broadcast({type:'CHAT',id:client.id,name:client.name,text,at:now()});
  }
  command(client,line){
    const parts=line.slice(1).trim().split(/\s+/),command=(parts.shift()??'').toLowerCase();
    if(command==='list'){client.peer.send({type:'SYSTEM',message:`Conectados: ${[...this.clients.values()].map(value=>value.name).join(', ')||'ninguém'}.`});return;}
    if(command==='seed'){client.peer.send({type:'SYSTEM',message:`Seed: ${this.world.seed}`});return;}
    if(!client.operator){client.peer.send({type:'SYSTEM',message:'Esse comando exige permissão de operador.'});return;}
    if(command==='save'){void this.flush(true);client.peer.send({type:'SYSTEM',message:'Mundo salvo.'});return;}
    if(command==='say'){const text=cleanText(parts.join(' '),180);if(text)this.broadcast({type:'SYSTEM',message:text});return;}
    if(command==='time'&&parts[0]==='set'){const values={day:.3,noon:.5,night:.8,midnight:0},value=values[parts[1]]??Number(parts[1]);if(finite(value,0,1)){this.world.time=value;this.broadcast({type:'SYSTEM',message:`Horário alterado por ${client.name}.`});this.mark();}return;}
    if(command==='tp'&&parts.length===3){const position={x:Number(parts[0]),y:Number(parts[1]),z:Number(parts[2])};if(!finite(position.x,-WORLD_LIMIT,WORLD_LIMIT)||!finite(position.y,1,WORLD_HEIGHT-1)||!finite(position.z,-WORLD_LIMIT,WORLD_LIMIT))return client.peer.send({type:'SYSTEM',message:'Use /tp <x> <y> <z>.'});client.state.position=position;client.movementSync='teleport';client.lastStateAt=now();client.peer.send({type:'TELEPORT',position,reason:'Teleporte administrativo.'});this.log('INFO',`${client.name} teleported to ${position.x}, ${position.y}, ${position.z}`);this.mark();return;}
    if(command==='gamemode'&&validMode(parts[0])){client.state.mode=parts[0];client.peer.send({type:'GAMEMODE',mode:parts[0]});this.mark();return;}
    if(command==='dimension'&&validDimension(parts[0])){this.dimension(client,parts[0]);return;}
    if(['kick','ban'].includes(command)){const target=[...this.clients.values()].find(value=>value.name.toLocaleLowerCase()===String(parts[0]??'').toLocaleLowerCase());if(!target)return client.peer.send({type:'SYSTEM',message:'Jogador não encontrado.'});if(command==='ban'){this.config.bannedPlayers=[...new Set([...this.config.bannedPlayers,target.name])];void this.storage.atomic(this.storage.configPath,this.config);}this.log('INFO',`${client.name} ${command==='ban'?'banned':'kicked'} ${target.name}`);target.peer.send({type:'ERROR',code:command.toUpperCase(),message:command==='ban'?'Você foi bloqueado neste servidor.':'Você foi removido deste servidor.'});target.peer.close(1008,command);return;}
    if(command==='whitelist'&&['on','off'].includes(parts[0])){this.config.whitelist=parts[0]==='on';void this.storage.atomic(this.storage.configPath,this.config);this.log('INFO',`${client.name} turned the whitelist ${parts[0]}`);this.broadcast({type:'SYSTEM',message:`Lista de acesso ${this.config.whitelist?'ativada':'desativada'}.`});return;}
    client.peer.send({type:'SYSTEM',message:'Comandos: /list, /seed, /save, /say, /time set, /tp, /dimension, /gamemode, /kick, /ban, /whitelist.'});
  }
  tick(){
    const time=now(),dt=Math.min(1,(time-this.lastTick)/1000);this.lastTick=time;this.world.time=(this.world.time+dt/1200)%1;const weather=this.world.weather;weather.remaining-=dt;if(weather.remaining<=0){weather.raining=!weather.raining;weather.remaining=weather.raining?300+Math.random()*600:900+Math.random()*1800;weather.event=(weather.event??0)+1;}weather.intensity=Math.max(0,Math.min(1,weather.intensity+(weather.raining?1:-1)*dt/18));
    const players=[...this.clients.values()].map(publicPlayer);for(const client of this.clients.values()){const dimension=client.state.dimension;client.peer.send({type:'SNAPSHOT',at:time,time:this.world.time,weather,leaderId:this.leaders[dimension],players,mobs:this.world.mobsByDimension[dimension]??[]});}
  }
  heartbeat(){for(const client of this.clients.values())if(client.connected){if(now()-client.lastPong>75000)client.peer.close(1001,'Conexão inativa');else client.peer.ping();}}
  rebalanceLeaders(){for(const dimension of['overworld','nether']){const current=this.clients.get(this.leaders[dimension]);if(!current||!current.connected||current.state.dimension!==dimension)this.leaders[dimension]=[...this.clients.values()].find(client=>client.connected&&client.state.dimension===dimension)?.id??'';}for(const client of this.clients.values())if(client.connected)client.peer.send({type:'LEADER',leader:client.id===this.leaders[client.state.dimension]});}
  disconnect(client,code=1006,reason='Transporte encerrado'){
    if(!client.authenticated)return;client.connected=false;const detail=`code ${code}${reason?`: ${reason}`:''}`;
    if(this.closed||code===1000||code===1008){this.leave(client,detail);return;}
    clearTimeout(client.disconnectTimer);client.disconnectTimer=setTimeout(()=>this.leave(client,detail),12000);this.rebalanceLeaders();this.log('WARN',`${client.name} transport interrupted (${detail}); keeping the session for 12s`);
  }
  leave(client,detail='session ended'){clearTimeout(client.disconnectTimer);if(!client.authenticated||!this.clients.delete(client.id))return;client.authenticated=false;client.state.lastSeen=now();client.state.operator=client.operator;this.world.players[client.reconnectToken]=clone(client.state);this.rebalanceLeaders();this.broadcast({type:'PRESENCE',event:'leave',id:client.id,name:client.name});this.broadcast({type:'SYSTEM',message:`${client.name} saiu do mundo.`});this.mark();this.log('INFO',`${client.name} left the game (${detail}; ${this.clients.size}/${this.config.maxPlayers})`);}
  broadcast(message,except=''){for(const client of this.clients.values())if(client.id!==except)client.peer.send(message);}
  mark(){this.dirty=true;}
  async flush(force=false){if(!this.dirty&&!force)return;for(const client of this.clients.values()){client.state.lastSeen=now();this.world.players[client.reconnectToken]=clone(client.state);}this.world.edits=[...this.edits.values()];this.dirty=false;this.savePromise=this.savePromise.catch(()=>{}).then(()=>this.storage.save(this.world));await this.savePromise;}
  async backup(){try{await this.flush(true);const file=await this.storage.backup(this.world,this.config.maxBackups);this.log('INFO',`Created backup ${file}`);}catch(error){this.log('ERROR',`Backup failed: ${error instanceof Error?error.message:String(error)}`);}}
  async stop(){if(this.closed)return;this.closed=true;this.log('INFO','Stopping server');for(const timer of this.timers)clearInterval(timer);await this.relay?.stop();for(const client of this.clients.values())client.peer.close(1001,'Servidor encerrado');await this.flush(true);await new Promise(resolve=>this.http.close(()=>resolve()));this.log('INFO','Saving players and world complete');}
}

async function cli(){
  const check=process.argv.includes('--check'),server=new MultiplayerServer();await server.start();if(check){await server.stop();console.log('Configuração e armazenamento verificados.');return;}
  const input=readline.createInterface({input:process.stdin,output:process.stdout});input.on('line',line=>{const text=cleanText(line,200);if(text==='stop')void server.stop().then(()=>process.exit(0));else if(text==='save')void server.flush(true).then(()=>server.log('INFO','Saved the world'));else if(text==='backup')void server.backup();else if(text==='list')server.log('INFO',`Players online: ${[...server.clients.values()].map(client=>client.name).join(', ')||'none'}`);else if(text==='help')server.log('INFO','Commands: help, list, save, backup, stop, or type a message to broadcast');else if(text){server.log('INFO',`[Server] ${text}`);server.broadcast({type:'SYSTEM',message:text});}});
  const shutdown=()=>void server.stop().then(()=>process.exit(0));process.on('SIGINT',shutdown);process.on('SIGTERM',shutdown);
}
if(path.resolve(process.argv[1]??'')===fileURLToPath(import.meta.url))void cli().catch(error=>{console.error(error);process.exitCode=1;});

