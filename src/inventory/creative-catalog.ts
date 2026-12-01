import { BLOCKS,ITEMS,type ItemDefinition,type BlockDefinition } from '../blocks/registry';
import groups from '../content/creative-categories.json';

export const CREATIVE_ITEMS=[...BLOCKS.filter(b=>b.creativeVisible),...ITEMS];

export function creativeCategory(item:ItemDefinition|BlockDefinition):string{
  return(groups.find(g=>g.keys.includes(item.key))??groups.find(g=>g.categories.includes(item.category)))?.id??'other';
}

const categoryGroups=[...groups.map(({id,name})=>({id,name})),{id:'other',name:'Outros'}]
  .filter(g=>CREATIVE_ITEMS.some(item=>creativeCategory(item)===g.id));

// Keep the global/search compass at the far right, like the classic creative inventory.
export const CREATIVE_GROUPS=[...categoryGroups,{id:'all',name:'Buscar itens'}];

const fold=(value:string):string=>value.toLocaleLowerCase('pt-BR').normalize('NFD').replace(/\p{Diacritic}/gu,'');
const searchableName=(item:ItemDefinition|BlockDefinition):string=>`${item.name} ${item.key.replace(/([a-z])([A-Z])/g,'$1 $2')}`;

/** Category browsing stays scoped; a non-empty search spans the catalog and matches every word. */
export function creativePaletteItems(category:string,query=''):(ItemDefinition|BlockDefinition)[]{
  const foldedQuery=fold(query.trim());
  const searchAll=category==='all'||foldedQuery.length>0;
  if(category==='all'&&!foldedQuery)return[];
  const terms=foldedQuery.split(/\s+/).filter(Boolean);
  const matches=CREATIVE_ITEMS.filter(item=>{
    const name=fold(searchableName(item));
    if(terms.some(term=>!name.includes(term)))return false;
    return searchAll||creativeCategory(item)===category;
  });
  return searchAll
    ? matches.sort((a,b)=>a.name.localeCompare(b.name,'pt-BR',{sensitivity:'base'})||a.id-b.id)
    : matches;
}
