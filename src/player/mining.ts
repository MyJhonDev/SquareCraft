import { B,ITEM_BY_ID,type BlockDefinition,type ItemDefinition } from '../blocks/registry';
import type { GameMode } from './gamemode';

const APPLE_ID=Array.from(ITEM_BY_ID.values()).find(i=>i.key==='apple')?.id??100;
export const LEAF_APPLE_DROP_CHANCE=0.05;

export function isLeafBlock(id:number):boolean{
  return id===B.oakLeaves||id===B.birchLeaves||id===B.spruceLeaves||id===B.cherryLeaves;
}
export function canHarvest(block:BlockDefinition,tool:ItemDefinition['tool']):boolean{
  return!block.requiresToolForDrop||!!tool&&tool.type===block.preferredTool&&tool.tier>=block.requiredToolTier;
}

/**
 * Survival mining follows Minecraft's hardness/tool-speed curve: a suitable tool
 * mines faster, and blocks that require a tool take much longer when harvested
 * by hand or with the wrong tier. The 50 ms floor represents one game tick.
 */
export function miningSeconds(block:BlockDefinition,tool:ItemDefinition['tool'],mode:GameMode):number{
  if(mode==='creative')return .085;
  if(mode!=='survival'||!block.breakable)return Infinity;
  const correct=!!tool&&tool.type===block.preferredTool;
  const speed=correct?tool.speed:(isLeafBlock(block.id)&&tool?.type==='sword'?1.5:1);
  const harvestable=canHarvest(block,tool);
  const secondsPerHardness=harvestable?1.5:5;
  return Math.max(.05,block.hardness*secondsPerHardness/Math.max(.1,speed));
}
/**
 * Computes survival item drops when breaking `block` with `tool`.
 * Tree leaves vanish unless harvested with Shears (which drops the leaf block 100%),
 * and otherwise roll a 5% chance to drop 1 Apple.
 */
export function resolveBlockDrops(block:BlockDefinition,tool:ItemDefinition['tool'],rng:()=>number=Math.random):{item:number;amount:number}[]{
  if(isLeafBlock(block.id)){
    if(tool?.type==='shears')return[{item:block.id,amount:1}];
    return rng()<LEAF_APPLE_DROP_CHANCE?[{item:APPLE_ID,amount:1}]:[];
  }
  if(!canHarvest(block,tool))return[];
  const out:{item:number;amount:number}[]=[];
  for(const drop of block.drops)if(rng()<=drop.chance)out.push({item:drop.item,amount:drop.amount});
  return out;
}
