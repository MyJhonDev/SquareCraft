import { B } from '../blocks/registry';
import { SEA_LEVEL,WORLD_HEIGHT } from '../core/constants';
import { hash3 } from '../utils/math';
import type { TerrainGenerator } from './generator';

export type VillageRoleV6='home'|'civic'|'workshop'|'market'|'farm';
export type VillageScaleV6='small'|'normal'|'large';
export type VillageHubStyleV6='well'|'garden'|'fountain'|'bell'|'market';
export type VillageBuilderV6='church'|'manor'|'library'|'blacksmith'|'cottage'|'chalet'|'market'|'farm'|'house'|'stable'|'granary';
export type VillageRoofV6='gable-x'|'gable-z'|'hip'|'flat';
export type VillageArchetypeV6='meadow'|'woodland'|'cherry-garden'|'desert-oasis'|'alpine'|'coastal';

export interface VillageBuildingModelV6{
  id:string;name:string;role:VillageRoleV6;builder:VillageBuilderV6;
  rx:number;rz:number;wallHeight:number;stories:1|2;
  foundation:number;floor:number;wall:number;upperWall:number;trim:number;roof:number;accent:number;glass:number;
  roofStyle:VillageRoofV6;porch:boolean;chimney:boolean;detail:'standard'|'hall'|'watch'|'courtyard'|'veranda';
}
export interface VillageLayoutSlotV6{dx:number;dz:number;role:VillageRoleV6;}
export interface VillageLayoutV6{id:string;name:string;scale:VillageScaleV6;plazaRadius:number;hub:VillageHubStyleV6;slots:readonly VillageLayoutSlotV6[];}
export interface VillagePlacementV6 extends VillageLayoutSlotV6{model:VillageBuildingModelV6;}
export interface VillageDesignV6{layout:VillageLayoutV6;slots:VillagePlacementV6[];archetype:VillageArchetypeV6;biome:string;}
export interface VillageSpotV6{x:number;z:number;homeX:number;homeZ:number;expectedFloorY:number;}
export interface VillageAccessV6{doorX:number;doorZ:number;outDx:number;outDz:number;}

const model=(id:string,name:string,role:VillageRoleV6,builder:VillageBuilderV6,overrides:Partial<VillageBuildingModelV6>={}):VillageBuildingModelV6=>({
  id,name,role,builder,rx:3,rz:3,wallHeight:4,stories:1,
  foundation:B.cobble,floor:B.oakPlanks,wall:B.oakPlanks,upperWall:B.birchPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.redWool,glass:B.glass,
  roofStyle:'gable-z',porch:false,chimney:false,detail:'standard',...overrides,
});

