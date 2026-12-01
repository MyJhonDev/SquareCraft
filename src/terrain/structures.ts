import { B } from '../blocks/registry';
import { SEA_LEVEL,WORLD_HEIGHT } from '../core/constants';
import { hash3 } from '../utils/math';
import type { TerrainGenerator } from './generator';
import { villageAccessV6,villageDesignRadiusV6,villageDesignV6,villageDesignViableV6,villageResidentSpotsV6,villageSiteFloorV6,type VillageBuildingModelV6,type VillageLayoutV6,type VillagePlacementV6 } from './village-designs';

export type StructureKind='ruin'|'tower'|'cabin'|'well'|'village';
export interface StructureAnchor {id:string;x:number;z:number;kind:StructureKind;}
export interface VillageResidentSpot {x:number;z:number;homeX:number;homeZ:number;expectedFloorY:number;}
export interface VillageTreeClearance {x:number;z:number;radius:number;}
export const STRUCTURE_LABELS:Record<StructureKind,string>={ruin:'Ruína',tower:'Torre',cabin:'Cabana',well:'Poço',village:'Vila'};
const STRUCTURE_PREFIX:Record<StructureKind,string>={ruin:'ruina',tower:'torre',cabin:'cabana',well:'poco',village:'vila'};
type Put=(x:number,y:number,z:number,id:number,replace?:boolean)=>void;

const villageParameters=(generator:TerrainGenerator)=>generator.version>=6?{spacing:512,chance:.18}:generator.version>=5?{spacing:320,chance:.44}:{spacing:512,chance:.13};
const wildParameters=(generator:TerrainGenerator)=>generator.version>=6?{spacing:256,chance:.18}:generator.version>=5?{spacing:128,chance:.56}:{spacing:192,chance:.28};
const exclusionDistance=(generator:TerrainGenerator)=>generator.version>=6?96:generator.version>=5?72:58;
const encodedCoordinate=(value:number)=>`${value<0?'n':'p'}${Math.abs(value).toString(36)}`;

export function structureId(kind:StructureKind,x:number,z:number):string{return`${STRUCTURE_PREFIX[kind]}-${encodedCoordinate(x)}-${encodedCoordinate(z)}`;}
export function parseStructureKind(value:string):StructureKind|'any'|null{
  const key=value.normalize('NFD').replace(/[\u0300-\u036f]/g,'').toLowerCase();
  const aliases:Record<string,StructureKind|'any'>={ruin:'ruin',ruina:'ruin',abandonada:'cabin',tower:'tower',torre:'tower',cabin:'cabin',cabana:'cabin',well:'well',poco:'well',village:'village',vila:'village',any:'any',qualquer:'any',todas:'any'};
  return aliases[key]??null;
}

function candidate(generator:TerrainGenerator,gx:number,gz:number,village:boolean):StructureAnchor|null{
  const parameters=village?villageParameters(generator):wildParameters(generator);
  const r=hash3(gx,71,gz,generator.seed^(village?883:157));if(r>=parameters.chance)return null;
  const margin=village?(generator.version>=5?48:32):(generator.version>=5?24:32);
  const x=gx*parameters.spacing+margin+Math.floor(hash3(gx,73,gz,generator.seed)*(parameters.spacing-margin*2));
  const z=gz*parameters.spacing+margin+Math.floor(hash3(gx,74,gz,generator.seed)*(parameters.spacing-margin*2));
  const c=generator.column(x,z);
  if(generator.version>=5){
    if(c.height<=SEA_LEVEL+2||c.height>WORLD_HEIGHT-20)return null;
    if(village&&generator.version<6&&(c.biome==='Alpes'||c.biome==='Deserto'))return null;
    if(!village&&c.biome==='Alpes'&&c.height>74)return null;
  }else{
    if(c.height<=SEA_LEVEL+3||c.height>WORLD_HEIGHT-18||c.biome==='Alpes'||village&&c.biome==='Deserto')return null;
  }
  const choice=hash3(gx,75,gz,generator.seed);
  const kind:StructureKind=village?'village':generator.version>=6?(choice<.38?'ruin':choice<.69?'tower':choice<.91?'cabin':'well'):(['ruin','tower','cabin','well'] as const)[Math.floor(choice*4)];
  return{id:structureId(kind,x,z),x,z,kind};
}

export function structureAnchors(generator:TerrainGenerator,ox:number,oz:number,size:number):StructureAnchor[]{
  const anchors:StructureAnchor[]=[];
  const villageConfig=villageParameters(generator),wildConfig=wildParameters(generator);
  const margin=generator.version>=5?120:64,exclusion=exclusionDistance(generator);
  for(const [spacing,village]of[[wildConfig.spacing,false],[villageConfig.spacing,true]] as const){
    // Include enough context to make village/ruin exclusion identical on either side of a chunk.
    for(let gz=Math.floor((oz-margin)/spacing);gz<=Math.floor((oz+size+margin)/spacing);gz++)for(let gx=Math.floor((ox-margin)/spacing);gx<=Math.floor((ox+size+margin)/spacing);gx++){
      const anchor=candidate(generator,gx,gz,village);if(anchor)anchors.push(anchor);
    }
  }
  return anchors
    .filter(a=>a.kind==='village'||!anchors.some(v=>v.kind==='village'&&Math.hypot(v.x-a.x,v.z-a.z)<exclusion))
    .filter(a=>{
      const r=a.kind==='village'?(generator.version>=5?villageDesignRadiusV6(generator,a.x,a.z):18):(generator.version>=5?9:4);
      return a.x+r>=ox-1&&a.x-r<=ox+size&&a.z+r>=oz-1&&a.z-r<=oz+size;
    });
}

function suitableLegacy(g:TerrainGenerator,x:number,z:number,radius:number,maxSlope=2):number|null{
  const heights:number[]=[];for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++)heights.push(g.column(x+dx,z+dz).height);
  const lo=Math.min(...heights),hi=Math.max(...heights);return lo>SEA_LEVEL+2&&hi-lo<=maxSlope&&hi<WORLD_HEIGHT-14?hi+1:null;
}

function suitableV5(g:TerrainGenerator,x:number,z:number,rx:number,rz=rx,maxSlope=5):number|null{
  let lo=Infinity,hi=-Infinity,sum=0,count=0;
  for(let dz=-rz;dz<=rz;dz++)for(let dx=-rx;dx<=rx;dx++){
    const h=g.column(x+dx,z+dz).height;
    if(h<lo)lo=h;if(h>hi)hi=h;sum+=h;count++;
  }
  if(lo<=SEA_LEVEL+1||hi-lo>maxSlope||hi>=WORLD_HEIGHT-18)return null;
  return Math.max(lo+1,Math.min(hi+1,Math.round(sum/count)+1));
}

function legacyVillageLayout():[number,number][]{return[[-12,-10],[12,-10],[-12,10],[12,10]];}

export function villageIsViable(g:TerrainGenerator,x:number,z:number):boolean{
  if(g.version<5)return legacyVillageLayout().filter(([dx,dz])=>suitableLegacy(g,x+dx,z+dz,3)!==null).length>=2;
  return villageDesignViableV6(g,x,z);
}

/** Natural tree anchors are excluded from the full square footprint reserved for each viable V5+ village. */
export function villageTreeClearances(g:TerrainGenerator,anchors:readonly StructureAnchor[]):VillageTreeClearance[]{
  if(g.version<5)return[];
  return anchors.filter(anchor=>anchor.kind==='village'&&villageIsViable(g,anchor.x,anchor.z))
    .map(({x,z})=>({x,z,radius:Math.ceil(villageDesignRadiusV6(g,x,z)+3)}));
}

export function isInsideVillageTreeClearance(x:number,z:number,clearances:readonly VillageTreeClearance[]):boolean{
  return clearances.some(area=>Math.abs(x-area.x)<=area.radius&&Math.abs(z-area.z)<=area.radius);
}

export function villageResidentSpots(g:TerrainGenerator,vx:number,vz:number):VillageResidentSpot[]{
  if(g.version>=5)return villageResidentSpotsV6(g,vx,vz);
  if(!villageIsViable(g,vx,vz))return[];
  const base=g.column(vx,vz).height+1;
  return [[-4,-4],[4,-4],[-4,4],[4,4]].map(([dx,dz])=>({x:vx+dx,z:vz+dz,homeX:vx,homeZ:vz,expectedFloorY:base}));
}

export function structureIsViable(g:TerrainGenerator,anchor:StructureAnchor):boolean{
  if(anchor.kind==='village')return villageIsViable(g,anchor.x,anchor.z);
  if(g.version>=5)return suitableV5(g,anchor.x,anchor.z,anchor.kind==='well'?3:4,anchor.kind==='well'?3:4,5)!==null;
  return suitableLegacy(g,anchor.x,anchor.z,anchor.kind==='tower'||anchor.kind==='well'?2:3)!==null;
}

