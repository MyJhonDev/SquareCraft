import{createHash}from'node:crypto';

const headers={'content-type':'application/json; charset=utf-8','cache-control':'no-store','x-content-type-options':'nosniff'};
const reply=(body,status=200)=>new Response(JSON.stringify(body),{status,headers});
const roomCode=value=>String(value??'').toUpperCase().replace(/[^A-Z]/g,'').slice(0,6);
const relayBase=()=>{try{const url=new URL(String(process.env.MULTIPLAYER_RELAY_URL??''));return url.protocol==='https:'?url.origin:'';}catch{return'';}};
const relayRequest=async(path,init={})=>{const base=relayBase();if(!base)return reply({error:'O relay multiplayer ainda não foi configurado.'},503);try{return await fetch(`${base}${path}`,{...init,signal:AbortSignal.timeout(10000)});}catch{return reply({error:'O relay multiplayer não respondeu.'},502);}};
const relayReply=async response=>{const data=await response.json().catch(()=>({error:'Resposta inválida do relay.'}));return reply(data,response.status);};

export default async request=>{
  const url=new URL(request.url);
  if(request.method==='GET'){
    const code=roomCode(url.searchParams.get('code'));if(code.length!==6)return reply({error:'Código inválido.'},400);
    return relayReply(await relayRequest(`/rooms/${code}`,{headers:{accept:'application/json'}}));
  }
  if(!['POST','DELETE'].includes(request.method))return reply({error:'Método não permitido.'},405);
  let data;try{data=await request.json();}catch{return reply({error:'Dados inválidos.'},400);}
  if(request.method==='DELETE'){
    const code=roomCode(data.code);if(code.length!==6||typeof data.lease!=='string')return reply({error:'Sala inválida.'},400);return relayReply(await relayRequest(`/rooms/${code}`,{method:'DELETE',headers:{'x-host-token':data.lease}}));
  }
  const broker=String(process.env.MULTIPLAYER_RELAY_SECRET??'');if(!broker)return reply({error:'O relay multiplayer ainda não foi configurado.'},503);const ip=request.headers.get('x-nf-client-connection-ip')??request.headers.get('client-ip')??'unknown',clientKey=createHash('sha256').update(`${ip}:${broker}`).digest('hex');const response=await relayRequest('/rooms',{method:'POST',headers:{authorization:`Bearer ${broker}`,'content-type':'application/json'},body:JSON.stringify({clientKey})}),room=await response.json().catch(()=>({error:'Resposta inválida do relay.'}));if(!response.ok)return reply(room,response.status);return reply({code:room.code,lease:room.hostToken,host:room.host,expiresAt:room.expiresAt},201);
};