/** Twenty-four deterministic building blueprints selected by village role and seed. */
export const VILLAGE_BUILDING_MODELS_V6:readonly VillageBuildingModelV6[]=[
  model('bell-church','Igreja do campanário','civic','church',{rx:4,rz:5,wallHeight:5,foundation:B.cobble,floor:B.stoneBricks,wall:B.stoneBricks,upperWall:B.stoneBricks,trim:B.chiseledStoneBricks,roof:B.sprucePlanks,accent:B.redWool,glass:B.blueStainedGlass,roofStyle:'gable-z'}),
  model('two-story-manor','Solar de dois andares','home','manor',{rx:4,rz:4,wallHeight:4,stories:2,foundation:B.cobble,wall:B.oakPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.blueWool,porch:true,chimney:true,roofStyle:'gable-x'}),
  model('scholar-library','Biblioteca do vilarejo','civic','library',{rx:4,rz:4,wallHeight:5,foundation:B.stoneBricks,wall:B.birchPlanks,upperWall:B.birchPlanks,trim:B.spruceLog,roof:B.oakPlanks,accent:B.blueWool,glass:B.blueStainedGlass,roofStyle:'gable-x'}),
  model('blacksmith-forge','Ferraria com forja','workshop','blacksmith',{rx:4,rz:4,wallHeight:4,foundation:B.cobble,floor:B.stoneBricks,wall:B.oakPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.yellowWool,chimney:true,roofStyle:'flat'}),
  model('oak-cottage','Casa de carvalho','home','cottage',{rx:4,rz:4,wallHeight:4,foundation:B.cobble,wall:B.oakPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.redWool,porch:true}),
  model('cherry-chalet','Chalé de cerejeira','home','chalet',{rx:4,rz:4,wallHeight:4,foundation:B.bricks,wall:B.cherryPlanks,trim:B.cherryLog,roof:B.sprucePlanks,accent:B.whiteWool,chimney:true,roofStyle:'gable-x'}),
  model('market-square','Praça de barracas','market','market',{rx:4,rz:4,wallHeight:3,foundation:B.cobble,floor:B.gravel,wall:B.oakPlanks,trim:B.oakLog,roof:B.redWool,accent:B.blueWool,roofStyle:'flat'}),
  model('irrigated-farm','Horta irrigada','farm','farm',{rx:4,rz:4,foundation:B.oakLog,floor:B.dirt,wall:B.oakPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.yellowWool,roofStyle:'flat'}),
  model('oak-farmhouse','Casa rural de carvalho','home','house',{rx:3,rz:4,wallHeight:4,foundation:B.cobble,wall:B.oakPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.yellowWool,porch:true,roofStyle:'gable-x'}),
  model('birch-cottage','Cabana clara de bétula','home','house',{rx:2,rz:3,wallHeight:3,foundation:B.stoneBricks,wall:B.birchPlanks,trim:B.birchLog,roof:B.oakPlanks,accent:B.whiteWool,roofStyle:'gable-z'}),
  model('spruce-lodge','Pousada de abeto','home','house',{rx:4,rz:3,wallHeight:4,foundation:B.mossyCobble,wall:B.sprucePlanks,trim:B.spruceLog,roof:B.sprucePlanks,accent:B.yellowWool,chimney:true,roofStyle:'gable-x'}),
  model('stone-cottage','Casa de pedra e madeira','home','house',{rx:3,rz:3,wallHeight:4,foundation:B.stoneBricks,floor:B.oakPlanks,wall:B.cobble,upperWall:B.oakPlanks,trim:B.stoneBricks,roof:B.sprucePlanks,accent:B.stoneBricks,chimney:true,roofStyle:'gable-z'}),
  model('cherry-garden-home','Casa-jardim de cerejeira','home','house',{rx:3,rz:3,wallHeight:4,foundation:B.cobble,wall:B.cherryPlanks,trim:B.cherryLog,roof:B.redWool,accent:B.redWool,detail:'courtyard',roofStyle:'hip'}),
  model('red-roof-home','Casa de telhado vermelho','home','house',{rx:4,rz:4,wallHeight:4,foundation:B.bricks,wall:B.birchPlanks,trim:B.oakLog,roof:B.redWool,accent:B.yellowWool,porch:true,roofStyle:'gable-z'}),
  model('blue-roof-manor','Sobrado de telhado azul','home','house',{rx:4,rz:3,wallHeight:4,stories:2,foundation:B.stoneBricks,wall:B.oakPlanks,upperWall:B.birchPlanks,trim:B.spruceLog,roof:B.blueWool,accent:B.blueWool,chimney:true,roofStyle:'gable-x'}),
  model('veranda-house','Casa com varanda','home','house',{rx:4,rz:3,wallHeight:4,foundation:B.cobble,wall:B.birchPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.redWool,porch:true,detail:'veranda',roofStyle:'gable-x'}),
  model('timber-barn-home','Casa celeiro de madeira','home','house',{rx:4,rz:3,wallHeight:4,foundation:B.cobble,wall:B.oakPlanks,upperWall:B.redWool,trim:B.spruceLog,roof:B.redWool,accent:B.yellowWool,roofStyle:'gable-z'}),
  model('hillside-lodge','Refúgio de encosta','home','house',{rx:3,rz:4,wallHeight:4,foundation:B.mossyCobble,wall:B.sprucePlanks,trim:B.spruceLog,roof:B.mossyStoneBricks,accent:B.yellowWool,chimney:true,roofStyle:'gable-x'}),
  model('watch-house','Casa-torre de vigia','home','house',{rx:3,rz:3,wallHeight:4,stories:2,foundation:B.stoneBricks,wall:B.oakPlanks,upperWall:B.sprucePlanks,trim:B.spruceLog,roof:B.stoneBricks,accent:B.yellowWool,chimney:true,detail:'watch',roofStyle:'hip'}),
  model('courtyard-home','Casa de pátio interno','home','house',{rx:4,rz:4,wallHeight:3,foundation:B.bricks,wall:B.birchPlanks,trim:B.cherryLog,roof:B.cherryPlanks,accent:B.redWool,detail:'courtyard',roofStyle:'flat'}),
  model('town-hall','Salão comunitário','civic','house',{rx:4,rz:5,wallHeight:5,foundation:B.stoneBricks,floor:B.oakPlanks,wall:B.birchPlanks,upperWall:B.birchPlanks,trim:B.chiseledStoneBricks,roof:B.sprucePlanks,accent:B.blueWool,glass:B.yellowStainedGlass,detail:'hall',roofStyle:'gable-z'}),
  model('trading-post','Entreposto de comércio','market','market',{rx:4,rz:4,foundation:B.cobble,floor:B.gravel,roof:B.blueWool,accent:B.yellowWool,trim:B.spruceLog,roofStyle:'flat'}),
  model('village-stable','Estábulo aberto','workshop','stable',{rx:4,rz:4,wallHeight:4,foundation:B.cobble,floor:B.oakPlanks,wall:B.sprucePlanks,trim:B.spruceLog,roof:B.sprucePlanks,accent:B.yellowWool,roofStyle:'gable-x'}),
  model('village-granary','Celeiro de armazenamento','farm','granary',{rx:4,rz:4,wallHeight:4,foundation:B.oakLog,floor:B.oakPlanks,wall:B.sprucePlanks,trim:B.oakLog,roof:B.redWool,accent:B.yellowWool,roofStyle:'gable-z'}),
];

