import crypto from'node:crypto';
import{EventEmitter}from'node:events';
import{MAX_MESSAGE_BYTES,safeJSON}from'./protocol.mjs';

const acceptKey=key=>crypto.createHash('sha1').update(`${key}258EAFA5-E914-47DA-95CA-C5AB0DC85B11`).digest('base64');
function frame(opcode,payload=Buffer.alloc(0)){
  const body=Buffer.isBuffer(payload)?payload:Buffer.from(payload),length=body.length;
  if(length<126)return Buffer.concat([Buffer.from([0x80|opcode,length]),body]);
  if(length<=0xffff){const header=Buffer.alloc(4);header[0]=0x80|opcode;header[1]=126;header.writeUInt16BE(length,2);return Buffer.concat([header,body]);}
  const header=Buffer.alloc(10);header[0]=0x80|opcode;header[1]=127;header.writeBigUInt64BE(BigInt(length),2);return Buffer.concat([header,body]);
}
export class WebSocketPeer extends EventEmitter{
  buffer=Buffer.alloc(0);closed=false;fragments=[];fragmentBytes=0;
  constructor(socket,head=Buffer.alloc(0)){super();this.socket=socket;socket.setNoDelay(true);socket.on('data',chunk=>this.read(chunk));socket.on('close',()=>this.finish());socket.on('end',()=>this.finish());socket.on('error',error=>this.emit('error',error));if(head.length)this.read(head);}
  send(data){if(this.closed||!this.socket.writable)return false;const text=typeof data==='string'?data:JSON.stringify(data);if(Buffer.byteLength(text)>MAX_MESSAGE_BYTES)return false;this.socket.write(frame(1,text));return true;}
  ping(){if(!this.closed&&this.socket.writable)this.socket.write(frame(9,Buffer.from(String(Date.now()))));}
  close(code=1000,reason=''){if(this.closed)return;this.closed=true;const clean=String(reason).slice(0,90),message=Buffer.from(clean),payload=Buffer.alloc(2+message.length);payload.writeUInt16BE(code);message.copy(payload,2);try{this.socket.end(frame(8,payload));}catch{this.socket.destroy();}this.emit('close',code,clean);}
  finish(){if(this.closed)return;this.closed=true;this.emit('close',1006,'Transporte encerrado');}
  read(chunk){
    if(this.closed)return;this.buffer=Buffer.concat([this.buffer,chunk]);
    while(this.buffer.length>=2){
      const a=this.buffer[0],b=this.buffer[1],fin=!!(a&0x80),opcode=a&15,masked=!!(b&0x80);let length=b&127,offset=2;
      if(!masked){this.close(1002,'Quadro sem máscara');return;}
      if(length===126){if(this.buffer.length<4)return;length=this.buffer.readUInt16BE(2);offset=4;}
      else if(length===127){if(this.buffer.length<10)return;const large=this.buffer.readBigUInt64BE(2);if(large>BigInt(MAX_MESSAGE_BYTES)){this.close(1009,'Mensagem grande demais');return;}length=Number(large);offset=10;}
      if(length>MAX_MESSAGE_BYTES||this.buffer.length<offset+4+length)return length>MAX_MESSAGE_BYTES?this.close(1009,'Mensagem grande demais'):undefined;
      const mask=this.buffer.subarray(offset,offset+4);offset+=4;const payload=Buffer.from(this.buffer.subarray(offset,offset+length));this.buffer=this.buffer.subarray(offset+length);
      for(let i=0;i<payload.length;i++)payload[i]^=mask[i&3];
      if(opcode===8){const code=payload.length>=2?payload.readUInt16BE(0):1000,reason=payload.length>2?payload.subarray(2).toString('utf8'):'';this.close(code,reason);return;}if(opcode===9){this.socket.write(frame(10,payload));continue;}if(opcode===10){this.emit('pong');continue;}
      if(opcode===1||opcode===0){this.fragments.push(payload);this.fragmentBytes+=payload.length;if(this.fragmentBytes>MAX_MESSAGE_BYTES){this.close(1009,'Mensagem grande demais');return;}if(fin){const text=Buffer.concat(this.fragments).toString('utf8');this.fragments=[];this.fragmentBytes=0;const value=safeJSON(text);if(value)this.emit('message',value);else this.close(1007,'JSON inválido');}continue;}
      this.close(1003,'Formato não suportado');return;
    }
  }
}
export function acceptWebSocket(request,socket,head,onPeer){
  const key=request.headers['sec-websocket-key'];if(typeof key!=='string'){socket.destroy();return;}
  socket.write(['HTTP/1.1 101 Switching Protocols','Upgrade: websocket','Connection: Upgrade',`Sec-WebSocket-Accept: ${acceptKey(key)}`,'\r\n'].join('\r\n'));
  onPeer(new WebSocketPeer(socket,head),request);
}

