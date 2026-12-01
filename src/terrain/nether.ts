import { B } from '../blocks/registry';
import { CHUNK_SIZE as S,PAD_SIZE,PAD_HEIGHT,WORLD_HEIGHT as H,padIndex } from '../core/constants';
import { clamp,hash3 } from '../utils/math';
import { Noise } from './noise';
import type { Edit } from './generator';

export type NetherBiome='Ermos do Nether'|'Floresta carmesim'|'Floresta distorcida'|'Vale das almas'|'Deltas de basalto';
export interface NetherAnchor{x:number;y:number;z:number;kind:'citadel'|'bridge'|'tower';}

export const NETHER_LAVA_LEVEL=31;

/** Deterministic Nether terrain with broad, connected caverns, a lava sea and five biomes. */
export class NetherGenerator{
  private noise:Noise;private climate:Noise;
  constructor(readonly seed:number,readonly version=1){this.noise=new Noise(seed^0x451aa9);this.climate=new Noise(seed^0x7f4a7c15);}
  biome(x:number,z:number):NetherBiome{
    const heat=this.climate.fbm2(x*.0022+91,z*.0022-43,3),humidity=this.climate.fbm2(x*.0024-181,z*.0024+137,3);
    if(humidity>.36&&heat>.02)return'Floresta carmesim';
    if(humidity>.3&&heat<-.08)return'Floresta distorcida';
    if(humidity<-.34&&heat<.18)return'Vale das almas';
    if(heat>.42&&humidity<.1)return'Deltas de basalto';
    return'Ermos do Nether';
  }
  height(x:number,z:number):number{
    return this.heightForBiome(this.biome(x,z),x,z);
  }
  private heightForBiome(biome:NetherBiome,x:number,z:number):number{
    const continental=this.noise.fbm2(x*.0028-41,z*.0028+17,4);
    const ridges=this.noise.fbm2(x*.014+53,z*.014-29,3);
    const roughness=this.noise.fbm2(x*.06+111,z*.06-73,2);
    const offset=biome==='Deltas de basalto'?8:biome==='Vale das almas'?-6:biome==='Floresta distorcida'?3:biome==='Floresta carmesim'?1:0;
    return clamp(Math.round(35+continental*18+ridges*12+roughness*6+offset),24,70);
  }
  private ceiling(x:number,z:number):number{
    const v6=this.version>=6,base=v6?103.5:96,amplitude=v6?4.5:9,min=v6?99:87,max=v6?108:106;
    return clamp(Math.round(base+this.noise.fbm2(x*.0035-211,z*.0035+97,3)*amplitude),min,max);
  }
  private surface(biome:NetherBiome,x:number,z:number):number{
    const mix=hash3(Math.floor(x/3),37,Math.floor(z/3),this.seed);
    if(biome==='Floresta carmesim')return B.crimsonNylium;
    if(biome==='Floresta distorcida')return B.warpedNylium;
    if(biome==='Vale das almas')return mix<.48?B.soulSand:B.soulSoil;
    if(biome==='Deltas de basalto')return mix<.58?B.basalt:B.blackstone;
    return B.netherrack;
  }
  private rock(biome:NetherBiome,x:number,y:number,z:number,floor:number):number{
    if(biome==='Deltas de basalto'){const mix=hash3(Math.floor(x/4),Math.floor(y/5),Math.floor(z/4),this.seed);return mix<.54?B.basalt:mix<.72?B.blackstone:B.netherrack;}
    if(biome==='Vale das almas'&&y<=floor&&y>=floor-2)return hash3(x,y,z,this.seed)<.5?B.soulSoil:B.soulSand;
    return B.netherrack;
  }
  anchors(ox:number,oz:number,size:number):NetherAnchor[]{
    const out:NetherAnchor[]=[];
    const spacing=this.version>=6?240:224,chance=this.version>=6?.24:.26,offsetRange=spacing-96;
    for(let gz=Math.floor((oz-40)/spacing);gz<=Math.floor((oz+size+40)/spacing);gz++)for(let gx=Math.floor((ox-40)/spacing);gx<=Math.floor((ox+size+40)/spacing);gx++){
      if(hash3(gx,17,gz,this.seed)>chance)continue;
      const x=gx*spacing+48+Math.floor(hash3(gx,18,gz,this.seed)*offsetRange),z=gz*spacing+48+Math.floor(hash3(gx,19,gz,this.seed)*offsetRange),y=Math.max(31,this.height(x,z)+3),kind=(['citadel','bridge','tower']as const)[Math.floor(hash3(gx,20,gz,this.seed)*3)];
      if(x+38>=ox-1&&x-38<=ox+size&&z+38>=oz-1&&z-38<=oz+size)out.push({x,y,z,kind});
    }return out;
  }
  generate(cx:number,cz:number,edits:Edit[]=[]):Uint16Array{
    const data=new Uint16Array(PAD_SIZE*PAD_SIZE*PAD_HEIGHT),ox=cx*S,oz=cz*S,strideY=PAD_SIZE*PAD_SIZE;
    for(let z=-1;z<=S;z++)for(let x=-1;x<=S;x++){
      const wx=ox+x,wz=oz+z,biome=this.biome(wx,wz),floor=this.heightForBiome(biome,wx,wz),ceiling=this.ceiling(wx,wz);
      let idx=padIndex(x,-1,z);
      for(let y=-1;y<H;y++,idx+=strideY){
        let id=0;
        if(y<3||y>=H-3)id=B.bedrock;
        else{
          if(y<=floor)id=y===floor?this.surface(biome,wx,wz):this.rock(biome,wx,y,wz,floor);
          else if(y>=ceiling)id=this.rock(biome,wx,y,wz,floor);
          else if(y<=NETHER_LAVA_LEVEL)id=B.lava;
          // Natural netherrack never spawns as a free-floating noise blob: open space is air/lava.
          if(y===ceiling-1&&hash3(Math.floor(wx/2),y,Math.floor(wz/2),this.seed)>.992)id=B.glowstone;
        }
        data[idx]=id;
      }
      if(floor>NETHER_LAVA_LEVEL&&floor+1<ceiling-3&&data[padIndex(x,floor,z)]!==0){
        const plant=hash3(wx,83,wz,this.seed);
        if(biome==='Floresta carmesim'&&plant>.73)data[padIndex(x,floor+1,z)]=plant>.94?B.crimsonFungus:B.crimsonRoots;
        if(biome==='Floresta distorcida'&&plant>.7)data[padIndex(x,floor+1,z)]=plant>.93?B.warpedFungus:B.warpedRoots;
      }
    }
    const put=(wx:number,y:number,wz:number,id:number,replace=false)=>{const x=wx-ox,z=wz-oz;if(x>=-1&&x<=S&&z>=-1&&z<=S&&y>2&&y<H-3){const index=padIndex(x,y,z),old=data[index];if(replace||old===0||old===B.crimsonRoots||old===B.warpedRoots||old===B.crimsonFungus||old===B.warpedFungus)data[index]=id;}};

    // Huge fungi are anchored globally so their caps remain continuous at chunk borders.
    for(let gz=Math.floor((oz-6)/7);gz<=Math.floor((oz+S+6)/7);gz++)for(let gx=Math.floor((ox-6)/7);gx<=Math.floor((ox+S+6)/7);gx++){
      const roll=hash3(gx,91,gz,this.seed),wx=gx*7+1+Math.floor(hash3(gx,92,gz,this.seed)*5),wz=gz*7+1+Math.floor(hash3(gx,93,gz,this.seed)*5),biome=this.biome(wx,wz);
      if(!['Floresta carmesim','Floresta distorcida'].includes(biome)||roll>.43)continue;
      const floor=this.height(wx,wz),ceiling=this.ceiling(wx,wz),height=5+Math.floor(hash3(gx,94,gz,this.seed)*5);if(floor<=NETHER_LAVA_LEVEL||floor+height+3>=ceiling)continue;
      const warped=biome==='Floresta distorcida',stem=warped?B.warpedStem:B.crimsonStem,wart=warped?B.warpedWartBlock:B.netherWartBlock;
      for(let y=1;y<=height;y++)put(wx,floor+y,wz,stem,true);
      for(let yy=height-2;yy<=height+1;yy++){
        const radius=yy===height+1?1:yy===height-2?2:3;
        for(let dz=-radius;dz<=radius;dz++)for(let dx=-radius;dx<=radius;dx++){
          if(Math.abs(dx)+Math.abs(dz)>radius+1||Math.abs(dx)===radius&&Math.abs(dz)===radius&&hash3(wx+dx,yy,wz+dz,this.seed)<.55)continue;
          const lamp=yy<=height&&hash3(wx+dx,yy+307,wz+dz,this.seed)>.955;put(wx+dx,floor+yy,wz+dz,lamp?B.shroomlight:wart,true);
        }
      }
    }
    // Basalt deltas receive clustered pillars instead of a flat recolor.
    for(let gz=Math.floor((oz-4)/8);gz<=Math.floor((oz+S+4)/8);gz++)for(let gx=Math.floor((ox-4)/8);gx<=Math.floor((ox+S+4)/8);gx++){
      const wx=gx*8+2+Math.floor(hash3(gx,121,gz,this.seed)*4),wz=gz*8+2+Math.floor(hash3(gx,122,gz,this.seed)*4);if(this.biome(wx,wz)!=='Deltas de basalto'||hash3(gx,123,gz,this.seed)>.62)continue;
      const floor=this.height(wx,wz),height=2+Math.floor(hash3(gx,124,gz,this.seed)*8);for(let y=1;y<=height;y++)put(wx,floor+y,wz,B.basalt,true);
    }
    // Small ceiling clusters make caves readable without flooding them with emissive blocks.
    for(let gz=Math.floor((oz-3)/11);gz<=Math.floor((oz+S+3)/11);gz++)for(let gx=Math.floor((ox-3)/11);gx<=Math.floor((ox+S+3)/11);gx++){
      if(hash3(gx,141,gz,this.seed)<.78)continue;const wx=gx*11+3,wz=gz*11+3,top=this.ceiling(wx,wz)-1,length=1+Math.floor(hash3(gx,142,gz,this.seed)*3);
      for(let y=0;y<length;y++){put(wx,top-y,wz,B.glowstone,true);if(y===0&&hash3(gx,143,gz,this.seed)>.5)put(wx+1,top,wz,B.glowstone,true);}
    }

    for(const a of this.anchors(ox,oz,S)){
      const tile=(x:number,y:number,z:number)=>hash3(x,y,z,this.seed)<.23?B.crackedNetherBricks:B.netherBricks;
      const deck=(r:number)=>{for(let dz=-r;dz<=r;dz++)for(let dx=-r;dx<=r;dx++){
        for(let y=a.y;y<=a.y+6;y++)put(a.x+dx,y,a.z+dz,y===a.y?tile(a.x+dx,y,a.z+dz):0,true);
        if(Math.abs(dx)===r||Math.abs(dz)===r)for(let h=1;h<=2;h++)if(hash3(a.x+dx,h,a.z+dz,this.seed)>.12)put(a.x+dx,a.y+h,a.z+dz,tile(a.x+dx,h,a.z+dz),true);
      }};
      deck(a.kind==='citadel'?8:4);
      const tower=(x:number,z:number)=>{const ground=this.height(x,z);for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++)for(let y=Math.min(a.y,ground);y<=a.y+14;y++){
        const wall=Math.abs(dx)===3||Math.abs(dz)===3,door=dz===-3&&dx===0&&y>a.y&&y<a.y+3;
        put(x+dx,y,z+dz,y<=a.y||y===a.y+13||wall&&!door?tile(x+dx,y,z+dz):0,true);
      }put(x,a.y+1,z,B.chest,true);put(x+2,a.y+1,z+2,B.glowstone,true);};
      if(a.kind!=='bridge')tower(a.x,a.z);if(a.kind==='citadel')tower(a.x+24,a.z+12);
      const length=a.kind==='tower'?14:35;for(let t=-length;t<=length;t++)for(let dz=-2;dz<=2;dz++){
        const x=a.x+t,z=a.z+dz;put(x,a.y,z,tile(x,a.y,z),true);for(let h=1;h<=3;h++)put(x,a.y+h,z,Math.abs(dz)===2&&h===1?B.redNetherBricks:0,true);
        if(t%10===0&&Math.abs(dz)===2){const ground=this.height(x,z);for(let y=Math.min(ground,a.y);y<a.y;y++)put(x,y,z,B.blackstone,true);}
      }
      if(a.kind!=='bridge'){put(a.x+1,a.y+1,a.z+1,B.chest,true);put(a.x+2,a.y+2,a.z+2,B.glowstone,true);}
    }
    for(const[x,y,z,id]of edits)put(x,y,z,id,true);return data;
  }
  findSpawn():{x:number;y:number;z:number}{
    let best={x:0,z:0,height:-Infinity};
    for(let r=0;r<=512;r+=4)for(const[x,z]of[[r,0],[-r,0],[0,r],[0,-r]]){
      const height=this.height(x,z),gap=this.ceiling(x,z)-height;
      if(height>best.height&&gap>8)best={x,z,height};
      if(height>NETHER_LAVA_LEVEL+1&&gap>12)return{x:x+.5,y:height+1.02,z:z+.5};
    }
    return{x:best.x+.5,y:Math.max(best.height+1.02,NETHER_LAVA_LEVEL+2),z:best.z+.5};
  }
}