const h=(dx:number,dz:number):VillageLayoutSlotV6=>({dx,dz,role:'home'});
const c=(dx:number,dz:number):VillageLayoutSlotV6=>({dx,dz,role:'civic'});
const w=(dx:number,dz:number):VillageLayoutSlotV6=>({dx,dz,role:'workshop'});
const m=(dx:number,dz:number):VillageLayoutSlotV6=>({dx,dz,role:'market'});
const f=(dx:number,dz:number):VillageLayoutSlotV6=>({dx,dz,role:'farm'});

/** Ten village footprints with three size classes, distinct street plans and central landmarks. */
export const VILLAGE_LAYOUTS_V6:readonly VillageLayoutV6[]=[
  {id:'meadow-hamlet',name:'Aldeia do prado',scale:'small',plazaRadius:3,hub:'garden',slots:[h(-14,-12),h(14,-12),h(-14,12),h(14,12)]},
  {id:'riverside-hamlet',name:'Povoado ribeirinho',scale:'small',plazaRadius:3,hub:'fountain',slots:[h(-12,-17),h(12,-17),h(-12,0),h(12,0),h(-12,17),f(12,17)]},
  {id:'crossroads-village',name:'Vila do cruzamento',scale:'normal',plazaRadius:4,hub:'well',slots:[h(-22,-18),h(22,-18),h(-22,18),h(22,18),h(-12,30),h(12,30),c(0,-30),m(0,30)]},
  {id:'farmland-village',name:'Vila agrícola',scale:'normal',plazaRadius:4,hub:'garden',slots:[h(-20,-20),h(20,-20),h(-20,20),h(20,20),h(0,32),f(-32,0),f(32,0),w(0,-32)]},
  {id:'woodland-village',name:'Vila da mata',scale:'normal',plazaRadius:3,hub:'garden',slots:[h(-16,-16),h(16,-16),h(-30,0),h(30,0),h(-16,16),h(16,16),w(0,-27),f(0,27)]},
  {id:'market-village',name:'Vila mercantil',scale:'large',plazaRadius:4,hub:'market',slots:[h(-24,-22),h(24,-22),h(-34,0),h(34,0),h(-24,22),h(24,22),h(0,34),c(0,-32),m(-16,0),w(16,0)]},
  {id:'hillside-village',name:'Vila das colinas',scale:'normal',plazaRadius:3,hub:'bell',slots:[h(-22,-24),h(0,-36),h(22,-24),h(-22,24),h(0,36),h(22,24),c(0,-17),f(-32,0)]},
  {id:'round-village',name:'Vila circular',scale:'large',plazaRadius:4,hub:'fountain',slots:[h(-29,-12),h(-20,-27),h(20,-27),h(29,-12),h(-29,12),h(-20,27),h(20,27),h(29,12),c(0,-16),m(0,16)]},
  {id:'fortified-village',name:'Vila fortificada',scale:'large',plazaRadius:4,hub:'well',slots:[h(-30,-28),h(0,-34),h(30,-28),h(-34,0),h(34,0),h(-30,28),h(0,34),h(30,28),c(0,-17),w(-17,0),m(17,0),f(0,17)]},
  {id:'grand-road-village',name:'Vila da estrada real',scale:'large',plazaRadius:4,hub:'bell',slots:[h(-34,-22),h(-18,-28),h(18,-28),h(34,-22),h(-34,22),h(-18,28),h(18,28),h(34,22),c(0,-16),w(-16,0),m(16,0),f(0,16)]},
];

