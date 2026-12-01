import { B,isWaterId } from '../blocks/registry';
import { CHUNK_SIZE, PAD_HEIGHT, PAD_SIZE, SEA_LEVEL, WORLD_HEIGHT, padIndex } from '../core/constants';
import { clamp, hash3, seedHash, smoothstep } from '../utils/math';
import { Noise } from './noise';
import { generateStructures,isInsideVillageTreeClearance,structureAnchors,villageTreeClearances } from './structures';
import { generateUnderground } from './underground';
import { NetherGenerator,type NetherBiome } from './nether';
import type { Dimension } from '../world/types';

export type Biome = 'Pradaria' | 'Floresta' | 'Deserto' | 'Alpes' | 'Costa' | 'Bosque de cerejeiras'|NetherBiome;
export interface Column { height: number; biome: Biome; river: number; moisture: number; temperature: number }
export type Edit = [number, number, number, number];

export class TerrainGenerator {
  readonly seed: number;
  private readonly n: Noise;
  private readonly climate: Noise;
  private readonly caves: Noise;
  private readonly nether:NetherGenerator;
  private readonly colCache=new Map<number,Column>();
  constructor(seed: string,readonly version=1,readonly dimension:Dimension='overworld') { this.seed = seedHash(seed); this.n = new Noise(this.seed); this.climate = new Noise(this.seed ^ 0x6a09e667); this.caves = new Noise(this.seed ^ 0xbb67ae85);this.nether=new NetherGenerator(this.seed,version); }
  column(x: number, z: number): Column {
    const xi=x|0,zi=z|0;
    const useCache=xi===x&&zi===z&&xi>=-33554432&&xi<33554432&&zi>=-33554432&&zi<33554432;
    const key=useCache?(xi+33554432)*67108864+(zi+33554432):0;
    if(useCache){
      const hit=this.colCache.get(key);
      if(hit)return hit;
    }
    let col:Column;
    if(this.dimension==='nether'){
      const biome=this.nether.biome(x,z);
      col={height:this.nether.height(x,z),biome,river:0,moisture:-1,temperature:1};
    }else if(this.version>=2){
      col=this.regionalColumn(x,z);
    }else{
      const continent = this.n.fbm2(x * 0.004, z * 0.004, 3);
      const detail = this.n.fbm2(x * 0.025, z * 0.025, 3);
      const mountain = smoothstep(0.1, 0.55, this.n.two(x * 0.006 + 153, z * 0.006 - 187));
      const ridge = 1 - Math.abs(this.n.two(x * 0.015 - 37, z * 0.015 + 29));
      const river = Math.abs(this.climate.two(x * 0.008 + 73, z * 0.008 - 35));
      const moisture = this.climate.fbm2(x * 0.006 - 71, z * 0.006 + 123, 3);
      const temperature = this.climate.two(x * 0.003 + 450, z * 0.003 - 330);
      let height = 35 + continent * 39 + detail * 9 + mountain * (19 + ridge * 28);
      const riverBlend = 1 - smoothstep(0.018, 0.065, river);
      if (mountain < 0.48) height = height * (1 - riverBlend * 0.93) + (SEA_LEVEL - 2) * riverBlend * 0.93;
      height = clamp(Math.floor(height), 12, WORLD_HEIGHT - 13);
      const biome: Biome = height <= SEA_LEVEL + 2 ? 'Costa' : height > 66 || temperature < -0.44 ? 'Alpes' : temperature > 0.13 && moisture < -0.12 ? 'Deserto' : moisture > 0.3 ? 'Bosque de cerejeiras' : moisture > -0.05 ? 'Floresta' : 'Pradaria';
      col={ height, biome, river, moisture, temperature };
    }
    if(useCache){
      if(this.colCache.size>=8192)this.colCache.clear();
      this.colCache.set(key,col);
    }
    return col;
  }
  private regionalColumn(x:number,z:number):Column{
    const continent=this.n.fbm2(x*.0016,z*.0016,4),erosion=this.climate.fbm2(x*.0032-530,z*.0032+171,3);
    const moisture=this.climate.fbm2(x*.0015-71,z*.0015+123,3),temperature=this.climate.two(x*.0011+450,z*.0011-330);
    const mountain=smoothstep(.05,.5,this.n.two(x*.0028+153,z*.0028-187))*(1-smoothstep(-.15,.55,erosion));
    const ridge=1-Math.abs(this.n.fbm2(x*.006-37,z*.006+29,3)),flatness=smoothstep(-.45,.35,erosion),detail=this.n.fbm2(x*.014,z*.014,3);
    const giant=this.version>=5?this.giantMountain(x,z):0;
    const warpX=this.version>=6?this.climate.two(x*.0012+97,z*.0012-37)*18:0;
    const warpZ=this.version>=6?this.climate.two(x*.0011-61,z*.0011+113)*18:0;
    const river=Math.abs(this.climate.two((x+warpX)*.0038+73,(z+warpZ)*.0038-35));
    const bankNoise=this.version>=6?this.climate.two(x*.055+211,z*.055-167):0;
    let h=36+continent*43+detail*(2+(1-flatness)*7)+mountain*(21+ridge*35)+giant;
    const innerWidth=this.version>=6 ? .014+Math.max(0,bankNoise)*.006 : .016;
    const outerWidth=this.version>=6 ? .044+Math.max(0,-bankNoise)*.009 : .045;
    const riverBlend=1-smoothstep(innerWidth,outerWidth,river);
    if(mountain<.55&&giant<3){
      const riverFloor=this.version>=6?SEA_LEVEL-2.35+this.climate.two(x*.065+43,z*.065+109)*.58:SEA_LEVEL-3;
      h=h*(1-riverBlend*.96)+riverFloor*riverBlend*.96;
      // Wider, gently uneven channel beds avoid a sharp V-shaped cross section.
      if(this.version>=5&&riverBlend>(this.version>=6 ? .52 : .72))h=Math.min(h,this.version>=6?riverFloor:SEA_LEVEL-2-(riverBlend>.9?1:0));
    }
    const height=clamp(Math.floor(h),12,WORLD_HEIGHT-13);
    const biome:Biome=height<=SEA_LEVEL+2?'Costa':height>70||temperature<-.45?'Alpes':temperature>.15&&moisture<-.12?'Deserto':moisture>.3?'Bosque de cerejeiras':moisture>-.06?'Floresta':'Pradaria';
    return{height,biome,river,moisture,temperature};
  }
  /** Rare macro peaks are continuous across chunks and deterministic for the world seed. */
  private giantMountain(x:number,z:number):number{
    const spacing=640,gx=Math.floor(x/spacing),gz=Math.floor(z/spacing);let boost=0;
    for(let dz=-1;dz<=1;dz++)for(let dx=-1;dx<=1;dx++){
      const cellX=gx+dx,cellZ=gz+dz,roll=hash3(cellX,211,cellZ,this.seed);if(roll>.2)continue;
      const ax=(cellX+(.16+hash3(cellX,212,cellZ,this.seed)*.68))*spacing,az=(cellZ+(.16+hash3(cellX,213,cellZ,this.seed)*.68))*spacing;
      const radius=115+hash3(cellX,214,cellZ,this.seed)*95,distance=Math.hypot(x-ax,z-az),t=clamp(1-distance/radius,0,1);if(t<=0)continue;
      const dome=t*t*(3-2*t),ridges=.72+(1-Math.abs(this.n.fbm2(x*.008+cellX*7,z*.008+cellZ*11,3)))*.28;
      boost=Math.max(boost,dome*(39+hash3(cellX,215,cellZ,this.seed)*27)*ridges);
    }
    return boost;
  }
  private rareLavaPoolAt(x:number,z:number):boolean{
    const gx=Math.floor(x/56),gz=Math.floor(z/56);
    if(hash3(gx,141,gz,this.seed^581)>.025)return false;
    const ax=gx*56+8+hash3(gx,142,gz,this.seed)*40,az=gz*56+8+hash3(gx,143,gz,this.seed)*40;
    const dx=(x-ax)/2.2,dz=(z-az)/2.2;
    return dx*dx+dz*dz<1.1;
  }
  private baseVoxel(x: number, y: number, z: number, c: Column): number {
    if (y < 0) return B.bedrock;
    if (y === 0 || (y < 3 && hash3(x,y,z,this.seed) > 0.58)) return B.bedrock;
    if (y > c.height) return y <= SEA_LEVEL ? B.water : 0;
    const depth = c.height - y;
    if(this.version>=4&&y>3&&depth>=0){
      const chamber=this.caves.sample(x*.019+19,y*.023+7,z*.019-23);
      let openCave=false;
      if(depth>(this.version>=6?15:8)&&chamber>.43){
        openCave=true;
      }else if(depth>(this.version>=6?21:12)&&chamber>.02&&this.caves.sample(x*.008-83,y*.012+37,z*.008+61)>.43){
        openCave=true;
      }else{
        const canMouth=depth<(this.version>=6?13:14)&&c.height>SEA_LEVEL+2&&chamber>(this.version>=6?.34:.12);
        const canTunnel=depth>(this.version>=6?8:3)&&chamber>(this.version>=6?-.02:-.18);
        if(canMouth||canTunnel){
          const warp=this.caves.sample(x*.009+43,y*.011-19,z*.009-71)*14;
          const tunnel=Math.abs(this.caves.sample((x+warp)*.031,y*.037,(z-warp)*.031));
          const mouthRoughness=Math.max(0,this.caves.sample(x*.047+41,y*.063+11,z*.047-29));
          const mouthWidth=this.version>=6 ? .02+depth*.0011+mouthRoughness*.01 : .034+depth*.0025;
          const tunnelWidth=this.version>=6 ? .022+smoothstep(12,38,depth)*.018 : .078+smoothstep(4,34,depth)*.025;
          openCave=(canMouth&&tunnel<mouthWidth)||(canTunnel&&tunnel<tunnelWidth);
        }
      }
      if(openCave){
        if(this.version>=5&&y>6&&y<=SEA_LEVEL+1&&y>=SEA_LEVEL-8){
          if(c.height<=SEA_LEVEL+4||c.river<.068||
             this.column(x-1,z).height<SEA_LEVEL||this.column(x+1,z).height<SEA_LEVEL||
             this.column(x,z-1).height<SEA_LEVEL||this.column(x,z+1).height<SEA_LEVEL){
            openCave=false;
          }
        }
        if(openCave){
          const lava=this.version>=6?y<=4&&this.rareLavaPoolAt(x,z):y<=6;
          return lava?B.lava:(c.height<SEA_LEVEL&&y>SEA_LEVEL-7?B.water:0);
        }
      }
    }else if (y > 3 && depth > 4) {
      const chamber = this.caves.sample(x * .071 + 19, y * .079 + 7, z * .071 - 23);
      const openCave = chamber > .53 || (chamber > .09 && Math.abs(this.caves.sample(x * .041, y * .053, z * .041)) < .062);
      if (openCave) return y <= 5 ? B.lava : (c.height < SEA_LEVEL && y > SEA_LEVEL - 7 ? B.water : 0);
    }
    if (depth === 0) {
      if(c.biome==='Costa'&&this.version>=6){
        const shore=this.climate.two(x*.08+157,z*.08-203),sediment=this.climate.two(x*.12-79,z*.12+311);
        if(c.height<=SEA_LEVEL-4)return sediment<-.28?B.clay:sediment>.32?B.gravel:B.sand;
        if(c.river<.075){
          if(c.height<SEA_LEVEL-1)return sediment>.4?B.clay:B.sand;
          if(shore+sediment*.12>.03)return B.sand;
          return c.height>SEA_LEVEL?B.grass:B.gravel;
        }
        if(c.height<=SEA_LEVEL+1){
          if(shore>.2+(c.height-SEA_LEVEL)*.08)return B.sand;
          return c.height>SEA_LEVEL?B.grass:B.clay;
        }
        return shore>.08?B.sand:B.grass;
      }
      if (c.biome === 'Costa') return c.height < SEA_LEVEL - 3 && hash3(x,0,z,this.seed) < .25 ? B.clay : B.sand;
      if (c.biome === 'Deserto') return B.sand;
      if (c.biome === 'Alpes') return B.snow;
      return B.grass;
    }
    if(depth<4){
      if(c.biome==='Deserto')return B.sand;
      if(c.biome==='Costa'&&this.version>=6){
        const sediment=this.climate.two(x*.075+157+depth*.013,z*.075-203-depth*.011);
        if(c.river<.075)return sediment>.26?B.gravel:sediment<-.22?B.clay:B.sand;
        if(c.height<=SEA_LEVEL-2)return sediment>.34?B.gravel:sediment<-.18?B.clay:B.sand;
        return depth===1&&sediment<-.3?B.dirt:B.sand;
      }
      return c.biome==='Costa'?B.sand:B.dirt;
    }
    if (c.biome === 'Deserto' && depth < 8) return B.sandstone;
    const ore = hash3(Math.floor(x / 2), Math.floor(y / 2), Math.floor(z / 2), this.seed ^ 991);
    if (ore > .937 && hash3(x,y,z,this.seed ^ 821) > .23) {
      if(this.version>=6){
        if((c.biome==='Alpes'||c.height>46)&&y<40&&ore>.99985)return B.emeraldOre;
        if(y<12&&ore>.9997)return B.diamondOre;
        if(y<45&&ore>.976)return B.ironOre;
        if(y<57&&ore>.96)return B.copperOre;
      }else{
        if (y < 15 && ore > .992) return B.diamondOre;
        if (this.version >= 5 && (c.biome === 'Alpes' || c.height > 46) && y < 40 && ore > .988) return B.emeraldOre;
        if (y < 45 && ore > .97) return B.ironOre;
        if (y < 57 && ore > .955) return B.copperOre;
      }
      return B.coalOre;
    }
    const patch = hash3(Math.floor(x / 5),Math.floor(y / 5),Math.floor(z / 5),this.seed ^ 1234);
    return patch < .027 ? B.granite : patch < .052 ? B.diorite : patch < .08 ? B.andesite : B.stone;
  }
  isNaturalWater(x:number,y:number,z:number):boolean{
    if(this.dimension==='nether')return false;
    return y>=1&&y<=SEA_LEVEL&&this.baseVoxel(x,y,z,this.column(x,z))===B.water;
  }
  generate(cx: number, cz: number, edits: Edit[] = []): Uint16Array {
    if(this.dimension==='nether')return this.nether.generate(cx,cz,edits);
    const data = new Uint16Array(PAD_SIZE * PAD_SIZE * PAD_HEIGHT);
    const ox = cx * CHUNK_SIZE, oz = cz * CHUNK_SIZE, strideY = PAD_SIZE * PAD_SIZE;
    for (let z = -1; z <= CHUNK_SIZE; z++) for (let x = -1; x <= CHUNK_SIZE; x++) {
      const wx = ox + x, wz = oz + z, c = this.column(wx,wz);
      const topFill = Math.max(c.height, SEA_LEVEL);
      let idx = padIndex(x, -1, z);
      for (let y = -1; y <= c.height; y++, idx += strideY) data[idx] = this.baseVoxel(wx,y,wz,c);
      for (let y = c.height + 1; y <= topFill; y++, idx += strideY) data[idx] = B.water;
      if (c.height > SEA_LEVEL + 2 && c.height + 1 < WORLD_HEIGHT&&data[padIndex(x,c.height,z)]!==0) {
        const r = hash3(wx,0,wz,this.seed ^ 482);
        if (c.biome === 'Deserto' && r > .993) for (let y = 1; y <= 2 + Math.floor(r * 713) % 3; y++) data[padIndex(x,c.height+y,z)] = B.cactus;
        else if (c.biome !== 'Deserto' && c.biome !== 'Alpes') {
          const plant = r > .963 ? (r > .987 ? B.wheatPlant : r > .976 ? B.poppy : B.dandelion) : r > .83 ? (c.biome === 'Floresta' && r > .9 ? B.fern : B.shortGrass) : 0;
          if (plant) data[padIndex(x,c.height+1,z)] = plant;
        }
      }
    }
    // Every tree anchor is global and deterministic, including anchors outside chunk borders.
    const put = (wx: number,y: number,wz: number,id: number,replace=false) => {
      const x = wx - ox, z = wz - oz;
      if (x < -1 || x > CHUNK_SIZE || z < -1 || z > CHUNK_SIZE || y < 0 || y >= WORLD_HEIGHT) return;
      const index = padIndex(x,y,z), old = data[index];
      if (replace || old === 0 || old === B.shortGrass || old === B.fern || old === B.poppy || old === B.dandelion || old === B.wheatPlant) data[index] = id;
    };
    const treeMargin = this.version >= 5 ? 6 : 5;
    const structureList=this.version>=5?structureAnchors(this,ox-treeMargin,oz-treeMargin,CHUNK_SIZE+treeMargin*2):undefined;
    const villageClearances=structureList?villageTreeClearances(this,structureList):[];
    for (let gz = Math.floor((oz-treeMargin)/6); gz <= Math.floor((oz+CHUNK_SIZE+treeMargin)/6); gz++) for (let gx = Math.floor((ox-treeMargin)/6); gx <= Math.floor((ox+CHUNK_SIZE+treeMargin)/6); gx++) {
      const r = hash3(gx,7,gz,this.seed);
      const wx = gx*6 + 1 + Math.floor(hash3(gx,8,gz,this.seed)*4), wz = gz*6 + 1 + Math.floor(hash3(gx,9,gz,this.seed)*4);
      if(isInsideVillageTreeClearance(wx,wz,villageClearances))continue;
      const c = this.column(wx,wz);
      const density = c.biome === 'Floresta' ? .57 : c.biome === 'Bosque de cerejeiras' ? .66 : c.biome === 'Alpes' && c.height < 78 ? .23 : c.biome === 'Pradaria' ? .11 : 0;
      if (r >= density || c.height <= SEA_LEVEL+2 || c.height > WORLD_HEIGHT-14||this.baseVoxel(wx,c.height,wz,c)===0) continue;
      const coolForest = this.version >= 5 && c.biome === 'Floresta' && c.temperature < -.18 && hash3(gx,19,gz,this.seed) < .35;
      const pine = c.biome === 'Alpes' || coolForest, cherry = c.biome === 'Bosque de cerejeiras', birch = !pine && !cherry && r < .18;
      const log = pine ? B.spruceLog : cherry ? B.cherryLog : birch ? B.birchLog : B.oakLog;
      const leaf = pine ? B.spruceLeaves : cherry ? B.cherryLeaves : birch ? B.birchLeaves : B.oakLeaves;
      const grand = this.version >= 5 && !pine && !birch && hash3(gx,21,gz,this.seed) > .78;
      const h = pine ? 7 + Math.floor(r*11)%3 : grand ? 6 + Math.floor(hash3(gx,23,gz,this.seed)*3) : 4 + Math.floor(hash3(gx,3,gz,this.seed)*3);
      for (let y=1;y<=h;y++) put(wx,c.height+y,wz,log,true);
      if (pine) {
        for (let yy=2;yy<=h+1;yy++) {
          const radius = Math.min(3,Math.floor((h+1-yy)/2));
          for (let dz=-radius;dz<=radius;dz++) for(let dx=-radius;dx<=radius;dx++) if(Math.abs(dx)+Math.abs(dz)<=radius+1) put(wx+dx,c.height+yy,wz+dz,leaf);
        }
      } else if (grand) {
        // Grand spreading oak / cherry tree with side boughs and wide organic canopy
        for (const [bx,bz] of [[-1,0],[1,0],[0,-1],[0,1]] as const) {
          if (hash3(wx+bx,h,wz+bz,this.seed^41) > .35) put(wx+bx,c.height+h-1,wz+bz,log,true);
        }
        for (let yy=h-2;yy<=h+2;yy++) {
          const radius = yy===h+2 ? 1 : yy===h+1 ? 2 : 3;
          for (let dz=-radius;dz<=radius;dz++) for(let dx=-radius;dx<=radius;dx++) {
            const dist = Math.abs(dx)+Math.abs(dz);
            if (dist > radius + 1 || (Math.abs(dx)===radius && Math.abs(dz)===radius)) continue;
            if (dist === radius + 1 && hash3(wx+dx,yy,wz+dz,this.seed^59) < .45) continue;
            put(wx+dx,c.height+yy,wz+dz,leaf);
          }
        }
      } else {
        for (let yy=h-2;yy<=h+1;yy++) {
          const radius=yy===h+1?1:2;
          for (let dz=-radius;dz<=radius;dz++) for(let dx=-radius;dx<=radius;dx++) {
            if(Math.abs(dx)===radius && Math.abs(dz)===radius && hash3(wx+dx,yy,wz+dz,this.seed)<.55) continue;
            put(wx+dx,c.height+yy,wz+dz,leaf);
          }
        }
      }
    }
    // Natural surface landmarks (mossy boulders, fallen forest logs, desert outcrops & wildflower clusters)
    if (this.version >= 5) {
      for (let gz = Math.floor((oz-8)/20); gz <= Math.floor((oz+CHUNK_SIZE+8)/20); gz++) for (let gx = Math.floor((ox-8)/20); gx <= Math.floor((ox+CHUNK_SIZE+8)/20); gx++) {
        const roll = hash3(gx,43,gz,this.seed^719);
        if (roll > .48) continue;
        const wx = gx*20 + 4 + Math.floor(hash3(gx,44,gz,this.seed)*12);
        const wz = gz*20 + 4 + Math.floor(hash3(gx,45,gz,this.seed)*12);
        if(isInsideVillageTreeClearance(wx,wz,villageClearances))continue;
        const c = this.column(wx,wz);
        if (c.height <= SEA_LEVEL+2 || c.height > WORLD_HEIGHT-12 || this.baseVoxel(wx,c.height,wz,c)===0) continue;
        if (c.biome === 'Floresta' && roll < .22) {
          // Fallen mossy tree trunk on the forest floor
          const alongX = hash3(gx,46,gz,this.seed) < .5;
          const logId = hash3(gx,47,gz,this.seed) < .25 ? B.birchLog : B.oakLog;
          for (let step=-1; step<=2; step++) {
            const lx = wx + (alongX ? step : 0), lz = wz + (alongX ? 0 : step);
            const lh = this.column(lx,lz).height;
            if (Math.abs(lh - c.height) <= 1 && lh > SEA_LEVEL+2) {
              put(lx,lh+1,lz,logId);
              if (hash3(lx,48,lz,this.seed) < .35) put(lx + (alongX?0:1), this.column(lx+(alongX?0:1),lz+(alongX?1:0)).height+1, lz + (alongX?1:0), B.fern);
            }
          }
        } else if ((c.biome === 'Floresta' || c.biome === 'Pradaria' || c.biome === 'Alpes') && roll < .36) {
          // Mossy stone boulder outcrop
          for (let dz=-1; dz<=1; dz++) for (let dx=-1; dx<=1; dx++) {
            if (Math.abs(dx)===1 && Math.abs(dz)===1 && hash3(wx+dx,49,wz+dz,this.seed) < .55) continue;
            const bh = this.column(wx+dx,wz+dz).height;
            if (Math.abs(bh - c.height) > 2 || bh <= SEA_LEVEL+2) continue;
            const mat = c.biome === 'Alpes' ? B.stone : hash3(wx+dx,50,wz+dz,this.seed) < .48 ? B.mossyCobble : B.cobble;
            put(wx+dx,bh,wz+dz,mat,true);
            put(wx+dx,bh+1,wz+dz,mat,true);
            if (dx===0 && dz===0) put(wx,bh+2,wz,c.biome==='Alpes'?B.cobble:B.moss,true);
          }
        } else if (c.biome === 'Deserto' && roll < .32) {
          // Wind-sculpted sandstone outcrop
          for (let dz=-1; dz<=1; dz++) for (let dx=-1; dx<=1; dx++) {
            if (Math.abs(dx)+Math.abs(dz) > 1 && hash3(wx+dx,51,wz+dz,this.seed) < .6) continue;
            const bh = this.column(wx+dx,wz+dz).height;
            if (Math.abs(bh - c.height) > 2 || bh <= SEA_LEVEL+2) continue;
            put(wx+dx,bh+1,wz+dz,B.sandstone,true);
            if (dx===0 && dz===0) put(wx,bh+2,wz,B.sandstone,true);
          }
        } else if (c.biome === 'Pradaria' || c.biome === 'Bosque de cerejeiras') {
          // Wildflower patch
          const flower = hash3(gx,52,gz,this.seed) < .5 ? B.poppy : B.dandelion;
          for (let dz=-2; dz<=2; dz++) for (let dx=-2; dx<=2; dx++) {
            if (hash3(wx+dx,53,wz+dz,this.seed) < .58) continue;
            const fh = this.column(wx+dx,wz+dz).height;
            if (fh > SEA_LEVEL+2 && this.baseVoxel(wx+dx,fh,wz+dz,this.column(wx+dx,wz+dz))===B.grass) put(wx+dx,fh+1,wz+dz,flower);
          }
        }
      }
    }
    // Small weathered ruins give builders a discoverable source of stone materials.
    if(this.version===1)for (let gz=Math.floor((oz-8)/64);gz<=Math.floor((oz+CHUNK_SIZE+8)/64);gz++) for(let gx=Math.floor((ox-8)/64);gx<=Math.floor((ox+CHUNK_SIZE+8)/64);gx++) {
      if(hash3(gx,31,gz,this.seed)>.19) continue;
      const wx=gx*64+24,wz=gz*64+24,c=this.column(wx,wz);
      if(c.biome==='Costa'||c.biome==='Deserto'||c.height>65)continue;
      for(let dz=-3;dz<=3;dz++)for(let dx=-3;dx<=3;dx++) {
        const ground=this.column(wx+dx,wz+dz).height;
        if(Math.abs(ground-c.height)>2)continue;
        put(wx+dx,ground,wz+dz,B.mossyCobble,true);
        if((Math.abs(dx)===3||Math.abs(dz)===3)&&!(dz===-3&&Math.abs(dx)<2))for(let y=1;y<=1+Math.floor(hash3(wx+dx,8,wz+dz,this.seed)*3);y++)put(wx+dx,ground+y,wz+dz,y===1?B.stoneBricks:B.mossyCobble,true);
      }
    }
    if(this.version>=2)generateStructures(this,ox,oz,CHUNK_SIZE,put,structureList);
    if(this.version>=3)generateUnderground(this,ox,oz,CHUNK_SIZE,put);
    if(this.version>=5){
      // Consolidate natural cave roofs beneath sand/gravel and water (strictly per-column for exact halo determinism)
      for(let z=-1;z<=CHUNK_SIZE;z++)for(let x=-1;x<=CHUNK_SIZE;x++){
        const c=this.column(ox+x,oz+z);
        const topY=Math.min(WORLD_HEIGHT-2,Math.max(c.height,SEA_LEVEL)+2);
        let idx=padIndex(x,topY,z);
        for(let y=topY;y>=2;y--,idx-=strideY){
          const id=data[idx],below=data[idx-strideY];
          if((id===B.sand||id===B.redSand||id===B.gravel)&&(below===0||below===B.water||below===B.lava)){
            data[idx-strideY]=id===B.gravel?B.stone:B.sandstone;
          }else if(id===B.water&&below===0){
            data[idx-strideY]=c.biome==='Costa'||c.biome==='Deserto'?B.sandstone:B.stone;
          }
        }
      }
    }
    // Sparse aquatic flora, coral reefs and occasional drowned-out ruins are generated from global anchors.
    // This keeps them continuous across chunk borders and avoids carpeting every coastline.
    if(this.version>=6){
      const blockAt=(wx:number,y:number,wz:number):number=>{
        const x=wx-ox,z=wz-oz;
        return x< -1||x>CHUNK_SIZE||z< -1||z>CHUNK_SIZE||y<0||y>=WORLD_HEIGHT?0:data[padIndex(x,y,z)];
      };
      const hasWater=(wx:number,y:number,wz:number):boolean=>isWaterId(blockAt(wx,y,wz));
      for(let gz=Math.floor((oz-5)/12);gz<=Math.floor((oz+CHUNK_SIZE+5)/12);gz++)for(let gx=Math.floor((ox-5)/12);gx<=Math.floor((ox+CHUNK_SIZE+5)/12);gx++){
        if(hash3(gx,73,gz,this.seed^1102)>.56)continue;
        const ax=gx*12+2+Math.floor(hash3(gx,74,gz,this.seed)*8),az=gz*12+2+Math.floor(hash3(gx,75,gz,this.seed)*8),anchor=this.column(ax,az);
        const anchorFloor=this.baseVoxel(ax,anchor.height,az,anchor);
        if(anchor.height>SEA_LEVEL-3||anchor.height<7||anchorFloor===0||anchorFloor===B.water||anchorFloor===B.lava)continue;
        for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
          if(hash3(ax+dx,76,az+dz,this.seed^31)>.68)continue;
          const wx=ax+dx,wz=az+dz,c=this.column(wx,wz),y=c.height+1,depth=SEA_LEVEL-c.height;
          if(c.height>SEA_LEVEL-3||c.height<7||depth<3||blockAt(wx,c.height,wz)===0||!hasWater(wx,y,wz))continue;
          const choice=hash3(wx,77,wz,this.seed^41);
          if(choice>.9&&depth>=7){
            const height=Math.min(2+Math.floor(hash3(wx,78,wz,this.seed)*4),SEA_LEVEL-y-1);
            for(let stem=0;stem<height&&hasWater(wx,y+stem,wz);stem++)put(wx,y+stem,wz,B.kelp,true);
          }else put(wx,y,wz,B.seagrass,true);
        }
      }
      const coralFans=[B.tubeCoralFan,B.brainCoralFan,B.bubbleCoralFan,B.fireCoralFan,B.hornCoralFan];
      const coralBlocks=[B.tubeCoralBlock,B.brainCoralBlock,B.bubbleCoralBlock,B.fireCoralBlock,B.hornCoralBlock];
      for(let gz=Math.floor((oz-6)/38);gz<=Math.floor((oz+CHUNK_SIZE+6)/38);gz++)for(let gx=Math.floor((ox-6)/38);gx<=Math.floor((ox+CHUNK_SIZE+6)/38);gx++){
        if(hash3(gx,81,gz,this.seed^1171)>.11)continue;
        const ax=gx*38+7+Math.floor(hash3(gx,82,gz,this.seed)*24),az=gz*38+7+Math.floor(hash3(gx,83,gz,this.seed)*24),anchor=this.column(ax,az);
        if(anchor.height>SEA_LEVEL-5||anchor.height<7||anchor.temperature<-.22)continue;
        for(let dz=-4;dz<=4;dz++)for(let dx=-4;dx<=4;dx++){
          if(Math.abs(dx)+Math.abs(dz)>6)continue;
          const wx=ax+dx,wz=az+dz,c=this.column(wx,wz),y=c.height+1,roll=hash3(wx,84,wz,this.seed^53);
          if(c.height>SEA_LEVEL-4||c.height<7||Math.abs(c.height-anchor.height)>3||!hasWater(wx,y,wz))continue;
          const coralIndex=Math.floor(hash3(wx,85,wz,this.seed)*coralFans.length);
          if(roll<.26)put(wx,y,wz,coralBlocks[coralIndex],true);
          else if(y<SEA_LEVEL-1)put(wx,y,wz,coralFans[coralIndex],true);
        }
      }
      // Rare, small prismarine ruins add a navigational landmark without crowding the seabed.
      for(let gz=Math.floor((oz-8)/72);gz<=Math.floor((oz+CHUNK_SIZE+8)/72);gz++)for(let gx=Math.floor((ox-8)/72);gx<=Math.floor((ox+CHUNK_SIZE+8)/72);gx++){
        if(hash3(gx,91,gz,this.seed^1201)>.065)continue;
        const ax=gx*72+12+Math.floor(hash3(gx,92,gz,this.seed)*48),az=gz*72+12+Math.floor(hash3(gx,93,gz,this.seed)*48),anchor=this.column(ax,az);
        if(anchor.height>SEA_LEVEL-9||anchor.height<7)continue;
        for(let dz=-2;dz<=2;dz++)for(let dx=-2;dx<=2;dx++){
          if(Math.abs(dx)===2&&Math.abs(dz)===2&&hash3(ax+dx,94,az+dz,this.seed)<.5)continue;
          const wx=ax+dx,wz=az+dz,c=this.column(wx,wz),baseY=c.height+1;
          if(c.height>SEA_LEVEL-7||c.height<7||Math.abs(c.height-anchor.height)>3||!hasWater(wx,baseY,wz))continue;
          const edge=Math.abs(dx)===2||Math.abs(dz)===2,material=hash3(wx,95,wz,this.seed)>.48?B.darkPrismarine:B.prismarineBricks;
          if(edge||hash3(wx,96,wz,this.seed)>.25)put(wx,baseY,wz,material,true);
          if(edge&&hash3(wx,97,wz,this.seed)>.52){
            const wallHeight=1+Math.floor(hash3(wx,98,wz,this.seed)*3);
            for(let y=1;y<=wallHeight&&hasWater(wx,baseY+y,wz);y++)if(hash3(wx,y,wz,this.seed)>.08)put(wx,baseY+y,wz,material,true);
          }
        }
        if(hasWater(ax,anchor.height+2,az))put(ax,anchor.height+2,az,B.seaLantern,true);
      }
    }
    for (const [wx,y,wz,id] of edits) {
      const x=wx-ox,z=wz-oz;
      if(x>=-1&&x<=CHUNK_SIZE&&z>=-1&&z<=CHUNK_SIZE&&y>=0&&y<WORLD_HEIGHT)data[padIndex(x,y,z)]=id;
    }
    return data;
  }
  findSpawn(): {x:number;y:number;z:number} {
    if(this.dimension==='nether')return this.nether.findSpawn();
    let best={x:8.5,y:50,z:8.5}, score=Infinity;
    for(let z=-80;z<=80;z+=8)for(let x=-80;x<=80;x+=8){
      const c=this.column(x,z);if(c.height<=SEA_LEVEL+3||c.biome==='Deserto'||c.biome==='Alpes')continue;
      const slope=Math.abs(this.column(x+2,z).height-c.height)+Math.abs(this.column(x,z+2).height-c.height);
      const s=slope*20+Math.hypot(x,z)*.1+Math.abs(c.height-36);
      if(s<score){best={x:x+.5,y:c.height+1.02,z:z+.5};score=s;}
    }
    return best;
  }
}