export function structureSurfaceY(g:TerrainGenerator,anchor:StructureAnchor):number{
  if(anchor.kind==='village'){
    if(g.version>=5){const design=villageDesignV6(g,anchor.x,anchor.z);return villageSiteFloorV6(g,anchor.x,anchor.z,design.layout.plazaRadius,design.layout.plazaRadius,5)??(g.column(anchor.x,anchor.z).height+1);}
    return suitableLegacy(g,anchor.x,anchor.z,3)??(g.column(anchor.x,anchor.z).height+1);
  }
  if(g.version>=5)return suitableV5(g,anchor.x,anchor.z,anchor.kind==='well'?3:4,anchor.kind==='well'?3:4,5)??(g.column(anchor.x,anchor.z).height+1);
  return suitableLegacy(g,anchor.x,anchor.z,anchor.kind==='tower'||anchor.kind==='well'?2:3)??g.column(anchor.x,anchor.z).height+1;
}

function excludedByVillage(g:TerrainGenerator,anchor:StructureAnchor):boolean{
  if(anchor.kind==='village')return false;
  const {spacing}=villageParameters(g),exclusion=exclusionDistance(g),cx=Math.floor(anchor.x/spacing),cz=Math.floor(anchor.z/spacing);
  for(let gz=cz-1;gz<=cz+1;gz++)for(let gx=cx-1;gx<=cx+1;gx++){
    const village=candidate(g,gx,gz,true);
    if(village&&Math.hypot(village.x-anchor.x,village.z-anchor.z)<exclusion)return true;
  }
  return false;
}

export function locateNearestStructure(g:TerrainGenerator,x:number,z:number,requested:StructureKind|'any',maxDistance=8192):StructureAnchor|null{
  if(g.dimension!=='overworld')return null;
  const kinds:StructureKind[]=requested==='any'?['village','tower','well','cabin','ruin']:[requested];
  let best:StructureAnchor|null=null,bestDistance=maxDistance;
  for(const kind of kinds){
    const village=kind==='village',spacing=village?villageParameters(g).spacing:wildParameters(g).spacing;
    const cx=Math.floor(x/spacing),cz=Math.floor(z/spacing),rings=Math.ceil(maxDistance/spacing)+2;
    for(let ring=0;ring<=rings;ring++){
      if(best&&(ring-2)*spacing>bestDistance)break;
      for(let dz=-ring;dz<=ring;dz++)for(let dx=-ring;dx<=ring;dx++){
        if(ring>0&&Math.abs(dx)!==ring&&Math.abs(dz)!==ring)continue;
        const anchor=candidate(g,cx+dx,cz+dz,village);
        if(!anchor||anchor.kind!==kind||excludedByVillage(g,anchor)||!structureIsViable(g,anchor))continue;
        const distance=Math.hypot(anchor.x-x,anchor.z-z);
        if(distance<bestDistance){best=anchor;bestDistance=distance;}
      }
    }
  }
  return best;
}

// ============================================================================
// LEGACY STRUCTURES (version 2..4 — preserved bit-for-bit for old saves/tests)
// ============================================================================
function foundationLegacy(g:TerrainGenerator,put:Put,x:number,z:number,floor:number,r:number,material:number):void{
  for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){const h=g.column(x+dx,z+dz).height;for(let y=h;y<=floor;y++)put(x+dx,y,z+dz,material,true);}
}
function cabinLegacy(g:TerrainGenerator,put:Put,x:number,z:number,abandoned:boolean):boolean{
  const floor=suitableLegacy(g,x,z,3);if(floor===null)return false;foundationLegacy(g,put,x,z,floor,3,B.cobble);
  for(let y=1;y<=6;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
    const wall=Math.abs(dx)===3||Math.abs(dz)===3,corner=Math.abs(dx)===3&&Math.abs(dz)===3;
    let id=0;if(y<=4&&wall)id=corner?B.oakLog:B.oakPlanks;
    if(y<=2&&dz===-3&&dx===0)id=0;
    if(y===2&&((Math.abs(dx)===3&&dz===0)||(dz===3&&dx===0)))id=abandoned?0:B.glass;
    if(y===5||y===6&&Math.abs(dx)<=2&&Math.abs(dz)<=2)id=B.sprucePlanks;
    if(abandoned&&id&&hash3(x+dx,y,z+dz,g.seed^332)<.18&&!corner)id=0;
    put(x+dx,floor+y,z+dz,id,true);
  }
  put(x+2,floor+1,z+2,B.workbench,true);if(!abandoned)put(x-2,floor+1,z+2,B.torch,true);return true;
}
function wellLegacy(g:TerrainGenerator,put:Put,x:number,z:number):void{
  const floor=suitableLegacy(g,x,z,2);if(floor===null)return;foundationLegacy(g,put,x,z,floor,2,B.stoneBricks);
  for(let y=1;y<=3;y++)for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
    const corner=Math.abs(dx)===2&&Math.abs(dz)===2;put(x+dx,floor+y,z+dz,y===3?B.oakPlanks:corner?B.oakLog:y===1&&(Math.abs(dx)===1||Math.abs(dz)===1)?B.cobble:0,true);
  }
  put(x,floor,z,B.water,true);
}

// ============================================================================
// VERSION 5+ BUILDING HELPERS, ABANDONED STRUCTURES & VILLAGES
// ============================================================================
function foundationRect(g:TerrainGenerator,put:Put,x:number,z:number,floor:number,rx:number,rz:number,baseMat:number,floorMat=baseMat,clearHeight=14):void{
  // Clear overhanging tree leaves in a 1-block collar so roofs/stalls never have floating foliage above them.
  for(let dz=-rz-1;dz<=rz+1;dz++)for(let dx=-rx-1;dx<=rx+1;dx++){
    const h=g.column(x+dx,z+dz).height;
    if(Math.abs(dx)===rx+1||Math.abs(dz)===rz+1){
      for(let y=h+1;y<=Math.max(h,floor)+14;y++)put(x+dx,y,z+dz,0,true);
      continue;
    }
    for(let y=Math.min(h,floor);y<floor;y++)put(x+dx,y,z+dz,baseMat,true);
    const border=Math.abs(dx)===rx||Math.abs(dz)===rz;
    put(x+dx,floor,z+dz,border?baseMat:floorMat,true);
    for(let y=1;y<=Math.max(clearHeight,14);y++)put(x+dx,floor+y,z+dz,0,true);
  }
}

function placeBedNS(put:Put,x:number,y:number,headZ:number):void{
  put(x,y,headZ,B.bedHead,true);
  put(x,y,headZ+1,B.bed,true);
}

function weatheredStone(g:TerrainGenerator,x:number,y:number,z:number):number{
  const r=hash3(x,y,z,g.seed^4411);
  return r<.24?B.mossyStoneBricks:r<.46?B.crackedStoneBricks:r<.64?B.mossyCobble:B.stoneBricks;
}

/** Pitched gable roof along Z (ridge along Z, slopes down along ±X) with 1-block eaves overhang. */
function gableRoofAlongZ(put:Put,cx:number,floorY:number,cz:number,wallRx:number,wallRz:number,baseY:number,roofMat:number,trimMat:number):void{
  for(let step=0;step<=wallRx+1;step++){
    const y=floorY+baseY+step,dx=wallRx+1-step;
    for(let dz=-wallRz-1;dz<=wallRz+1;dz++){
      const gableEnd=Math.abs(dz)===wallRz+1;
      const mat=gableEnd||dx===0?trimMat:roofMat;
      put(cx-dx,y,cz+dz,mat,true);
      put(cx+dx,y,cz+dz,mat,true);
      // Fill gable wall triangles at front/back walls
      if(Math.abs(dz)===wallRz&&dx>0){
        for(let fillX=-dx+1;fillX<=dx-1;fillX++)put(cx+fillX,y,cz+dz,roofMat,true);
      }
    }
  }
}

/** Pitched gable roof along X (ridge along X, slopes down along ±Z) with 1-block eaves overhang. */
function gableRoofAlongX(put:Put,cx:number,floorY:number,cz:number,wallRx:number,wallRz:number,baseY:number,roofMat:number,trimMat:number):void{
  for(let step=0;step<=wallRz+1;step++){
    const y=floorY+baseY+step,dz=wallRz+1-step;
    for(let dx=-wallRx-1;dx<=wallRx+1;dx++){
      const gableEnd=Math.abs(dx)===wallRx+1;
      const mat=gableEnd||dz===0?trimMat:roofMat;
      put(cx+dx,y,cz-dz,mat,true);
      put(cx+dx,y,cz+dz,mat,true);
      if(Math.abs(dx)===wallRx&&dz>0){
        for(let fillZ=-dz+1;fillZ<=dz-1;fillZ++)put(cx+dx,y,cz+fillZ,roofMat,true);
      }
    }
  }
}

function placeVillageDoor(put:Put,x:number,floorY:number,z:number):void{
  put(x,floorY+1,z,B.oakDoor,true);
  put(x,floorY+2,z,B.oakDoorTop,true);
}

function buildDoorSteps(g:TerrainGenerator,put:Put,doorX:number,floorY:number,doorZ:number,outDx:number,outDz:number,mat=B.cobble):void{
  for(let step=1;step<=3;step++){
    const sx=doorX+outDx*step,sz=doorZ+outDz*step,ground=g.column(sx,sz).height;
    const targetY=Math.max(ground,floorY-step+1);
    for(let y=Math.min(ground,targetY);y<=targetY;y++)put(sx,y,sz,mat,true);
    for(let y=1;y<=4;y++)put(sx,targetY+y,sz,0,true);
  }
}

