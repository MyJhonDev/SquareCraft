import { bounded,flag,normalizeControls,defaultControls,type ControlSettings } from '../player/controls';
import { normalizeCameraMode,type CameraMode } from '../player/perspective';
import { DEFAULT_WATER_SETTINGS, normalizeWaterSettings, type WaterSettings } from '../rendering/water-shader';

export type GraphicsQuality='low'|'medium'|'high'|'ultra';
export interface Settings {
  renderDistance:number;sensitivity:number;fov:number;renderScale:number;quality:GraphicsQuality;shadows:boolean;fpsLimit:number;volume:number;
  particles:'all'|'reduced'|'off';smoothLighting:boolean;
  headBob:boolean;hudScale:number;crosshair:boolean;showHints:boolean;showCoordinates:boolean;reducedMotion:boolean;controls:ControlSettings;
  cameraMode:CameraMode;cameraDistance:number;effectsVolume:number;ambientVolume:number;
  musicVolume:number;weatherVolume:number;blocksVolume:number;playerVolume:number;uiVolume:number;audioVersion:2;
  water:WaterSettings;
}
export const DEFAULT_SETTINGS:Settings={renderDistance:5,sensitivity:1,fov:76,renderScale:1,quality:'high',shadows:true,fpsLimit:0,volume:.75,particles:'all',smoothLighting:true,
  headBob:true,hudScale:1,crosshair:true,showHints:true,showCoordinates:false,reducedMotion:false,controls:defaultControls(),cameraMode:'first',cameraDistance:4,
  effectsVolume:.8,ambientVolume:.65,musicVolume:.45,weatherVolume:.7,blocksVolume:.85,playerVolume:.85,uiVolume:.8,audioVersion:2,
  water:{...DEFAULT_WATER_SETTINGS}};
export function normalizeSettings(value:Partial<Settings>|null|undefined):Settings{
  const v=value&&typeof value==='object'?value:{};
  const legacyEffects=bounded(v.effectsVolume,.8,0,1),legacyAudio=v.audioVersion!==2;
  return{
    renderDistance:Math.round(bounded(v.renderDistance,5,3,64)),sensitivity:bounded(v.sensitivity,1,.2,3),fov:bounded(v.fov,76,55,105),renderScale:bounded(v.renderScale,1,.5,2),
    quality:['low','medium','high','ultra'].includes(v.quality??'')?v.quality!:'high',shadows:flag(v.shadows,true),fpsLimit:[0,30,35,60,120].includes(v.fpsLimit??0)?(v.fpsLimit===35?0:v.fpsLimit??0):0,
    particles:['all','reduced','off'].includes(v.particles??'')?v.particles!:'all',smoothLighting:flag(v.smoothLighting,true),
    volume:bounded(legacyAudio&&v.volume===0 ? 0.75 : v.volume,.75,0,1),effectsVolume:legacyEffects,ambientVolume:bounded(v.ambientVolume,.65,0,1),musicVolume:bounded(v.musicVolume,.45,0,1),audioVersion:2,
    weatherVolume:bounded(v.weatherVolume,legacyEffects,0,1),blocksVolume:bounded(v.blocksVolume,legacyEffects,0,1),playerVolume:bounded(v.playerVolume,legacyEffects,0,1),uiVolume:bounded(v.uiVolume,legacyEffects,0,1),
    headBob:flag(v.headBob,true),hudScale:bounded(v.hudScale,1,.8,1.25),crosshair:flag(v.crosshair,true),
    showHints:flag(v.showHints,true),showCoordinates:flag(v.showCoordinates,false),reducedMotion:flag(v.reducedMotion,false),controls:normalizeControls(v.controls),cameraMode:normalizeCameraMode(v.cameraMode),cameraDistance:bounded(v.cameraDistance,4,2,6),
    water:normalizeWaterSettings(v.water),
  };
}
export function loadSettings():Settings{
  try{const saved=localStorage.getItem('fronteira.settings');return normalizeSettings(saved?JSON.parse(saved):DEFAULT_SETTINGS);}catch{return normalizeSettings(DEFAULT_SETTINGS);}
}
export function saveSettings(settings:Settings):void{localStorage.setItem('fronteira.settings',JSON.stringify(settings));}
