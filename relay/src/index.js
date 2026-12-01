const ALPHABET='ABCDEFGHJKLMNPQRSTUVWXYZ';
const ROOM_TTL=12*60*60*1000;
const MAX_PLAYERS=12;
const MAX_MESSAGE_BYTES=288*1024;
const encoder=new TextEncoder();

export const normalizeCode=value=>String(value??'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,6);
export const randomCode=()=>Array.from(crypto.getRandomValues(new Uint8Array(6)),byte=>ALPHABET[byte%ALPHABET.length]).join('');
export const websocketURL=(base,path)=>{const url=new URL(path,base);url.protocol=url.protocol==='http:'?'ws:':'wss:';return url.toString();};
const json=(body,status=200)=>new Response(JSON.stringify(body),{status,headers:{'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'}});
const hash=async value=>[...new Uint8Array(await crypto.subtle.digest('SHA-256',encoder.encode(String(value))))].map(byte=>byte.toString(16).padStart(2,'0')).join('');
const token=()=>{const bytes=crypto.getRandomValues(new Uint8Array(32));return btoa(String.fromCharCode(...bytes)).replace(/\+/g,'-').replace(/\//g,'_').replace(/=+$/,'');};
const timingSafeEqual=(a,b)=>{const left=String(a),right=String(b);if(left.length!==right.length)return false;let mismatch=0;for(let i=0;i<left.length;i++)mismatch|=left.charCodeAt(i)^right.charCodeAt(i);return mismatch===0;};
const clientAddress=request=>request.headers.get('cf-connecting-ip')??'unknown';

export class RoomDirectory{
  constructor(state,env){this.state=state;this.env=env;}
  async fetch(request){
    if(request.method!=='POST')return json({error:'Method not allowed.'},405);const data=await request.json().catch(()=>({})),clientKey=String(data.clientKey??'').slice(0,128),now=Date.now(),key=`rate:${clientKey||'unknown'}`,recent=(await this.state.storage.get(key)??[]).filter(time=>now-Number(time)<60*60*1000);
    if(recent.length>=8)return json({error:'Muitas salas foram criadas nesta conexão. Tente novamente mais tarde.'},429);
    for(let attempt=0;attempt<16;attempt++){const code=randomCode(),room=this.env.ROOMS.get(this.env.ROOMS.idFromName(code)),response=await room.fetch('https://room.internal/create',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({code,expiresAt:now+ROOM_TTL})});if(response.status!==201)continue;recent.push(now);await this.state.storage.put(key,recent);if(!await this.state.storage.getAlarm())await this.state.storage.setAlarm(now+2*60*60*1000);return response;}
    return json({error:'Não foi possível reservar uma sala agora.'},503);
  }
  async alarm(){const now=Date.now(),entries=await this.state.storage.list({prefix:'rate:'}),remove=[],keep=[];for(const[key,times]of entries){const recent=(Array.isArray(times)?times:[]).filter(time=>now-Number(time)<60*60*1000);if(recent.length)keep.push([key,recent]);else remove.push(key);}if(remove.length)await this.state.storage.delete(remove);for(const[key,recent]of keep)await this.state.storage.put(key,recent);if(keep.length)await this.state.storage.setAlarm(now+2*60*60*1000);}
}

export class RoomSession{
  constructor(state,env){this.state=state;this.env=env;}
  sockets(role){return this.state.getWebSockets(role).filter(socket=>socket.readyState===1);}
  attachment(socket){try{return socket.deserializeAttachment()??{};}catch{return{};}}
  host(){return this.sockets('host')[0];}
  player(id){return this.sockets('player').find(socket=>this.attachment(socket).peerId===id);}
  sendHost(message){const host=this.host();if(!host)return false;try{host.send(JSON.stringify(message));return true;}catch{return false;}}
  resumePlayers(host){for(const player of this.sockets('player')){const attachment=this.attachment(player),peerId=String(attachment.peerId??'');if(!peerId)continue;try{host.send(JSON.stringify({kind:'open',peerId,ip:String(attachment.ip??'relay')}));player.send(JSON.stringify({type:'RELAY_RESUME'}));}catch{}}}
  holdPlayers(){for(const player of this.sockets('player'))try{player.send(JSON.stringify({type:'RELAY_WAIT'}));}catch{}}
  async metadata(){return await this.state.storage.get('room');}
  async valid(){const room=await this.metadata();if(!room||room.expiresAt<=Date.now()){if(room)await this.destroy(1001,'Room expired');return null;}return room;}
  async fetch(request){
    const url=new URL(request.url);
    if(url.pathname==='/create'&&request.method==='POST'){
      const existing=await this.valid();if(existing)return json({error:'Room already exists.'},409);const data=await request.json().catch(()=>({})),code=normalizeCode(data.code),hostToken=token(),expiresAt=Math.min(Number(data.expiresAt)||Date.now()+ROOM_TTL,Date.now()+ROOM_TTL);if(code.length!==6)return json({error:'Invalid room code.'},400);await this.state.storage.put('room',{code,hostHash:await hash(hostToken),expiresAt});await this.state.storage.setAlarm(expiresAt);return json({code,hostToken,expiresAt},201);
    }
    const room=await this.valid();if(!room)return json({error:'Sala não encontrada ou expirada.'},404);
    if(url.pathname==='/status'&&request.method==='GET')return json({code:room.code,active:!!this.host(),players:this.sockets('player').length,expiresAt:room.expiresAt});
    if(url.pathname==='/close'&&request.method==='DELETE'){if(!timingSafeEqual(await hash(request.headers.get('x-host-token')??''),room.hostHash))return json({error:'Host token inválido.'},403);await this.destroy(1000,'Room closed');return json({ok:true});}
    if(request.headers.get('upgrade')?.toLowerCase()!=='websocket')return json({error:'WebSocket required.'},426);
    if(url.pathname==='/host'){
      if(!timingSafeEqual(await hash(url.searchParams.get('token')??''),room.hostHash))return json({error:'Host token inválido.'},403);for(const current of this.sockets('host'))try{current.close(1012,'Host replaced');}catch{}const pair=new WebSocketPair(),client=pair[0],server=pair[1];server.serializeAttachment({role:'host'});this.state.acceptWebSocket(server,['host']);this.resumePlayers(server);return new Response(null,{status:101,webSocket:client});
    }
    if(url.pathname==='/play'){
      if(!this.host())return json({error:'O host ainda não está online.'},409);if(this.sockets('player').length>=MAX_PLAYERS)return json({error:'A sala está cheia.'},409);const pair=new WebSocketPair(),client=pair[0],server=pair[1],peerId=crypto.randomUUID(),ip=clientAddress(request);server.serializeAttachment({role:'player',peerId,ip});this.state.acceptWebSocket(server,['player']);this.sendHost({kind:'open',peerId,ip});return new Response(null,{status:101,webSocket:client});
    }
    return json({error:'Not found.'},404);
  }
  webSocketMessage(socket,message){
    const attachment=this.attachment(socket);if(typeof message!=='string'||encoder.encode(message).byteLength>MAX_MESSAGE_BYTES){try{socket.close(1009,'Message too large');}catch{}return;}
    if(attachment.role==='host'){let envelope;try{envelope=JSON.parse(message);}catch{return;}if(envelope.kind==='host-ping'){try{socket.send(JSON.stringify({kind:'host-pong',at:envelope.at}));}catch{}return;}const peerId=String(envelope.peerId??''),player=this.player(peerId);if(!player)return;if(envelope.kind==='send'&&typeof envelope.data==='string'&&encoder.encode(envelope.data).byteLength<=MAX_MESSAGE_BYTES){try{player.send(envelope.data);}catch{}}else if(envelope.kind==='close')try{player.close(Number(envelope.code)||1000,String(envelope.reason??'').slice(0,90));}catch{}return;}
    if(attachment.role==='player')this.sendHost({kind:'message',peerId:attachment.peerId,data:message});
  }
  webSocketClose(socket,code,reason){const attachment=this.attachment(socket);if(attachment.role==='host'){if(!this.host())this.holdPlayers();}else if(attachment.role==='player')this.sendHost({kind:'close',peerId:attachment.peerId,code,reason});}
  webSocketError(socket){this.webSocketClose(socket,1011,'Relay error');}
  async alarm(){await this.destroy(1001,'Room expired');}
  async destroy(code,reason){for(const socket of this.state.getWebSockets())try{socket.close(code,reason);}catch{}await this.state.storage.deleteAlarm();await this.state.storage.deleteAll();}
}

export default{
  async fetch(request,env){
    const url=new URL(request.url),base=(env.PUBLIC_BASE_URL||url.origin).replace(/\/$/,'');
    if(url.pathname==='/health')return json({ok:true,service:'fronteira-relay'});
    if(url.pathname==='/rooms'&&request.method==='POST'){
      const authorization=request.headers.get('authorization')??'';if(!env.BROKER_SECRET||!timingSafeEqual(authorization,`Bearer ${env.BROKER_SECRET}`))return json({error:'Unauthorized.'},401);const data=await request.json().catch(()=>({})),directory=env.DIRECTORY.get(env.DIRECTORY.idFromName('global')),response=await directory.fetch('https://directory.internal/allocate',{method:'POST',headers:{'content-type':'application/json'},body:JSON.stringify({clientKey:String(data.clientKey??'')})}),room=await response.json();if(!response.ok)return json(room,response.status);return json({...room,host:websocketURL(base,`/host?room=${room.code}&token=${encodeURIComponent(room.hostToken)}`)},201);
    }
    const match=url.pathname.match(/^\/rooms\/([A-Za-z]{6})$/);if(match){const code=normalizeCode(match[1]),room=env.ROOMS.get(env.ROOMS.idFromName(code));if(request.method==='GET'){const response=await room.fetch('https://room.internal/status'),status=await response.json();if(!response.ok||!status.active)return json({error:'Sala não encontrada ou host offline.'},404);return json({...status,server:websocketURL(base,`/play?room=${code}`),inviteCode:code});}if(request.method==='DELETE')return room.fetch('https://room.internal/close',{method:'DELETE',headers:{'x-host-token':request.headers.get('x-host-token')??''}});}
    if(['/host','/play'].includes(url.pathname)&&request.headers.get('upgrade')?.toLowerCase()==='websocket'){const code=normalizeCode(url.searchParams.get('room'));if(code.length!==6)return json({error:'Código inválido.'},400);const room=env.ROOMS.get(env.ROOMS.idFromName(code));return room.fetch(request);}
    return json({error:'Not found.'},404);
  }
};