// --- ABANDONED STRUCTURES (EVERY ONE HAS AT LEAST ONE LOOT CHEST!) ---

function buildAbandonedStructure(g:TerrainGenerator,put:Put,x:number,z:number,kind:Exclude<StructureKind,'village'>):void{
  const biome=g.column(x,z).biome;
  const variant=hash3(x,91,z,g.seed^771);

  if(biome==='Deserto'){
    // Desert Sandstone Ruin / Buried Temple Shrine with treasure chest & barrel
    const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
    foundationRect(g,put,x,z,floor,4,4,B.sandstone,B.sandstone,8);
    for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
      if((Math.abs(dx)+Math.abs(dz))%2===0&&Math.abs(dx)<=2&&Math.abs(dz)<=2)put(x+dx,floor,z+dz,B.terracotta,true);
    }
    for(const [px,pz]of[[-3,-3],[3,-3],[-3,3],[3,3],[-3,0],[3,0],[0,3]]){
      const h=3+Math.floor(hash3(x+px,14,z+pz,g.seed)*3);
      for(let y=1;y<=h;y++)put(x+px,floor+y,z+pz,y===2?B.terracotta:B.sandstone,true);
    }
    // Partial sandstone roof canopy over back half protecting the chest
    for(let dz=0;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
      if(hash3(x+dx,5,z+dz,g.seed)>.22)put(x+dx,floor+4,z+dz,B.sandstone,true);
    }
    put(x,floor+1,z+2,B.chiseledStoneBricks,true);
    put(x-1,floor+1,z+2,B.chest,true);
    put(x+1,floor+1,z+2,B.barrel,true);
    put(x-2,floor+3,z+2,B.cobweb,true);
    return;
  }

  if(kind==='cabin'){
    if(variant<.38){
      // Abandoned Explorer Campsite / Outpost with tattered tent, crates & supply chest
      const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
      foundationRect(g,put,x,z,floor,4,4,B.mossyCobble,B.gravel,7);
      const wool=variant<.19?B.redWool:B.yellowWool;
      // Pitched tent on West/North side (dx=-3..1, dz=-2..2)
      for(let dz=-2;dz<=2;dz++){
        for(let step=0;step<=2;step++){
          const y=floor+1+step;
          if(hash3(x-3+step,y,z+dz,g.seed^19)>.16)put(x-3+step,y,z+dz,step%2===0?wool:B.whiteWool,true);
          if(hash3(x+1-step,y,z+dz,g.seed^23)>.16)put(x+1-step,y,z+dz,step%2===0?wool:B.whiteWool,true);
        }
      }
      for(let y=1;y<=3;y++){put(x-1,floor+y,z-2,B.oakLog,true);put(x-1,floor+y,z+2,B.oakLog,true);}
      put(x-1,floor+1,z+1,B.chest,true);
      put(x-2,floor+1,z,B.barrel,true);
      put(x-1,floor+2,z+1,B.cobweb,true);
      // Campfire & workbench area outside tent
      put(x+3,floor+1,z-1,B.furnace,true);
      put(x+3,floor+1,z+1,B.workbench,true);
      put(x+2,floor+1,z-2,B.mossyCobble,true);
      return;
    }
    // Weathered Abandoned Woodland Cabin with collapsed gable roof, chimney, cobwebs, bed, workbench & loot chest
    const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
    foundationRect(g,put,x,z,floor,3,3,B.mossyCobble,B.oakPlanks,9);
    for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
      if(hash3(x+dx,2,z+dz,g.seed^91)<.22)put(x+dx,floor,z+dz,B.moss,true);
    }
    for(let y=1;y<=4;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
      const wall=Math.abs(dx)===3||Math.abs(dz)===3,corner=Math.abs(dx)===3&&Math.abs(dz)===3;
      if(!wall)continue;
      if(dz===-3&&dx===0&&y<=2)continue; // Open doorway
      if(y===2&&((Math.abs(dx)===3&&dz===0)||(dz===3&&dx===0)))continue; // Broken windows
      let id=corner?B.spruceLog:y===1?weatheredStone(g,x+dx,y,z+dz):B.oakPlanks;
      if(!corner&&y>=2&&hash3(x+dx,y,z+dz,g.seed^332)<.24)id=0;
      put(x+dx,floor+y,z+dz,id,true);
    }
    // Pitched roof with weathered gaps
    for(let step=0;step<=4;step++){
      const y=floor+5+step,dx=4-step;
      for(let dz=-4;dz<=4;dz++){
        if(hash3(x-dx,y,z+dz,g.seed^511)>.26)put(x-dx,y,z+dz,dx===0?B.spruceLog:B.sprucePlanks,true);
        if(hash3(x+dx,y,z+dz,g.seed^517)>.28)put(x+dx,y,z+dz,dx===0?B.spruceLog:B.sprucePlanks,true);
      }
    }
    // Hearth & broken stone chimney on back-right
    for(let y=1;y<=6;y++)put(x+3,floor+y,z+2,weatheredStone(g,x+3,y,z+2),true);
    put(x+2,floor+1,z+2,B.furnace,true);
    put(x+2,floor+1,z-2,B.workbench,true);
    put(x,floor+1,z+2,B.bookshelf,true);
    placeBedNS(put,x-2,floor+1,z+1);
    // Guaranteed intact roof block directly over chest
    put(x-1,floor+5,z+2,B.sprucePlanks,true);
    put(x-1,floor+1,z+2,B.chest,true);
    put(x+2,floor+4,z-2,B.cobweb,true);
    put(x-2,floor+4,z+2,B.cobweb,true);
    buildDoorSteps(g,put,x,floor,z-3,0,-1,B.mossyCobble);
    return;
  }

  if(kind==='tower'){
    // Ruined Medieval Watchtower (cruciform/bevelled 7×7, 9-12 blocks high, wooden floors, battlements & treasure chest)
    const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
    foundationRect(g,put,x,z,floor,3,3,B.mossyCobble,B.stoneBricks,13);
    const topH=9+Math.floor(hash3(x,38,z,g.seed)*3);
    for(let y=1;y<=topH;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
      if(Math.abs(dx)===3&&Math.abs(dz)===3)continue; // Rounded octagonal silhouette
      const wall=Math.abs(dx)===3||Math.abs(dz)===3||(Math.abs(dx)===2&&Math.abs(dz)===2);
      if(!wall)continue;
      if(dz===-3&&dx===0&&y<=2)continue; // Entrance arch
      if((y===3||y===7)&&((Math.abs(dx)===3&&dz===0)||(dz===3&&dx===0)))continue; // Arrow slits
      if(y>topH-2&&hash3(x+dx,y,z+dz,g.seed^619)<.38)continue; // Crumbled upper walls
      put(x+dx,floor+y,z+dz,weatheredStone(g,x+dx,floor+y,z+dz),true);
    }
    // Battlements
    for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
      if(Math.abs(dx)===3&&Math.abs(dz)===3)continue;
      const rim=Math.abs(dx)===3||Math.abs(dz)===3;
      if(rim&&(dx+dz)%2===0&&hash3(x+dx,99,z+dz,g.seed)>.3)put(x+dx,floor+topH+1,z+dz,weatheredStone(g,x+dx,topH+1,z+dz),true);
    }
    // Interior wooden platforms with openings
    for(const level of[4,8]){
      if(level>=topH)continue;
      for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
        if(Math.abs(dx)===2&&Math.abs(dz)===2)continue;
        if(dx===-1&&dz<=0)continue;
        if(hash3(x+dx,level,z+dz,g.seed^811)>.18)put(x+dx,floor+level,z+dz,B.sprucePlanks,true);
      }
    }
    put(x+1,floor+1,z+1,B.chest,true);
    put(x-1,floor+1,z+1,B.barrel,true);
    put(x,floor+1,z+2,B.bookshelf,true);
    put(x,floor+2,z+2,B.torch,true);
    put(x-1,floor+3,z-1,B.cobweb,true);
    put(x+1,floor+6,z+1,B.cobweb,true);
    buildDoorSteps(g,put,x,floor,z-3,0,-1,B.mossyStoneBricks);
    return;
  }

  if(kind==='well'){
    // Abandoned Roadside Well & Ruined Shelter with hidden supply chest
    const floor=suitableV5(g,x,z,3,3,5);if(floor===null)return;
    foundationRect(g,put,x,z,floor,3,3,B.mossyCobble,B.mossyStoneBricks,7);
    // Water shaft
    for(let y=floor-3;y<=floor;y++){
      for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
        const rim=Math.abs(dx)===1||Math.abs(dz)===1;
        put(x+dx,y,z+dz,rim?weatheredStone(g,x+dx,y,z+dz):B.water,true);
      }
    }
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      if(Math.abs(dx)===1||Math.abs(dz)===1)put(x+dx,floor+1,z+dz,weatheredStone(g,x+dx,floor+1,z+dz),true);
    }
    for(const [px,pz]of[[-1,-1],[1,-1],[-1,1],[1,1]])for(let y=2;y<=3;y++)put(x+px,floor+y,z+pz,B.spruceLog,true);
    for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
      if(hash3(x+dx,4,z+dz,g.seed^271)>.2)put(x+dx,floor+4,z+dz,Math.abs(dx)<=1&&Math.abs(dz)<=1?B.spruceLog:B.sprucePlanks,true);
    }
    put(x+1,floor+3,z+1,B.cobweb,true);
    // Side supply alcove with chest
    put(x+3,floor+1,z,B.chest,true);
    put(x+3,floor+1,z+1,B.barrel,true);
    put(x+3,floor+2,z,B.sprucePlanks,true);
    return;
  }

  // kind === 'ruin'
  if(variant<.42){
    // Ruined Obsidian Portal Shrine with netherrack patches, gold/glowstone accent & adventurer chest
    const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
    foundationRect(g,put,x,z,floor,4,4,B.mossyCobble,B.stoneBricks,8);
    for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
      const r=hash3(x+dx,1,z+dz,g.seed^903);
      if(r<.28)put(x+dx,floor,z+dz,B.netherrack,true);
      else if(r<.52)put(x+dx,floor,z+dz,weatheredStone(g,x+dx,floor,z+dz),true);
    }
    // Partial obsidian portal frame along X (dx=-1..2, y=1..5, dz=0)
    for(let dx=-1;dx<=2;dx++)put(x+dx,floor+1,z,B.obsidian,true);
    for(let y=2;y<=4;y++){
      put(x-1,floor+y,z,B.obsidian,true);
      if(y<4||hash3(x,y,z,g.seed)>.45)put(x+2,floor+y,z,B.obsidian,true);
    }
    put(x-1,floor+5,z,B.chiseledStoneBricks,true);
    put(x,floor+5,z,B.obsidian,true);
    put(x-2,floor+1,z+1,B.glowstone,true);
    // Fallen obsidian blocks & chest
    put(x+3,floor+1,z-1,B.obsidian,true);
    put(x+2,floor+1,z+2,B.chest,true);
    put(x-2,floor+1,z-2,B.chiseledStoneBricks,true);
    return;
  }

  // Ancient Pillared Temple / Manor Ruin with arches, chiseled altar, cobwebs & treasure chest
  const floor=suitableV5(g,x,z,4,4,5);if(floor===null)return;
  foundationRect(g,put,x,z,floor,4,4,B.mossyCobble,B.stoneBricks,8);
  for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
    const r=hash3(x+dx,3,z+dz,g.seed^317);
    if(r<.22)put(x+dx,floor,z+dz,B.moss,true);
    else if(r<.5)put(x+dx,floor,z+dz,weatheredStone(g,x+dx,floor,z+dz),true);
  }
  for(let dz=-4;dz<=4;dz+=2)for(let dx=-4;dx<=4;dx+=2){
    if(Math.abs(dx)!==4&&Math.abs(dz)!==4)continue;
    const h=2+Math.floor(hash3(x+dx,39,z+dz,g.seed)*4);
    for(let y=1;y<=h;y++)put(x+dx,floor+y,z+dz,y===h?B.chiseledStoneBricks:weatheredStone(g,x+dx,y,z+dz),true);
  }
  // Intact back arch sheltering the altar & chest
  for(let dx=-2;dx<=2;dx++)put(x+dx,floor+4,z+3,weatheredStone(g,x+dx,4,z+3),true);
  for(let y=1;y<=3;y++){put(x-2,floor+y,z+3,B.stoneBricks,true);put(x+2,floor+y,z+3,B.stoneBricks,true);}
  put(x,floor+1,z+2,B.chiseledStoneBricks,true);
  put(x+1,floor+1,z+2,B.chest,true);
  put(x-1,floor+1,z+2,B.barrel,true);
  put(x-1,floor+3,z+3,B.cobweb,true);
}

