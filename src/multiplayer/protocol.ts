import type { InventoryState } from '../inventory/inventory';
import type { PlayerState } from '../player/player';
import type { GameMode } from '../player/gamemode';
import type { WeatherState } from '../weather/weather';
import type { MobState } from '../entities/mob-types';
import type { ContainerData } from '../containers/containers';
import type { Dimension } from '../world/types';
import type { Vec3 } from '../utils/math';

export const MULTIPLAYER_PROTOCOL=2;
export interface NetworkPlayer extends PlayerState {id:string;name:string;operator:boolean;dimension:Dimension;mode:GameMode;velocity:Vec3;grounded:boolean;sprinting:boolean;armor?:(number|null)[]}
export type NetworkEdit=[Dimension,number,number,number,number,number];
export interface MultiplayerWelcome {
  type:'WELCOME';protocol:number;id:string;reconnectToken:string;operator:boolean;leader:boolean;
  server:{name:string;message:string;maxPlayers:number};
  world:{name:string;seed:string;mode:GameMode;generationVersion:number;time:number;weather:WeatherState;edits:NetworkEdit[];containers:ContainerData[];mobs:MobState[];defeatedMobs:string[]};
  player:PlayerState&{name:string;dimension:Dimension;mode:GameMode;inventory:InventoryState};
}
export interface NetworkSnapshot {type:'SNAPSHOT';at:number;time:number;weather:WeatherState;leaderId:string;players:NetworkPlayer[];mobs:MobState[]}
export interface NetworkBlockEdit {dimension:Dimension;x:number;y:number;z:number;id:number;revision:number;by:string}
export type ServerMessage=MultiplayerWelcome|NetworkSnapshot|
  ({type:'BLOCK_EDIT'}&NetworkBlockEdit)|{type:'BLOCK_EDITS';edits:NetworkBlockEdit[]}|
  {type:'CHAT';id:string;name:string;text:string;at:number}|{type:'SYSTEM';message:string}|
  {type:'CONTAINER_STATE';container:ContainerData;by:string}|
  {type:'MOB_DAMAGE';id:string;amount:number;source:Vec3;by:string}|
  {type:'PRESENCE';event:'join'|'leave';player?:NetworkPlayer;id?:string;name?:string}|
  {type:'TELEPORT';position:Vec3;dimension?:Dimension;mobs?:MobState[];defeatedMobs?:string[];reason:string}|{type:'GAMEMODE';mode:GameMode}|
  {type:'LEADER';leader:boolean}|{type:'PONG';at:number;serverAt:number}|{type:'ERROR';code:string;message:string};

export interface ConnectionOptions {server:string;name:string;inviteCode:string;adminToken?:string}
export interface ClientPlayerState extends PlayerState {velocity:Vec3;grounded:boolean;sprinting:boolean}

