export interface ConnectionInvite{server:string;code:string}
export const normalizeRoomCode=(value:string):string=>value.toUpperCase().replace(/[^A-Z]/g,'').slice(0,6);
export async function resolveRoomCode(value:string,request:typeof fetch=fetch):Promise<ConnectionInvite>{
  const room=normalizeRoomCode(value);if(room.length!==6)throw new Error('O código da sala precisa ter 6 letras.');
  const response=await request(`/api/rooms?code=${encodeURIComponent(room)}`,{headers:{accept:'application/json'}});
  const data=await response.json().catch(()=>({}))as{server?:unknown;inviteCode?:unknown;error?:unknown};
  if(!response.ok)throw new Error(typeof data.error==='string'?data.error:'Não foi possível localizar essa sala.');
  if(typeof data.server!=='string'||!/^wss:\/\//i.test(data.server)||typeof data.inviteCode!=='string')throw new Error('A sala retornou dados inválidos.');
  return{server:data.server,code:data.inviteCode};
}