// --- VILLAGE BUILDINGS (VERSION 5+) ---

function buildVillagePlaza(g:TerrainGenerator,put:Put,vx:number,vz:number,floor:number):void{
  foundationRect(g,put,vx,vz,floor,4,4,B.stoneBricks,B.cobble,9);
  for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
    const corner=Math.abs(dx)===4&&Math.abs(dz)===4,edge=Math.abs(dx)===4||Math.abs(dz)===4;
    put(vx+dx,floor,vz+dz,corner?B.chiseledStoneBricks:edge?B.stoneBricks:(dx+dz)%2===0?B.cobble:B.gravel,true);
  }
  // Covered central well
  for(let y=floor-3;y<=floor;y++)for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
    const rim=Math.abs(dx)===1||Math.abs(dz)===1;
    put(vx+dx,y,vz+dz,rim?B.stoneBricks:B.water,true);
  }
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
    if(Math.abs(dx)===1||Math.abs(dz)===1)put(vx+dx,floor+1,vz+dz,B.stoneBricks,true);
  }
  for(const [px,pz]of[[-1,-1],[1,-1],[-1,1],[1,1]])for(let y=2;y<=4;y++)put(vx+px,floor+y,vz+pz,B.oakLog,true);
  for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++)put(vx+dx,floor+5,vz+dz,B.sprucePlanks,true);
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)put(vx+dx,floor+6,vz+dz,B.oakLog,true);
  // Four corner streetlamps
  for(const [lx,lz]of[[-4,-4],[4,-4],[-4,4],[4,4]]){
    put(vx+lx,floor+1,vz+lz,B.stoneBricks,true);
    put(vx+lx,floor+2,vz+lz,B.oakLog,true);
    put(vx+lx,floor+3,vz+lz,B.oakLog,true);
    put(vx+lx,floor+4,vz+lz,B.glowstone,true);
  }
}

/** Village Church with 12-block bell tower, stained glass windows, pews, wool carpet aisle, altar, bookshelves & chest. */
function buildChurch(g:TerrainGenerator,put:Put,cx:number,cz:number):boolean{
  // Nave: dx ∈ [-4..4], dz ∈ [-5..1]; Bell Tower at front (+Z toward plaza): dx ∈ [-2..2], dz ∈ [2..5]
  const floor=suitableV5(g,cx,cz,4,5,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz-2,floor,4,3,B.cobble,B.stoneBricks,11);
  foundationRect(g,put,cx,cz+3,floor,2,2,B.cobble,B.stoneBricks,14);

  // Nave walls (y=1..5, dx ∈ [-4..4], dz ∈ [-5..2])
  for(let y=1;y<=5;y++)for(let dz=-5;dz<=2;dz++)for(let dx=-4;dx<=4;dx++){
    const wall=Math.abs(dx)===4||dz===-5||dz===2;
    if(!wall)continue;
    if(dz===2&&Math.abs(dx)<=1&&y<=3)continue; // Arch from tower narthex into nave
    const pillar=(Math.abs(dx)===4&&(dz===-5||dz===-2||dz===2))||(dz===-5&&Math.abs(dx)===2);
    if(Math.abs(dx)===4&&(dz===-3||dz===0)&&y>=2&&y<=4){
      put(cx+dx,floor+y,cz+dz,y===3?B.yellowStainedGlass:B.blueStainedGlass,true);
      continue;
    }
    if(dz===-5&&dx===0&&y>=3&&y<=4){
      put(cx+dx,floor+y,cz+dz,B.yellowStainedGlass,true);
      continue;
    }
    put(cx+dx,floor+y,cz+dz,pillar?B.chiseledStoneBricks:y===1?B.cobble:weatheredStone(g,cx+dx,y,cz+dz),true);
  }
  gableRoofAlongZ(put,cx,floor,cz-2,4,3,6,B.sprucePlanks,B.stoneBricks);

  // Bell Tower (dx ∈ [-2..2], dz ∈ [2..5], y=1..11 + battlements y=12)
  for(let y=1;y<=11;y++)for(let dz=2;dz<=5;dz++)for(let dx=-2;dx<=2;dx++){
    const wall=Math.abs(dx)===2||dz===2||dz===5;
    if(!wall){
      if(y===6||y===10)put(cx+dx,floor+y,cz+dz,B.sprucePlanks,true);
      continue;
    }
    if(dz===5&&dx===0&&y<=3)continue; // Front church entrance
    if(dz===2&&Math.abs(dx)<=1&&y<=3)continue; // Open into nave
    if(dz===5&&dx===0&&y===5){put(cx+dx,floor+y,cz+dz,B.yellowStainedGlass,true);continue;} // Rose window
    if(y>=8&&y<=9&&((Math.abs(dx)===2&&dz>=3&&dz<=4)||(dz===5&&Math.abs(dx)<=1)||(dz===2&&Math.abs(dx)<=1)))continue; // Belfry openings
    const corner=Math.abs(dx)===2&&(dz===2||dz===5);
    put(cx+dx,floor+y,cz+dz,corner?B.chiseledStoneBricks:B.stoneBricks,true);
  }
  // Belfry bell light & battlements
  put(cx,floor+9,cz+3,B.glowstone,true);
  for(let dz=2;dz<=5;dz++)for(let dx=-2;dx<=2;dx++){
    const rim=Math.abs(dx)===2||dz===2||dz===5;
    const corner=Math.abs(dx)===2&&(dz===2||dz===5);
    if(rim&&(corner||(dx+dz)%2===0))put(cx+dx,floor+12,cz+dz,B.stoneBricks,true);
  }

  // Interior details: red wool carpet aisle, spruce pews, raised chancel, altar, lectern bookshelf, chest & barrel!
  for(let dz=-4;dz<=4;dz++)put(cx,floor,cz+dz,B.redWool,true);
  for(const pz of[-1,1])for(const side of[-1,1]){
    put(cx+side*2,floor+1,cz+pz,B.sprucePlanks,true);
    put(cx+side*3,floor+1,cz+pz,B.sprucePlanks,true);
  }
  for(let dx=-3;dx<=3;dx++)put(cx+dx,floor,cz-4,B.stoneBricks,true);
  put(cx,floor+1,cz-4,B.chiseledStoneBricks,true);
  put(cx-2,floor+1,cz-4,B.bookshelf,true);
  put(cx-2,floor+2,cz-4,B.bookshelf,true);
  put(cx+3,floor+1,cz-4,B.chest,true);
  put(cx+2,floor+1,cz-4,B.barrel,true);
  put(cx-3,floor+3,cz-2,B.torch,true);
  put(cx+3,floor+3,cz-2,B.torch,true);
  put(cx-1,floor+3,cz+4,B.torch,true);
  put(cx+1,floor+3,cz+4,B.torch,true);
  placeVillageDoor(put,cx,floor,cz+5);
  buildDoorSteps(g,put,cx,floor,cz+5,0,1,B.stoneBricks);
  return true;
}

