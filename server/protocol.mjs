export const PROTOCOL_VERSION=2;
export const MAX_MESSAGE_BYTES=256*1024;
export const PLAYER_LIMIT=32;
export const WORLD_LIMIT=1_000_000;
export const WORLD_HEIGHT=112;

export const finite=(value,min=-Infinity,max=Infinity)=>typeof value==='number'&&Number.isFinite(value)&&value>=min&&value<=max;
export const integer=(value,min,max)=>Number.isInteger(value)&&value>=min&&value<=max;
export const cleanText=(value,max=160)=>String(value??'').replace(/[\u0000-\u001f\u007f]/g,' ').replace(/\s+/g,' ').trim().slice(0,max);
export const cleanName=value=>cleanText(value,24).replace(/[^\p{L}\p{N}_ .-]/gu,'').trim();
export const validDimension=value=>value==='overworld'||value==='nether';
export const validMode=value=>['survival','creative','adventure','spectator'].includes(value);
export const validPosition=value=>value&&finite(value.x,-WORLD_LIMIT,WORLD_LIMIT)&&finite(value.y,-16,WORLD_HEIGHT+16)&&finite(value.z,-WORLD_LIMIT,WORLD_LIMIT);
export const validStack=stack=>stack===null||stack&&integer(stack.id,1,4096)&&integer(stack.count,1,64)&&(stack.durability===undefined||integer(stack.durability,0,100000));
export function validInventory(value){
  if(!value||!Array.isArray(value.slots)||value.slots.length!==36||!value.slots.every(validStack))return false;
  if(!integer(value.selected,0,8)||!validStack(value.cursor??null)||!validStack(value.offhand??null))return false;
  return(!value.crafting||Array.isArray(value.crafting)&&value.crafting.length<=9&&value.crafting.every(validStack))&&(!value.armor||Array.isArray(value.armor)&&value.armor.length<=4&&value.armor.every(validStack));
}
export function validPlayerState(value){
  return value&&validPosition(value.position)&&finite(value.yaw,-1e9,1e9)&&finite(value.pitch,-1.58,1.58)&&finite(value.health,0,20)&&finite(value.hunger,0,20)&&finite(value.breath,0,20);
}
export function safeJSON(text){try{return JSON.parse(text);}catch{return null;}}
export const keyForEdit=(dimension,x,y,z)=>`${dimension}:${x},${y},${z}`;

