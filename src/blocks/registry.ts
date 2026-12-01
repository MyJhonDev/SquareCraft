import content from '../content/content.json';
import manifest from '../content/texture-manifest.json';
import motion from '../content/foliage-motion.json';
import behavior from '../content/block-behavior.json';
import patterns from '../content/recipe-patterns.json';
import systems from '../content/systems.json';
import { textureOverrideURL } from './texture-overrides';

export type Face = 'right' | 'left' | 'top' | 'bottom' | 'front' | 'back';
export type RenderKind = 'opaque' | 'cutout' | 'blend' | 'cross';
export interface Drop { item: number; amount: number; chance: number }
export type BlockShape='cube'|'cactus'|'torch'|'chest'|'bedFoot'|'bedHead'|'farmland'|'doorBottom'|'doorTop'|'trapdoor'|'slab'|'stairs'|'fence'|'fenceGate'|'ladder';
export type ArmorSlot='helmet'|'chestplate'|'leggings'|'boots';
export type ArmorMaterial='leather'|'iron'|'gold'|'diamond';
export interface ArmorSpec { slot:ArmorSlot;defense:number;material:ArmorMaterial;durability:number }
const ARMOR_BASE_DURABILITY:Record<ArmorMaterial,Record<ArmorSlot,number>>={
  leather:{helmet:55,chestplate:80,leggings:75,boots:65},
  gold:{helmet:77,chestplate:112,leggings:105,boots:91},
  iron:{helmet:165,chestplate:240,leggings:225,boots:195},
  diamond:{helmet:363,chestplate:528,leggings:495,boots:429},
};

export interface BlockDefinition {
  id: number; key: string; name: string; textures: Partial<Record<string, string>>;
  render: RenderKind; solid: boolean; collidable: boolean; breakable: boolean;
  hardness: number; drops: Drop[]; stackSize: number; category: string;
  tint: string | null; emissive: number;
  fluid:boolean;waterlogged?:boolean;falling:boolean;replaceable:boolean;canSupportTorch:boolean;requiresSupport:boolean;offhand:boolean;creativeVisible:boolean;
  shape:BlockShape;bounds:[number,number,number,number,number,number];
  lightEmission:number;lightOpacity:number;preferredTool:string|null;requiredToolTier:number;requiresToolForDrop:boolean;
  soundMaterialType:string;footstepSoundType:string;flammable:boolean;flammability:number;fireSpreadChance:number;burnTime:number;canSupportFire:boolean;container:'chest'|'furnace'|null;fuelTime:number;
}
export interface ItemDefinition {
  id: number; key: string; name: string; texture: string; stackSize: number;
  category: string; food: number;
  tool: { type: string; speed: number; tier: number; durability: number;attackDamage?:number } | null;
  fuelTime?:number;fuelRemainder?:number;offhand?:boolean;armor?:ArmorSpec;
}
export interface Recipe { key: string; name: string; ingredients: {item: number; amount: number}[]; output: {item: number; amount: number};pattern?:string[];symbols:Record<string,number>;shapeless:boolean; }
export interface TextureEntry {
  source: string; array: string; layer: number; width: number; height: number;
  alpha: string; frames: {layer: number; ticks: number}[]; interpolate: boolean;
}

export const BLOCKS = content.blocks.map(block=>({
  fluid:false,falling:false,replaceable:block.render==='cross'&&block.emissive===0,canSupportTorch:block.solid&&block.render==='opaque',requiresSupport:block.render==='cross',offhand:false,creativeVisible:true,
  shape:'cube',bounds:[0,0,0,1,1,1],lightEmission:0,lightOpacity:block.render==='opaque'?15:0,preferredTool:null,requiredToolTier:0,requiresToolForDrop:false,soundMaterialType:'stone',footstepSoundType:'stone',flammable:false,flammability:0,fireSpreadChance:0,burnTime:0,canSupportFire:block.solid,container:null,fuelTime:0,...block,...(behavior as Record<string,object>)[block.key],...(systems.blocks as Record<string,object>)[block.key],
})) as BlockDefinition[];
export const BLOCK_BY_ID = new Map(BLOCKS.map(b => [b.id, b]));
export const ITEMS = content.items.map(item=>{
  const merged={...item,...(systems.items as Record<string,object>)[item.key]} as ItemDefinition;
  if(merged.armor&&!merged.armor.durability){
    merged.armor={...merged.armor,durability:merged.tool?.durability??ARMOR_BASE_DURABILITY[merged.armor.material][merged.armor.slot]};
  }
  return merged;
});
export const ITEM_BY_ID = new Map(ITEMS.map(i => [i.id, i]));
export const B = Object.fromEntries([...BLOCKS, ...ITEMS].map(b => [b.key, b.id])) as Record<string, number>;
export const RECIPES = content.recipes.map(r=>({ ...r,pattern:(patterns as Record<string,string[]>)[r.key],symbols:Object.fromEntries(r.ingredients.map((i,j)=>[String.fromCharCode(65+j),i.item])),shapeless:!(patterns as Record<string,string[]>)[r.key] })) as Recipe[];
export const TEXTURES = manifest.textures as Record<string, TextureEntry>;
export const TEXTURE_MANIFEST = manifest;
export const FACES: Face[] = ['right','left','top','bottom','front','back'];