/** Two-Story Timber Manor with interior stairs, kitchen downstairs, and upstairs bedroom + study (beds, bookshelves, chests). */
function buildTwoStoryHouse(g:TerrainGenerator,put:Put,cx:number,cz:number,doorSouth:boolean):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,4,4,B.cobble,B.oakPlanks,12);
  const doorZ=doorSouth?4:-4;

  // Ground floor (y=1..4) & Second floor (y=5..8), Ceiling at y=5
  for(let y=1;y<=8;y++)for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
    const wall=Math.abs(dx)===4||Math.abs(dz)===4;
    const corner=Math.abs(dx)===4&&Math.abs(dz)===4;
    if(!wall){
      // Second story floor at y=5 with stairwell opening along dx=-3, dz=-2..1
      if(y===5&&!(dx===-3&&dz>=-2&&dz<=1))put(cx+dx,floor+y,cz+dz,B.sprucePlanks,true);
      continue;
    }
    if(dz===doorZ&&dx===0&&y<=2)continue; // Front door
    const win=(y===2||y===3||y===6||y===7)&&((Math.abs(dx)===4&&Math.abs(dz)<=1)||(Math.abs(dz)===4&&Math.abs(dx)===2));
    if(win){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
    const beam=corner||y===5||(Math.abs(dx)===4&&dz===0)||(Math.abs(dz)===4&&Math.abs(dx)===1);
    put(cx+dx,floor+y,cz+dz,beam?B.oakLog:y===1?B.stoneBricks:y<=4?B.oakPlanks:B.birchPlanks,true);
  }
  gableRoofAlongX(put,cx,floor,cz,4,4,9,B.sprucePlanks,B.oakLog);

  // Interior stairs along dx=-3 (from dz=2 up to dz=-1)
  put(cx-3,floor+1,cz+2,B.sprucePlanks,true);
  put(cx-3,floor+2,cz+1,B.sprucePlanks,true);
  put(cx-3,floor+3,cz,B.sprucePlanks,true);
  put(cx-3,floor+4,cz-1,B.sprucePlanks,true);

  // Ground floor interior: carpet, kitchen furnace, workbench, barrel, chest, lighting
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)put(cx+dx,floor,cz+dz,(dx+dz)%2===0?B.redWool:B.whiteWool,true);
  put(cx+3,floor+1,cz-3,B.furnace,true);
  put(cx+2,floor+1,cz-3,B.workbench,true);
  put(cx+3,floor+1,cz-2,B.barrel,true);
  put(cx+3,floor+1,cz+2,B.chest,true);
  put(cx-3,floor+3,cz-2,B.torch,true);
  put(cx+3,floor+3,cz+2,B.torch,true);

  // Upstairs interior (y=6): 2 full beds, bookshelf study wall, bedside chest & blue wool rug!
  for(let dz=-1;dz<=1;dz++)put(cx,floor+5,cz+dz,B.blueWool,true);
  placeBedNS(put,cx+3,floor+6,cz-3);
  placeBedNS(put,cx+1,floor+6,cz-3);
  put(cx+2,floor+6,cz-3,B.chest,true);
  for(let dx=-1;dx<=2;dx++){
    put(cx+dx,floor+6,cz+3,B.bookshelf,true);
    put(cx+dx,floor+7,cz+3,B.bookshelf,true);
  }
  put(cx-3,floor+7,cz-2,B.torch,true);
  put(cx+3,floor+7,cz+2,B.torch,true);

  placeVillageDoor(put,cx,floor,cz+doorZ);
  buildDoorSteps(g,put,cx,floor,cz+doorZ,0,doorSouth?1:-1,B.stoneBricks);
  return true;
}

/** Village Library with tall glass windows, walls of bookshelves, scholar bed, workbench, chest & barrel. */
function buildLibrary(g:TerrainGenerator,put:Put,cx:number,cz:number,doorSouth:boolean):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,4,4,B.stoneBricks,B.oakPlanks,10);
  const doorZ=doorSouth?4:-4,backZ=doorSouth?-3:3;

  for(let y=1;y<=5;y++)for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
    const wall=Math.abs(dx)===4||Math.abs(dz)===4;
    if(!wall)continue;
    if(dz===doorZ&&dx===0&&y<=2)continue;
    const corner=Math.abs(dx)===4&&Math.abs(dz)===4;
    const tallWin=(y>=2&&y<=4)&&((Math.abs(dx)===4&&Math.abs(dz)<=1)||(dz===-doorZ&&Math.abs(dx)===2));
    if(tallWin){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
    put(cx+dx,floor+y,cz+dz,corner||y===5?B.spruceLog:y===1?B.stoneBricks:B.birchPlanks,true);
  }
  gableRoofAlongX(put,cx,floor,cz,4,4,6,B.oakPlanks,B.spruceLog);

  // Blue wool runner & extensive bookshelves
  for(let dz=-2;dz<=2;dz++)put(cx,floor,cz+dz,B.blueWool,true);
  for(let dx=-3;dx<=3;dx++){
    if(Math.abs(dx)===2)continue;
    put(cx+dx,floor+1,cz+backZ,B.bookshelf,true);
    put(cx+dx,floor+2,cz+backZ,B.bookshelf,true);
  }
  for(const side of[-3,3])for(const dz of[-2,2]){
    put(cx+side,floor+1,cz+dz,B.bookshelf,true);
    put(cx+side,floor+2,cz+dz,B.bookshelf,true);
  }
  placeBedNS(put,cx-2,floor+1,cz+(doorSouth?1:-2));
  put(cx+2,floor+1,cz+(doorSouth?2:-2),B.chest,true);
  put(cx+3,floor+1,cz+(doorSouth?1:-1),B.workbench,true);
  put(cx-3,floor+1,cz,B.barrel,true);
  put(cx,floor+4,cz,B.glowstone,true);
  placeVillageDoor(put,cx,floor,cz+doorZ);
  buildDoorSteps(g,put,cx,floor,cz+doorZ,0,doorSouth?1:-1,B.stoneBricks);
  return true;
}

