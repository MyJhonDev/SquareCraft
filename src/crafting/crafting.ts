import { RECIPES,itemInfo,type Recipe } from '../blocks/registry';
import { Inventory } from '../inventory/inventory';

export function recipeFitsGrid(recipe:Recipe,size:2|3):boolean{
  return recipe.shapeless
    ?recipe.ingredients.reduce((n,i)=>n+i.amount,0)<=size*size
    :(recipe.pattern?.length??0)<=size&&Math.max(...(recipe.pattern?.map(row=>row.length)??[0]))<=size;
}

export function canCraft(inventory:Inventory,recipe:Recipe):boolean{
  if(recipe.ingredients.some(i=>inventory.count(i.item)<i.amount))return false;
  const test=new Inventory();test.load(inventory.serialize());
  for(const i of recipe.ingredients)test.remove(i.item,i.amount);
  return test.add(recipe.output.item,recipe.output.amount)===0;
}
/** Transactional recipe: no ingredient is removed unless the output fits. */
export function craft(inventory:Inventory,recipe:Recipe):boolean{
  if(!canCraft(inventory,recipe))return false;
  for(const i of recipe.ingredients)inventory.remove(i.item,i.amount);
  inventory.add(recipe.output.item,recipe.output.amount);return true;
}
export interface RecipeMatch {recipe:Recipe;indices:number[];}
export function matchRecipe(grid:Inventory['crafting']):RecipeMatch|null{
  const occupied=grid.map((s,i)=>s?i:-1).filter(i=>i>=0);if(!occupied.length)return null;
  const xs=occupied.map(i=>i%3),ys=occupied.map(i=>Math.floor(i/3)),left=Math.min(...xs),top=Math.min(...ys),width=Math.max(...xs)-left+1,height=Math.max(...ys)-top+1;
  for(const recipe of RECIPES){
    if(recipe.shapeless){
      if(occupied.length!==recipe.ingredients.reduce((n,i)=>n+i.amount,0))continue;
      const counts=new Map<number,number>();for(const i of occupied)counts.set(grid[i]!.id,(counts.get(grid[i]!.id)??0)+1);
      if(recipe.ingredients.every(i=>counts.get(i.item)===i.amount))return{recipe,indices:occupied};
    }else if(recipe.pattern?.length===height&&recipe.pattern[0].length===width){
      const check=(mirror:boolean)=>{
        for(let y=0;y<height;y++)for(let x=0;x<width;x++){
          const px=mirror?width-1-x:x,symbol=recipe.pattern![y][px],id=symbol===' '?0:recipe.symbols[symbol];
          if((grid[(top+y)*3+left+x]?.id??0)!==id)return false;
        }
        return true;
      };
      if(check(false)||check(true))return{recipe,indices:occupied};
    }
  }
  return null;
}
export function takeCraftResult(inventory:Inventory,quick=false):boolean{
  const match=matchRecipe(inventory.crafting);if(!match)return false;
  const {item,amount}=match.recipe.output,info=itemInfo(item);
  if(quick){
    const copy=new Inventory();copy.load(inventory.serialize());if(copy.add(item,amount)!==0)return false;
    inventory.add(item,amount);
  }else{
    const cursor=inventory.cursor;if(cursor&&(cursor.id!==item||cursor.durability!==undefined||cursor.count+amount>info.stackSize))return false;
    if(cursor)cursor.count+=amount;else inventory.cursor={id:item,count:amount,...(info.tool?{durability:info.tool.durability}:{})};
  }
  for(const i of match.indices){const s=inventory.crafting[i]!;if(--s.count===0)inventory.crafting[i]=null;}
  inventory.revision++;return true;
}
/** Recipe book fills the real input grid atomically; the result still has to be taken. */
export function prepareRecipe(inventory:Inventory,recipe:Recipe,amount=1):boolean{
  const copy=new Inventory();copy.load(inventory.serialize());
  for(const s of copy.crafting)if(s&&copy.add(s.id,s.count,s.durability)!==0)return false;
  copy.crafting=Array.from({length:9},()=>null);
  if(recipe.ingredients.some(i=>copy.count(i.item)<i.amount))return false;
  const count=Math.max(1,Math.min(amount,...recipe.ingredients.map(i=>Math.floor(copy.count(i.item)/i.amount))));
  const entries=recipe.pattern?recipe.pattern.flatMap((row,y)=>Array.from(row,(symbol,x)=>({index:y*3+x,id:recipe.symbols[symbol]})).filter(e=>e.id)):
    recipe.ingredients.flatMap(i=>Array.from({length:i.amount},()=>i.item)).map((id,index)=>({id,index}));
  for(const {id,index}of entries){copy.remove(id,count);copy.crafting[index]={id,count};}
  inventory.load(copy.serialize());return true;
}