export function faceTexture(b: BlockDefinition, face: Face): string {
  const key = b.textures[face] ?? (face === 'top' || face === 'bottom' ? undefined : b.textures.side) ?? b.textures.all ?? b.textures.side;
  if (!key || !TEXTURES[key]) throw new Error(`Textura obrigatória ausente: ${b.key}/${face}`);
  return key;
}
export function itemInfo(id: number): ItemDefinition {
  const item = ITEM_BY_ID.get(id);
  if (item) return item;
  const block = BLOCK_BY_ID.get(id);
  if (!block) throw new Error(`Item desconhecido: ${id}`);
  const texture = block.key === 'oakDoor' ? 'item_oak_door' : faceTexture(block, 'front');
  return { id, key: block.key, name: block.name, texture, stackSize: block.stackSize, category: block.category, food: 0, tool: null,fuelTime:block.fuelTime,offhand:block.offhand };
}
export function iconURL(id: number): string {
  const key=itemInfo(id).texture;
  return TEXTURES[key].frames.length?`${import.meta.env?.BASE_URL??'/'}assets/derived/icons/${key}.png`:textureURL(key);
}
export function textureURL(key:string):string{return textureOverrideURL(key)??`${import.meta.env?.BASE_URL??'/'}assets/original/${TEXTURES[key].source}`;}
export const isCollidable = (id: number): boolean => id >= 0 && id < 256 ? IS_COLLIDABLE_TABLE[id] === 1 : id !== 0;
export const isOpaque = (id: number): boolean => id >= 0 && id < 256 ? IS_OPAQUE_TABLE[id] === 1 : false;
export const tileLayer=(texture:TextureEntry):number=>texture.layer+(texture.array==='64x64'?4096:0);
export const isFluid = (id: number): boolean => id === B.water || id === B.lava;
export const isWaterId=(id:number):boolean=>id===B.water||BLOCK_BY_ID.get(id)?.waterlogged===true;
export const canHoldInOffhand = (id: number): boolean => Boolean(BLOCK_BY_ID.get(id)?.offhand || ITEM_BY_ID.get(id)?.offhand);
export const ARMOR_SLOT_ORDER: readonly ArmorSlot[] = ['helmet', 'chestplate', 'leggings', 'boots'];
export const armorSlotIndex = (id: number): number => {
  const slot = ITEM_BY_ID.get(id)?.armor?.slot;
  return slot ? ARMOR_SLOT_ORDER.indexOf(slot) : -1;
};
export const foliageWeight=(block:BlockDefinition):number=>(motion as Record<string,number>)[block.key]??0;
for(const key of Object.keys(motion))if(!B[key])throw new Error(`Bloco de vegetação desconhecido: ${key}`);

const palette = manifest.tints;
const linear = (v: number): number => v / 255 <= 0.04045 ? v / 255 / 12.92 : Math.pow((v / 255 + 0.055) / 1.055, 2.4);
const grass = palette.grass.rgb.map(linear);
const foliage = palette.foliage.rgb.map(linear);
export function blockTint(b: BlockDefinition, face: Face): number[] {
  if (b.tint === 'grass' || (b.tint === 'grassTop' && face === 'top')) return grass;
  if (b.tint === 'foliage') return foliage;
  if (b.id === B.water) return [0.21, 0.49, 0.77];
  return [1,1,1];
}

// Validate all six faces on startup and build flat O(1) typed lookup tables for hot voxel loops.
export const BLOCK_TABLE:(BlockDefinition|undefined)[]=new Array(256);
export const LIGHT_OPACITY=new Uint8Array(256);
export const LIGHT_EMISSION=new Uint8Array(256);
export const IS_OPAQUE_TABLE=new Uint8Array(256);
export const IS_COLLIDABLE_TABLE=new Uint8Array(256);
export const FOLIAGE_WEIGHT_TABLE=new Float32Array(256);
export const FACE_TILE_TABLE=new Int16Array(256*6);
export const FACE_TINT_TABLE=new Float32Array(256*18);
for(let id=1;id<256;id++)IS_COLLIDABLE_TABLE[id]=1;
for (const block of BLOCKS) {
  BLOCK_TABLE[block.id]=block;
  LIGHT_OPACITY[block.id]=block.lightOpacity;
  LIGHT_EMISSION[block.id]=block.lightEmission;
  IS_OPAQUE_TABLE[block.id]=block.lightOpacity===15?1:0;
  IS_COLLIDABLE_TABLE[block.id]=block.collidable?1:0;
  FOLIAGE_WEIGHT_TABLE[block.id]=foliageWeight(block);
  for (let f=0;f<FACES.length;f++) {
    const face=FACES[f],texKey=faceTexture(block,face);
    FACE_TILE_TABLE[block.id*6+f]=tileLayer(TEXTURES[texKey]);
    const tint=blockTint(block,face),base=(block.id*6+f)*3;
    FACE_TINT_TABLE[base]=tint[0];FACE_TINT_TABLE[base+1]=tint[1];FACE_TINT_TABLE[base+2]=tint[2];
  }
}
for (const item of ITEMS) if (!TEXTURES[item.texture]) throw new Error(`Textura obrigatória ausente: ${item.key}`);