/** Village Blacksmith with stone forge patio, safe lava basin, chimney, dual furnaces, bed, workbench & blacksmith chest! */
function buildBlacksmith(g:TerrainGenerator,put:Put,cx:number,cz:number,doorSouth:boolean):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,4,3,B.cobble,B.stoneBricks,10);
  const frontZ=doorSouth?3:-3,backZ=-frontZ;

  // Enclosed room on dx ∈ [-4..0], Open roofed forge patio on dx ∈ [1..4]
  for(let y=1;y<=4;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-4;dx<=4;dx++){
    if(dx<=0){
      const wall=dx===-4||dx===0||Math.abs(dz)===3;
      if(!wall)continue;
      if(dx===0&&dz===0&&y<=2)continue; // Doorway from forge patio into room
      if(dz===frontZ&&dx===-2&&y===2){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
      if(dx===-4&&dz===0&&y===2){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
      const corner=(dx===-4||dx===0)&&Math.abs(dz)===3;
      put(cx+dx,floor+y,cz+dz,corner?B.oakLog:y===1?B.cobble:B.oakPlanks,true);
    }else{
      // Patio corner posts & back forge wall
      if(dx===4&&Math.abs(dz)===3)put(cx+dx,floor+y,cz+dz,B.oakLog,true);
      else if(dz===backZ&&y<=3)put(cx+dx,floor+y,cz+dz,B.stoneBricks,true);
    }
  }
  // Stone-rimmed flat/stepped roof + chimney
  for(let dz=-4;dz<=4;dz++)for(let dx=-5;dx<=5;dx++){
    const edge=Math.abs(dx)===5||Math.abs(dz)===4;
    put(cx+dx,floor+5,cz+dz,edge?B.stoneBricks:B.sprucePlanks,true);
  }
  for(let dz=-3;dz<=3;dz++)for(let dx=-4;dx<=4;dx++)put(cx+dx,floor+6,cz+dz,B.stoneBricks,true);
  // Forge lava basin & stone chimney on back-east corner (dx=2..4, dz=backZ)
  for(let dx=2;dx<=4;dx++)for(let dzOffset=0;dzOffset<=1;dzOffset++){
    const fz=cz+backZ+(doorSouth?dzOffset:-dzOffset);
    put(cx+dx,floor+1,fz,B.stoneBricks,true);
  }
  const lavaZ=cz+backZ+(doorSouth?1:-1);
  // Surround lava on all 4 horizontal sides + stoneBricks below so it never touches wood!
  put(cx+2,floor+1,lavaZ+(doorSouth?1:-1),B.stoneBricks,true);
  put(cx+3,floor+1,lavaZ+(doorSouth?1:-1),B.stoneBricks,true);
  put(cx+4,floor+1,lavaZ+(doorSouth?1:-1),B.stoneBricks,true);
  put(cx+3,floor+1,lavaZ,B.lava,true);
  for(let y=2;y<=8;y++)put(cx+3,floor+y,cz+backZ,B.stoneBricks,true);

  put(cx+1,floor+1,cz+backZ+(doorSouth?1:-1),B.furnace,true);
  put(cx+1,floor+2,cz+backZ+(doorSouth?1:-1),B.furnace,true);

  // Smithy room interior: wooden floor, bed, chest, workbench, barrel, torch
  for(let dz=-2;dz<=2;dz++)for(let dx=-3;dx<=-1;dx++)put(cx+dx,floor,cz+dz,B.sprucePlanks,true);
  placeBedNS(put,cx-3,floor+1,cz-2);
  put(cx-3,floor+1,cz+2,B.chest,true);
  put(cx-1,floor+1,cz+backZ+(doorSouth?1:-1),B.workbench,true);
  put(cx-2,floor+1,cz+backZ+(doorSouth?1:-1),B.barrel,true);
  put(cx-3,floor+3,cz,B.torch,true);
  placeVillageDoor(put,cx,floor,cz);
  buildDoorSteps(g,put,cx+2,floor,cz+frontZ,0,doorSouth?1:-1,B.cobble);
  return true;
}

/** Cozy Timber-Framed Cottage with overhanging spruce roof, flowerboxes, wool rug, bed, bookshelves, chest, furnace & workbench. */
function buildCottage(g:TerrainGenerator,put:Put,cx:number,cz:number,doorSouth:boolean):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,3,3,B.cobble,B.birchPlanks,9);
  const doorZ=doorSouth?3:-3,backZ=-doorZ;

  for(let y=1;y<=4;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
    const wall=Math.abs(dx)===3||Math.abs(dz)===3;
    if(!wall)continue;
    if(dz===doorZ&&dx===0&&y<=2)continue;
    const corner=Math.abs(dx)===3&&Math.abs(dz)===3;
    if(y===2&&((Math.abs(dx)===3&&dz===0)||(dz===backZ&&dx===0))){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
    put(cx+dx,floor+y,cz+dz,corner?B.oakLog:y===1?B.cobble:B.oakPlanks,true);
  }
  gableRoofAlongZ(put,cx,floor,cz,3,3,5,B.sprucePlanks,B.oakLog);

  // Flowerboxes outside side windows
  for(const side of[-4,4]){
    const ground=g.column(cx+side,cz).height;
    for(let y=Math.min(ground,floor+1);y<=floor+1;y++)put(cx+side,y,cz,B.moss,true);
    put(cx+side,floor+2,cz,side<0?B.poppy:B.dandelion,true);
  }

  // Cozy interior
  for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++)put(cx+dx,floor,cz+dz,dx===0&&dz===0?B.yellowWool:B.redWool,true);
  placeBedNS(put,cx-2,floor+1,cz+(doorSouth?-2:0));
  put(cx+2,floor+1,cz+(doorSouth?-2:2),B.bookshelf,true);
  put(cx+2,floor+2,cz+(doorSouth?-2:2),B.bookshelf,true);
  put(cx+2,floor+1,cz+(doorSouth?2:-2),B.chest,true);
  put(cx+1,floor+1,cz+(doorSouth?-2:2),B.workbench,true);
  put(cx-2,floor+1,cz+(doorSouth?2:-2),B.furnace,true);
  put(cx,floor+3,cz+(doorSouth?-2:2),B.torch,true);
  placeVillageDoor(put,cx,floor,cz+doorZ);
  buildDoorSteps(g,put,cx,floor,cz+doorZ,0,doorSouth?1:-1,B.cobble);
  return true;
}

/** Brick-Chimney Chalet with cherry/birch timber, pitched roof, bed, bookshelves, chest & barrel. */
function buildChalet(g:TerrainGenerator,put:Put,cx:number,cz:number,doorSouth:boolean):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,4,3,B.bricks,B.oakPlanks,9);
  const doorZ=doorSouth?3:-3,backZ=-doorZ;

  for(let y=1;y<=4;y++)for(let dz=-3;dz<=3;dz++)for(let dx=-4;dx<=4;dx++){
    const wall=Math.abs(dx)===4||Math.abs(dz)===3;
    if(!wall)continue;
    if(dz===doorZ&&dx===0&&y<=2)continue;
    const corner=Math.abs(dx)===4&&Math.abs(dz)===3;
    if(y===2&&((Math.abs(dx)===4&&dz===0)||(Math.abs(dz)===3&&Math.abs(dx)===2))){put(cx+dx,floor+y,cz+dz,B.glass,true);continue;}
    put(cx+dx,floor+y,cz+dz,corner?B.cherryLog:y===1?B.bricks:B.cherryPlanks,true);
  }
  gableRoofAlongX(put,cx,floor,cz,4,3,5,B.sprucePlanks,B.cherryLog);
  // Brick chimney
  for(let y=1;y<=8;y++)put(cx+4,floor+y,cz+backZ,B.bricks,true);

  // Interior
  for(let dx=-1;dx<=1;dx++)for(let dz=-1;dz<=1;dz++)put(cx+dx,floor,cz+dz,(dx+dz)%2===0?B.whiteWool:B.redWool,true);
  placeBedNS(put,cx-3,floor+1,cz-1);
  put(cx-3,floor+1,cz+2,B.bookshelf,true);
  put(cx-2,floor+1,cz+(doorSouth?-2:2),B.bookshelf,true);
  put(cx+3,floor+1,cz+(doorSouth?-2:2),B.furnace,true);
  put(cx+2,floor+1,cz+(doorSouth?-2:2),B.workbench,true);
  put(cx+3,floor+1,cz+(doorSouth?2:-2),B.chest,true);
  put(cx+2,floor+1,cz+(doorSouth?2:-2),B.barrel,true);
  put(cx,floor+3,cz+(doorSouth?-2:2),B.torch,true);
  placeVillageDoor(put,cx,floor,cz+doorZ);
  buildDoorSteps(g,put,cx,floor,cz+doorZ,0,doorSouth?1:-1,B.bricks);
  return true;
}

function buildFarmV5(g:TerrainGenerator,put:Put,cx:number,cz:number):boolean{
  const floor=suitableV5(g,cx,cz,4,4,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,4,4,B.oakLog,B.dirt,5);
  for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++){
    const channel=dx===0;
    put(cx+dx,floor,cz+dz,channel?B.water:B.dirt,true);
    put(cx+dx,floor+1,cz+dz,!channel&&hash3(cx+dx,221,cz+dz,g.seed)>.1?B.wheatPlant:0,true);
  }
  // Hay stack & farmer's barrel at corner
  put(cx+4,floor+1,cz+4,B.hayBlock,true);
  put(cx+4,floor+2,cz+4,B.hayBlock,true);
  put(cx+3,floor+1,cz+4,B.hayBlock,true);
  put(cx-4,floor+1,cz+4,B.barrel,true);
  put(cx-4,floor+1,cz,B.torch,true);
  put(cx+4,floor+1,cz,B.torch,true);
  return true;
}

type VillageSideV6='north'|'south'|'east'|'west';

function villageSideV6(slot:VillagePlacementV6):VillageSideV6{
  if(Math.abs(slot.dx)>Math.abs(slot.dz))return slot.dx>0?'west':'east';
  return slot.dz>0?'north':'south';
}

function buildVillageRoadV6(g:TerrainGenerator,put:Put,x0:number,z0:number,x1:number,z1:number):void{
  const steps=Math.max(Math.abs(x1-x0),Math.abs(z1-z0),1);
  for(let t=0;t<=steps;t++){
    const cx=Math.round(x0+(x1-x0)*t/steps),cz=Math.round(z0+(z1-z0)*t/steps);
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const px=cx+dx,pz=cz+dz,h=g.column(px,pz).height;if(h<=SEA_LEVEL+1)continue;
      const edge=Math.abs(dx)===1&&Math.abs(dz)===1,mat=edge?B.cobble:hash3(px,671,pz,g.seed)<.25?B.cobble:B.gravel;
      put(px,h,pz,mat,true);for(let y=1;y<=10;y++)put(px,h+y,pz,0,true);
    }
  }
}