const roleModels=new Map<VillageRoleV6,VillageBuildingModelV6[]>();
for(const role of['home','civic','workshop','market','farm'] as const)roleModels.set(role,VILLAGE_BUILDING_MODELS_V6.filter(item=>item.role===role));
const directionLimitedBuilders=new Set<VillageBuilderV6>(['manor','cottage','chalet','blacksmith']);
const layoutsByArchetype:Record<VillageArchetypeV6,readonly string[]>={
  meadow:['meadow-hamlet','farmland-village','crossroads-village','market-village','grand-road-village'],
  woodland:['woodland-village','riverside-hamlet','round-village'],
  'cherry-garden':['meadow-hamlet','woodland-village','round-village'],
  'desert-oasis':['crossroads-village','market-village','round-village'],
  alpine:['hillside-village','fortified-village','grand-road-village'],
  coastal:['riverside-hamlet','crossroads-village','meadow-hamlet'],
};
function archetypeForBiome(biome:string):VillageArchetypeV6{
  if(biome==='Deserto')return'desert-oasis';
  if(biome==='Alpes')return'alpine';
  if(biome==='Floresta')return'woodland';
  if(biome==='Bosque de cerejeiras')return'cherry-garden';
  if(biome==='Costa')return'coastal';
  return'meadow';
}
function biomePalette(model:VillageBuildingModelV6,archetype:VillageArchetypeV6):VillageBuildingModelV6{
  let palette:Partial<VillageBuildingModelV6>={};
  if(archetype==='desert-oasis')palette={foundation:B.sandstone,floor:B.sandstone,wall:B.sandstone,upperWall:B.terracotta,trim:B.terracotta,roof:B.sandstone,accent:B.redWool,glass:B.yellowStainedGlass,roofStyle:'flat',porch:false,chimney:false};
  else if(archetype==='alpine')palette={foundation:B.stoneBricks,floor:B.sprucePlanks,wall:B.sprucePlanks,upperWall:B.sprucePlanks,trim:B.spruceLog,roof:B.sprucePlanks,accent:B.blueWool,glass:B.blueStainedGlass,roofStyle:model.roofStyle==='flat'?'gable-x':model.roofStyle,porch:true,chimney:true};
  else if(archetype==='woodland')palette={foundation:B.mossyCobble,floor:B.sprucePlanks,wall:B.sprucePlanks,upperWall:B.oakPlanks,trim:B.spruceLog,roof:B.sprucePlanks,accent:B.yellowWool,glass:B.glass,roofStyle:model.roofStyle==='flat'?'gable-z':model.roofStyle,porch:true};
  else if(archetype==='cherry-garden')palette={foundation:B.cobble,floor:B.cherryPlanks,wall:B.cherryPlanks,upperWall:B.cherryPlanks,trim:B.cherryLog,roof:B.redWool,accent:B.redWool,glass:B.blueStainedGlass,roofStyle:model.roofStyle==='flat'?'hip':model.roofStyle};
  else if(archetype==='coastal')palette={foundation:B.cobble,floor:B.birchPlanks,wall:B.birchPlanks,upperWall:B.birchPlanks,trim:B.oakLog,roof:B.sprucePlanks,accent:B.blueWool,glass:B.blueStainedGlass,roofStyle:model.roofStyle==='flat'?'gable-z':model.roofStyle,porch:true};
  const useDedicatedBuilder=model.builder==='market'||model.builder==='stable'||model.builder==='granary';
  return{...model,...palette,builder:useDedicatedBuilder?model.builder:'house'};
}

export function villageDesignV6(g:TerrainGenerator,x:number,z:number):VillageDesignV6{
  const biome=g.column(x,z).biome,archetype=archetypeForBiome(biome),eligible=g.version>=6?layoutsByArchetype[archetype].map(id=>VILLAGE_LAYOUTS_V6.find(layout=>layout.id===id)!):VILLAGE_LAYOUTS_V6;
  const layoutIndex=Math.min(eligible.length-1,Math.floor(hash3(x,611,z,g.seed^6106)*eligible.length));
  const layout=eligible[layoutIndex],allLayoutIndex=VILLAGE_LAYOUTS_V6.indexOf(layout);
  const slots=layout.slots.map((slot,index)=>{
    let options=roleModels.get(slot.role)??[];
    if(Math.abs(slot.dx)>Math.abs(slot.dz)){
      const rotatable=options.filter(item=>!directionLimitedBuilders.has(item.builder));
      if(rotatable.length)options=rotatable;
    }
    const modelIndex=Math.min(options.length-1,Math.floor(hash3(x+slot.dx,733+index,z+slot.dz,g.seed^(allLayoutIndex*1597+6106))*options.length));
    const selected=options[modelIndex];
    return{...slot,model:g.version>=6?biomePalette(selected,archetype):selected};
  });
  return{layout,slots,archetype,biome};
}

