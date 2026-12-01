import type { InventoryState } from '../inventory/inventory';
import type { PlayerState } from '../player/player';
import type { Settings } from './settings';
import type { Edit } from '../terrain/generator';
import type { Vec3 } from '../utils/math';
import type { GameMode } from '../player/gamemode';
import type { FluidEdit } from '../world/fluid';
import type { FallingBlock } from '../world/simulation';
import type { WeatherState } from '../weather/weather';
import type { ContainerData } from '../containers/containers';
import type { Dimension } from '../world/types';
import type { FireState,BurningState } from '../world/simulation';
import type { MobState } from '../entities/mob-types';

export interface DropState { id:number;count:number;position:Vec3;velocity:Vec3;age:number;durability?:number }
export interface Stats { broken:number;placed:number;crafted:number;distance:number;playSeconds:number }
export interface DimensionSave{edits:Edit[];displacedWater?:[number,number,number][];fluids?:FluidEdit[];supports?:[number,number,number,number,number,number][];falling?:FallingBlock[];fire?:{fires:FireState[];burning:BurningState[]};drops:DropState[];mobs?:MobState[];defeatedMobs?:string[];player?:PlayerState;spawn?:Vec3;generationVersion:number;}
export interface WorldSave {
  version:1|2;id:string;name:string;seed:string;mode:GameMode;createdAt:number;updatedAt:number;
  player:PlayerState;spawn:Vec3;inventory:InventoryState;edits:Edit[];drops:DropState[];
  displacedWater?:[number,number,number][];
  fluids?:FluidEdit[];falling?:FallingBlock[];weather?:WeatherState;generationVersion?:number;
  supports?:[number,number,number,number,number,number][];
  saveVersion?:3|4;containers?:ContainerData[];fire?:{fires:FireState[];burning:BurningState[]};dimension?:Dimension;dimensions?:Partial<Record<Dimension,DimensionSave>>;mobs?:MobState[];defeatedMobs?:string[];
  time:number;settings:Settings;stats:Stats;
}
export function migrateSave(save:WorldSave):WorldSave{
  if(save.version!==1&&save.version!==2)throw new Error('Essa versão do mundo não é compatível.');
  return{...save,version:2,saveVersion:4,inventory:{...save.inventory,armor:save.inventory.armor??[null,null,null,null]},containers:save.containers??[],dimension:save.dimension==='nether'?'nether':'overworld',dimensions:save.dimensions??{},generationVersion:save.generationVersion??1,mobs:save.mobs??[],defeatedMobs:save.defeatedMobs??[],mode:['survival','creative','adventure','spectator'].includes(save.mode)?save.mode:'survival'};
}
export class SaveStore {
  private db:Promise<IDBDatabase>;
  constructor(){
    this.db=new Promise((resolve,reject)=>{
      const request=indexedDB.open('fronteira-voxel',1);
      request.onupgradeneeded=()=>{request.result.createObjectStore('worlds',{keyPath:'id'});};
      request.onsuccess=()=>resolve(request.result);request.onerror=()=>reject(new Error('Não foi possível abrir o armazenamento local.'));
      request.onblocked=()=>reject(new Error('Feche outra aba de Fronteira para liberar o armazenamento.'));
    });
  }
  async list():Promise<WorldSave[]>{const db=await this.db;return new Promise((resolve,reject)=>{const r=db.transaction('worlds','readonly').objectStore('worlds').getAll();r.onsuccess=()=>resolve((r.result as WorldSave[]).filter(s=>s.version===1||s.version===2).map(migrateSave).sort((a,b)=>b.updatedAt-a.updatedAt));r.onerror=()=>reject(r.error);});}
  async read(id:string):Promise<WorldSave|undefined>{const db=await this.db;return new Promise((resolve,reject)=>{const r=db.transaction('worlds','readonly').objectStore('worlds').get(id);r.onsuccess=()=>{try{resolve(r.result?migrateSave(r.result):undefined);}catch(e){reject(e);}};r.onerror=()=>reject(r.error);});}
  async write(save:WorldSave):Promise<void>{const db=await this.db;return new Promise((resolve,reject)=>{const t=db.transaction('worlds','readwrite');t.objectStore('worlds').put(save);t.oncomplete=()=>resolve();t.onerror=()=>reject(new Error('Falha ao salvar. Verifique o espaço disponível no navegador.'));t.onabort=()=>reject(new Error('O salvamento foi interrompido.'));});}
  async delete(id:string):Promise<void>{const db=await this.db;return new Promise((resolve,reject)=>{const t=db.transaction('worlds','readwrite');t.objectStore('worlds').delete(id);t.oncomplete=()=>resolve();t.onerror=()=>reject(t.error);});}
}