function buildVillageHubV6(g:TerrainGenerator,put:Put,vx:number,vz:number,floor:number,layout:VillageLayoutV6):void{
  if(layout.hub==='well'){buildVillagePlaza(g,put,vx,vz,floor);return;}
  const r=layout.plazaRadius;
  foundationRect(g,put,vx,vz,floor,r,r,B.stoneBricks,B.cobble,9);
  for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
    const edge=Math.abs(dx)===r||Math.abs(dz)===r;
    put(vx+dx,floor,vz+dz,edge?B.stoneBricks:(dx+dz)%2===0?B.cobble:B.gravel,true);
  }
  if(layout.hub==='garden'){
    for(const [dx,dz]of[[-2,-2],[2,-2],[-2,2],[2,2]])put(vx+dx,floor+1,vz+dz,(dx+dz)%2===0?B.poppy:B.dandelion,true);
    for(let dx=-1;dx<=1;dx++)put(vx+dx,floor,vz,dx===0?B.grass:B.moss,true);
  }else if(layout.hub==='fountain'){
    for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
      const rim=Math.abs(dx)===2||Math.abs(dz)===2;
      put(vx+dx,floor+1,vz+dz,rim?B.stoneBricks:B.water,true);
    }
    put(vx,floor+2,vz,B.glowstone,true);
  }else if(layout.hub==='bell'){
    for(const [dx,dz]of[[-2,-2],[2,-2],[-2,2],[2,2]])for(let y=1;y<=3;y++)put(vx+dx,floor+y,vz+dz,B.oakLog,true);
    for(let dx=-2;dx<=2;dx++)for(let dz=-2;dz<=2;dz++)put(vx+dx,floor+4,vz+dz,(dx===0||dz===0)?B.sprucePlanks:B.oakPlanks,true);
    put(vx,floor+5,vz,B.glowstone,true);
  }else{
    for(const [sx,sz,woolA,woolB]of[[-2,-2,B.redWool,B.whiteWool],[2,2,B.blueWool,B.yellowWool]] as const){
      for(const dx of[-2,2])for(let y=1;y<=3;y++)put(vx+sx+dx,floor+y,vz+sz,B.oakLog,true);
      for(let dx=-2;dx<=2;dx++)for(let dz=0;dz<=1;dz++)put(vx+sx+dx,floor+4,vz+sz+dz,(dx+dz)%2===0?woolA:woolB,true);
      put(vx+sx,floor+1,vz+sz,B.barrel,true);put(vx+sx+1,floor+1,vz+sz,B.chest,true);
    }
  }
}

function buildVillageRoofV6(put:Put,cx:number,floor:number,cz:number,model:VillageBuildingModelV6,roofBase:number):void{
  if(model.roofStyle==='gable-x')gableRoofAlongX(put,cx,floor,cz,model.rx,model.rz,roofBase-floor,model.roof,model.trim);
  else if(model.roofStyle==='gable-z')gableRoofAlongZ(put,cx,floor,cz,model.rx,model.rz,roofBase-floor,model.roof,model.trim);
  else if(model.roofStyle==='flat'){
    for(let dz=-model.rz-1;dz<=model.rz+1;dz++)for(let dx=-model.rx-1;dx<=model.rx+1;dx++){
      const edge=Math.abs(dx)===model.rx+1||Math.abs(dz)===model.rz+1;
      put(cx+dx,roofBase,cz+dz,edge?model.trim:model.roof,true);
      if(edge&&model.wallHeight>=4)put(cx+dx,roofBase+1,cz+dz,model.trim,true);
    }
    if(model.detail==='courtyard')put(cx,roofBase,cz,model.glass,true);
  }else{
    const maxStep=Math.min(model.rx,model.rz)+1;
    for(let step=0;step<=maxStep;step++){
      const spanX=model.rx+1-step,spanZ=model.rz+1-step;if(spanX<0||spanZ<0)break;
      for(let dz=-spanZ;dz<=spanZ;dz++)for(let dx=-spanX;dx<=spanX;dx++){
        const edge=Math.abs(dx)===spanX||Math.abs(dz)===spanZ;
        if(edge||step===maxStep)put(cx+dx,roofBase+step,cz+dz,step===maxStep?model.trim:model.roof,true);
      }
    }
  }
}

function buildVillagePorchV6(g:TerrainGenerator,put:Put,cx:number,floor:number,cz:number,model:VillageBuildingModelV6,side:VillageSideV6):void{
  const at=(along:number,depth:number):[number,number]=>side==='south'?[cx+along,cz+model.rz+depth]:side==='north'?[cx+along,cz-model.rz-depth]:side==='east'?[cx+model.rx+depth,cz+along]:[cx-model.rx-depth,cz+along];
  for(let depth=1;depth<=2;depth++)for(let along=-2;along<=2;along++){
    const [x,z]=at(along,depth),ground=g.column(x,z).height;
    for(let y=Math.min(ground,floor);y<=floor;y++)put(x,y,z,model.floor,true);
    for(let y=1;y<=9;y++)put(x,floor+y,z,0,true);
  }
  for(const along of[-2,2]){
    const [x,z]=at(along,2);for(let y=1;y<=2;y++)put(x,floor+y,z,model.trim,true);
  }
  for(let along=-2;along<=2;along++){
    const [x,z]=at(along,2);put(x,floor+3,z,model.roof,true);
  }
}

function buildVillageHouseModelV6(g:TerrainGenerator,put:Put,cx:number,cz:number,slot:VillagePlacementV6):boolean{
  const model=slot.model,floor=suitableV5(g,cx,cz,model.rx,model.rz,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,model.rx,model.rz,model.foundation,model.floor,model.stories===2?15:11);
  const side=villageSideV6(slot),wallHeight=model.wallHeight;
  for(let story=0;story<model.stories;story++){
    const base=floor+story*(wallHeight+1),wallMaterial=story===0?model.wall:model.upperWall;
    for(let dy=1;dy<=wallHeight;dy++)for(let dz=-model.rz;dz<=model.rz;dz++)for(let dx=-model.rx;dx<=model.rx;dx++){
      const boundaryX=Math.abs(dx)===model.rx,boundaryZ=Math.abs(dz)===model.rz;if(!boundaryX&&!boundaryZ)continue;
      const front=side==='south'?dz===model.rz:side==='north'?dz===-model.rz:side==='east'?dx===model.rx:dx===-model.rx;
      const along=side==='south'||side==='north'?dx:dz;
      if(story===0&&front&&along===0&&dy<=2)continue;
      const corner=boundaryX&&boundaryZ;
      const window=(dy===2||dy===3&&model.detail==='hall')&&!corner&&Math.abs(along)===1;
      const verticalBeam=model.detail==='watch'&&boundaryX&&dz===0;
      const id=window?model.glass:corner||verticalBeam?model.trim:dy===1?model.foundation:wallMaterial;
      put(cx+dx,base+dy,cz+dz,id,true);
    }
    if(story<model.stories-1){
      const deck=floor+(story+1)*(wallHeight+1);
      for(let dz=-model.rz+1;dz<model.rz;dz++)for(let dx=-model.rx+1;dx<model.rx;dx++)put(cx+dx,deck,cz+dz,model.floor,true);
    }
  }
  const roofBase=floor+model.stories*(wallHeight+1);
  buildVillageRoofV6(put,cx,floor,cz,model,roofBase);
  if(model.porch||model.detail==='veranda'||model.detail==='hall')buildVillagePorchV6(g,put,cx,floor,cz,model,side);

  // villageAccessV6 expects the village origin; cx/cz are already offset by slot.dx/dz.
  const access=villageAccessV6(cx-slot.dx,cz-slot.dz,slot);
  placeVillageDoor(put,access.doorX,floor,access.doorZ);
  buildDoorSteps(g,put,access.doorX,floor,access.doorZ,access.outDx,access.outDz,model.foundation);

  if(model.role==='home'){
    const bedY=floor+(model.stories===2?wallHeight+2:1);
    placeBedNS(put,cx-model.rx+1,bedY,cz-model.rz+1);
    put(cx+model.rx-1,floor+1,cz+model.rz-1,B.chest,true);
    put(cx+model.rx-1,floor+1,cz-model.rz+1,B.workbench,true);
    put(cx-model.rx+1,floor+1,cz+model.rz-1,B.furnace,true);
    put(cx+model.rx-1,floor+1,cz,B.barrel,true);
    put(cx,floor+1,cz-model.rz+1,B.bookshelf,true);
    if(side==='north'||side==='south'){
      put(cx+model.rx-1,floor+2,cz,B.torch,true);
      if(model.stories===2)put(cx-model.rx+1,floor+wallHeight+3,cz,B.torch,true);
    }else{
      put(cx,floor+2,cz+model.rz-1,B.torch,true);
      if(model.stories===2)put(cx,floor+wallHeight+3,cz-model.rz+1,B.torch,true);
    }
  }else{
    put(cx-model.rx+1,floor+1,cz-model.rz+1,B.chest,true);
    put(cx+model.rx-1,floor+1,cz-model.rz+1,B.barrel,true);
    put(cx+model.rx-1,floor+2,cz,B.torch,true);
    for(let dx=-1;dx<=1;dx++)put(cx+dx,floor,cz+model.rz-1,model.accent,true);
    if(model.role==='civic')for(let dx=-2;dx<=2;dx++)put(cx+dx,floor+1,cz-model.rz+1,B.bookshelf,true);
  }
  if(model.detail==='hall'){
    for(const along of[-2,2]){
      if(side==='north'||side==='south'){
        const z=side==='south'?cz+model.rz+1:cz-model.rz-1;
        for(let y=1;y<=3;y++)put(cx+along,floor+y,z,model.trim,true);
        put(cx+along,floor+3,z,model.accent,true);
      }else{
        const x=side==='east'?cx+model.rx+1:cx-model.rx-1;
        for(let y=1;y<=3;y++)put(x,floor+y,cz+along,model.trim,true);
        put(x,floor+3,cz+along,model.accent,true);
      }
    }
  }
  if(model.detail==='courtyard')for(const [dx,dz]of[[-1,-1],[1,-1],[-1,1],[1,1]])put(cx+dx,floor+1,cz+dz,B.dandelion,true);
  if(model.detail==='watch')for(let y=1;y<=3;y++)put(cx+model.rx-1,roofBase+y,cz-model.rz+1,B.stoneBricks,true);
  if(model.chimney){
    const chimneyX=cx+model.rx+1,chimneyZ=side==='south'?cz-model.rz+1:cz+model.rz-1,ground=g.column(chimneyX,chimneyZ).height;
    for(let y=Math.min(ground,floor);y<=roofBase+3;y++)put(chimneyX,y,chimneyZ,B.bricks,true);
  }
  if(model.builder==='granary'){
    put(cx-model.rx-1,floor+1,cz,B.hayBlock,true);put(cx-model.rx-1,floor+2,cz,B.hayBlock,true);
    put(cx-model.rx-1,floor+1,cz+1,B.barrel,true);
  }
  return true;
}

