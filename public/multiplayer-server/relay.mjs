import{EventEmitter}from'node:events';
import{MAX_MESSAGE_BYTES,safeJSON}from'./protocol.mjs';

const sleep=ms=>new Promise(resolve=>setTimeout(resolve,ms));

export class RelayPeer extends EventEmitter{
  closed=false;
  constructor(id,sendEnvelope){super();this.id=id;this.sendEnvelope=sendEnvelope;}
  send(data){if(this.closed)return false;const text=typeof data==='string'?data:JSON.stringify(data);if(Buffer.byteLength(text)>MAX_MESSAGE_BYTES)return false;return this.sendEnvelope({kind:'send',peerId:this.id,data:text});}
  ping(){this.send({type:'RELAY_PING',at:Date.now()});}
  close(code=1000,reason=''){if(this.closed)return;this.closed=true;const clean=String(reason).slice(0,90);this.sendEnvelope({kind:'close',peerId:this.id,code,reason:clean});this.emit('close',code,clean);}
  receive(text){if(this.closed||typeof text!=='string')return;if(Buffer.byteLength(text)>MAX_MESSAGE_BYTES){this.close(1009,'Mensagem grande demais');return;}const value=safeJSON(text);if(!value){this.close(1007,'JSON inválido');return;}if(value.type==='RELAY_PONG'){this.emit('pong');return;}this.emit('message',value);}
  remoteClose(code=1006,reason='Relay disconnected'){if(this.closed)return;this.closed=true;this.emit('close',code,String(reason).slice(0,90));}
}

export class RelayHostConnector{
  peers=new Map();socket=undefined;stopped=false;runPromise=undefined;heartbeat=undefined;lastPong=0;
  constructor(url,onPeer,log=()=>{},WebSocketImpl=globalThis.WebSocket){this.url=url;this.onPeer=onPeer;this.log=log;this.WebSocketImpl=WebSocketImpl;}
  start(){if(this.runPromise)return this.runPromise;this.stopped=false;this.runPromise=this.run().finally(()=>{this.runPromise=undefined;});return this.runPromise;}
  async run(){let attempt=0;while(!this.stopped){try{await this.open();attempt=0;await this.untilClosed();}catch(error){if(!this.stopped)this.log('WARN',`Relay connection failed: ${error instanceof Error?error.message:String(error)}`);}if(!this.stopped){attempt++;const wait=Math.min(10000,500*2**Math.min(attempt,5));this.log('INFO',`Reconnecting to relay in ${wait}ms`);await sleep(wait);}}}
  open(){return new Promise((resolve,reject)=>{if(typeof this.WebSocketImpl!=='function'){reject(new Error('Node.js 22 or newer is required for the relay.'));return;}const socket=new this.WebSocketImpl(this.url);this.socket=socket;let settled=false;const timer=setTimeout(()=>{if(!settled){settled=true;try{socket.close();}catch{}reject(new Error('Relay handshake timed out.'));}},20000);socket.addEventListener('open',()=>{if(settled)return;settled=true;clearTimeout(timer);this.lastPong=Date.now();this.startHeartbeat();this.log('INFO','Connected to the stable WebSocket relay');resolve();},{once:true});socket.addEventListener('message',event=>{if(this.socket===socket)this.message(String(event.data));});socket.addEventListener('error',()=>{if(!settled){settled=true;clearTimeout(timer);reject(new Error('Relay WebSocket could not be opened.'));}});socket.addEventListener('close',event=>{clearTimeout(timer);if(this.socket!==socket)return;this.socket=undefined;this.stopHeartbeat();const code=Number(event.code)||1006,reason=String(event.reason||'Relay transport closed');for(const peer of this.peers.values())peer.remoteClose(code,reason);this.peers.clear();if(!this.stopped)this.log('WARN',`Relay disconnected (code ${code}${event.reason?`: ${event.reason}`:''})`);if(!settled){settled=true;reject(new Error('Relay closed during handshake.'));}});});}
  untilClosed(){const socket=this.socket;if(!socket||socket.readyState===this.WebSocketImpl.CLOSED)return Promise.resolve();return new Promise(resolve=>socket.addEventListener('close',()=>resolve(),{once:true}));}
  startHeartbeat(){this.stopHeartbeat();this.heartbeat=setInterval(()=>{if(Date.now()-this.lastPong>75000){this.log('WARN','Relay heartbeat timed out');this.socket?.close();return;}this.send({kind:'host-ping',at:Date.now()});},15000);}
  stopHeartbeat(){if(this.heartbeat)clearInterval(this.heartbeat);this.heartbeat=undefined;}
  send(value){const socket=this.socket;if(!socket||socket.readyState!==this.WebSocketImpl.OPEN)return false;socket.send(JSON.stringify(value));return true;}
  message(text){const message=safeJSON(text);if(!message||typeof message.kind!=='string')return;if(message.kind==='host-pong'){this.lastPong=Date.now();return;}const peerId=String(message.peerId??'');if(message.kind==='open'&&peerId){if(this.peers.has(peerId))this.peers.get(peerId).remoteClose(1012,'Relay session replaced');const peer=new RelayPeer(peerId,value=>this.send(value));this.peers.set(peerId,peer);peer.once('close',()=>this.peers.delete(peerId));this.onPeer(peer,{socket:{remoteAddress:String(message.ip??'relay')}});return;}const peer=this.peers.get(peerId);if(!peer)return;if(message.kind==='message')peer.receive(message.data);else if(message.kind==='close'){peer.remoteClose(Number(message.code)||1006,String(message.reason||'Player transport closed'));this.peers.delete(peerId);}}
  async stop(){this.stopped=true;this.stopHeartbeat();for(const peer of this.peers.values())peer.remoteClose();this.peers.clear();try{this.socket?.close(1000,'Server stopped');}catch{}await this.runPromise?.catch(()=>{});}
}