export function villageSiteFloorV6(g:TerrainGenerator,x:number,z:number,rx:number,rz:number=rx,maxSlope=6):number|null{
  let lo=Infinity,hi=-Infinity,sum=0,count=0;
  for(let dz=-rz;dz<=rz;dz++)for(let dx=-rx;dx<=rx;dx++){
    const height=g.column(x+dx,z+dz).height;
    if(height<lo)lo=height;if(height>hi)hi=height;sum+=height;count++;
  }
  if(lo<=SEA_LEVEL+1||hi-lo>maxSlope||hi>=WORLD_HEIGHT-18)return null;
  return Math.max(lo+1,Math.min(hi+1,Math.round(sum/count)+1));
}

export function villageDesignViableV6(g:TerrainGenerator,x:number,z:number):boolean{
  const design=villageDesignV6(g,x,z);
  if(villageSiteFloorV6(g,x,z,design.layout.plazaRadius,design.layout.plazaRadius,5)===null)return false;
  const viable=design.slots.filter(slot=>villageSiteFloorV6(g,x+slot.dx,z+slot.dz,slot.model.rx,slot.model.rz,6)!==null).length;
  return viable>=Math.max(3,Math.ceil(design.slots.length*.45));
}

export function villageDesignRadiusV6(g:TerrainGenerator,x:number,z:number):number{
  const design=villageDesignV6(g,x,z);let radius=design.layout.plazaRadius+4;
  for(const slot of design.slots)radius=Math.max(radius,Math.abs(slot.dx)+slot.model.rx+5,Math.abs(slot.dz)+slot.model.rz+5);
  return radius;
}

export function villageAccessV6(x:number,z:number,slot:VillagePlacementV6):VillageAccessV6{
  const {model,dx,dz}=slot;
  if(model.builder==='church')return{doorX:x+dx,doorZ:z+dz+5,outDx:0,outDz:1};
  if(model.builder==='manor'||model.builder==='library'||model.builder==='cottage'||model.builder==='chalet'){
    const south=dz<0||dz===0&&dx>=0,radius=model.builder==='cottage'||model.builder==='chalet'?3:4;
    return{doorX:x+dx,doorZ:z+dz+(south?radius:-radius),outDx:0,outDz:south?1:-1};
  }
  if(model.builder==='blacksmith'){
    const south=dz<=0;return{doorX:x+dx+2,doorZ:z+dz+(south?3:-3),outDx:0,outDz:south?1:-1};
  }
  if(Math.abs(dx)>Math.abs(dz)){
    const east=dx<0;return{doorX:x+dx+(east?model.rx:-model.rx),doorZ:z+dz,outDx:east?1:-1,outDz:0};
  }
  const south=dz<0;return{doorX:x+dx,doorZ:z+dz+(south?model.rz:-model.rz),outDx:0,outDz:south?1:-1};
}

export function villageResidentSpotsV6(g:TerrainGenerator,x:number,z:number):VillageSpotV6[]{
  if(!villageDesignViableV6(g,x,z))return[];
  const design=villageDesignV6(g,x,z),plazaFloor=villageSiteFloorV6(g,x,z,design.layout.plazaRadius,design.layout.plazaRadius,5)??g.column(x,z).height+1;
  const spots:VillageSpotV6[]=[
    {x:x-2,z:z-1,homeX:x,homeZ:z,expectedFloorY:plazaFloor},
    {x:x+2,z:z+1,homeX:x,homeZ:z,expectedFloorY:plazaFloor},
  ];
  for(const slot of design.slots){
    const bx=x+slot.dx,bz=z+slot.dz,floor=villageSiteFloorV6(g,bx,bz,slot.model.rx,slot.model.rz,6);
    if(floor===null)continue;
    const access=villageAccessV6(x,z,slot),doorFloor=g.column(access.doorX,access.doorZ).height+1;
    spots.push({x:bx,z:bz+(slot.dz<0?1:-1),homeX:bx,homeZ:bz,expectedFloorY:floor});
    spots.push({x:access.doorX,z:access.doorZ,homeX:bx,homeZ:bz,expectedFloorY:Math.max(floor-1,doorFloor)});
  }
  return spots.slice(0,16);
}