function buildVillageMarketModelV6(g:TerrainGenerator,put:Put,cx:number,cz:number,model:VillageBuildingModelV6):boolean{
  const floor=suitableV5(g,cx,cz,model.rx,model.rz,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,model.rx,model.rz,B.cobble,B.gravel,7);
  const rows=model.id==='market-square'?[-2,2]:[-3,0,3];
  for(let index=0;index<rows.length;index++){
    const z=rows[index];
    for(const x of[-3,3])for(let y=1;y<=3;y++)put(cx+x,floor+y,cz+z,B.oakLog,true);
    for(let x=-3;x<=3;x++){
      put(cx+x,floor+4,cz+z,((x+index)%2===0)?model.roof:model.accent,true);
      if(index===0)put(cx+x,floor+4,cz+z+(z<0?1:-1),((x+index)%2===0)?model.accent:model.roof,true);
    }
    put(cx-2,floor+1,cz+z,B.barrel,true);
    put(cx,floor+1,cz+z,B.oakPlanks,true);
    put(cx+2,floor+1,cz+z,index%2?B.workbench:B.chest,true);
    put(cx,floor+2,cz+z,B.torch,true);
  }
  return true;
}

function buildVillageStableV6(g:TerrainGenerator,put:Put,cx:number,cz:number,slot:VillagePlacementV6):boolean{
  const model=slot.model,floor=suitableV5(g,cx,cz,model.rx,model.rz,6);if(floor===null)return false;
  foundationRect(g,put,cx,cz,floor,model.rx,model.rz,model.foundation,model.floor,10);
  const side=villageSideV6(slot);
  for(let y=1;y<=4;y++)for(let dz=-model.rz;dz<=model.rz;dz++)for(let dx=-model.rx;dx<=model.rx;dx++){
    const boundaryX=Math.abs(dx)===model.rx,boundaryZ=Math.abs(dz)===model.rz;if(!boundaryX&&!boundaryZ)continue;
    const front=side==='south'?dz===model.rz:side==='north'?dz===-model.rz:side==='east'?dx===model.rx:dx===-model.rx;
    const along=side==='south'||side==='north'?dx:dz;
    if(front&&Math.abs(along)<=2)continue;
    const corner=boundaryX&&boundaryZ;put(cx+dx,floor+y,cz+dz,corner||y===1?model.trim:model.wall,true);
  }
  buildVillageRoofV6(put,cx,floor,cz,model,floor+5);
  for(let dx=-2;dx<=2;dx+=4)for(let dz=-1;dz<=1;dz++)put(cx+dx,floor+1,cz+dz,B.hayBlock,true);
  for(let dz=-2;dz<=2;dz++)put(cx,floor+1,cz+dz,B.fence,true);
  if(side==='north'||side==='south')put(cx+model.rx-1,floor+2,cz,B.torch,true);
  else put(cx,floor+2,cz+model.rz-1,B.torch,true);
  put(cx-model.rx+1,floor+1,cz,B.barrel,true);
  return true;
}

function buildVillageModelV6(g:TerrainGenerator,put:Put,vx:number,vz:number,slot:VillagePlacementV6):void{
  const cx=vx+slot.dx,cz=vz+slot.dz,model=slot.model,south=slot.dz<0||slot.dz===0&&slot.dx>=0;
  if(model.builder==='church')buildChurch(g,put,cx,cz);
  else if(model.builder==='manor')buildTwoStoryHouse(g,put,cx,cz,south);
  else if(model.builder==='library')buildLibrary(g,put,cx,cz,south);
  else if(model.builder==='blacksmith')buildBlacksmith(g,put,cx,cz,south);
  else if(model.builder==='cottage')buildCottage(g,put,cx,cz,south);
  else if(model.builder==='chalet')buildChalet(g,put,cx,cz,south);
  else if(model.builder==='market')buildVillageMarketModelV6(g,put,cx,cz,model);
  else if(model.builder==='farm')buildFarmV5(g,put,cx,cz);
  else if(model.builder==='stable')buildVillageStableV6(g,put,cx,cz,slot);
  else buildVillageHouseModelV6(g,put,cx,cz,slot);
}

function buildVillageV5(g:TerrainGenerator,put:Put,vx:number,vz:number):void{
  const design=villageDesignV6(g,vx,vz),plazaFloor=villageSiteFloorV6(g,vx,vz,design.layout.plazaRadius,design.layout.plazaRadius,5);
  if(plazaFloor===null||!villageDesignViableV6(g,vx,vz))return;
  const viable=design.slots.filter(slot=>villageSiteFloorV6(g,vx+slot.dx,vz+slot.dz,slot.model.rx,slot.model.rz,6)!==null);
  for(const slot of viable){
    const access=villageAccessV6(vx,vz,slot);
    buildVillageRoadV6(g,put,vx,vz,access.doorX,access.doorZ);
  }
  buildVillageHubV6(g,put,vx,vz,plazaFloor,design.layout);
  for(const slot of viable)buildVillageModelV6(g,put,vx,vz,slot);
}

export function generateStructures(g:TerrainGenerator,ox:number,oz:number,size:number,put:Put,anchors?:readonly StructureAnchor[]):void{
  for(const anchor of anchors??structureAnchors(g,ox,oz,size)){
    const {x,z,kind}=anchor;
    if(g.version>=5){
      if(kind==='village')buildVillageV5(g,put,x,z);
      else buildAbandonedStructure(g,put,x,z,kind);
      continue;
    }
    // Legacy version 2..4 generation
    if(kind==='cabin'){cabinLegacy(g,put,x,z,true);continue;}
    if(kind==='well'){wellLegacy(g,put,x,z);continue;}
    if(kind==='village'){
      const layout=legacyVillageLayout();
      const accepted=layout.filter(([dx,dz])=>suitableLegacy(g,x+dx,z+dz,3)!==null);
      if(accepted.length<2)continue;
      for(const [dx,dz]of accepted)cabinLegacy(g,put,x+dx,z+dz,false);
      wellLegacy(g,put,x,z);
      for(const [dx,dz]of accepted){
        const length=Math.max(Math.abs(dx),Math.abs(dz));
        for(let t=0;t<=length;t++){
          const px=x+Math.round(dx*t/length),pz=z+Math.round(dz*t/length),h=g.column(px,pz).height;
          if(Math.abs(px-(x+dx))<=3&&Math.abs(pz-(z+dz))<=3)continue;
          if(h>SEA_LEVEL+2&&Math.abs(h-g.column(px-1,pz).height)<3){put(px,h,pz,B.gravel,true);for(let y=1;y<3;y++)put(px,h+y,pz,0,true);}
        }
      }
      continue;
    }
    const radius=kind==='tower'?2:3,floor=suitableLegacy(g,x,z,radius);if(floor===null)continue;
    foundationLegacy(g,put,x,z,floor,radius,B.mossyCobble);
    for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
      if(Math.abs(dx)!==radius&&Math.abs(dz)!==radius)continue;
      const h=kind==='tower'?4+Math.floor(hash3(x+dx,38,z+dz,g.seed)*5):1+Math.floor(hash3(x+dx,39,z+dz,g.seed)*3);
      for(let y=1;y<=h;y++){if(dz===-radius&&dx===0&&y<=2)continue;put(x+dx,floor+y,z+dz,hash3(x+dx,y,z+dz,g.seed)<.35?B.mossyCobble:B.stoneBricks,true);}
    }
    for(let y=1;y<10;y++)for(let dz=-radius+1;dz<radius;dz++)for(let dx=-radius+1;dx<radius;dx++)put(x+dx,floor+y,z+dz,0,true);
  }
}
