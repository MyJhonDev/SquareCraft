export type GameMode='survival'|'creative'|'adventure'|'spectator';
export interface ModeRules {name:string;gravity:boolean;collision:boolean;damage:boolean;resources:boolean;build:boolean;creativeInventory:boolean;flight:boolean;}
export const GAMEMODES:Record<GameMode,ModeRules>={
  survival:{name:'Sobrevivência',gravity:true,collision:true,damage:true,resources:true,build:true,creativeInventory:false,flight:false},
  creative:{name:'Criativo',gravity:true,collision:true,damage:false,resources:false,build:true,creativeInventory:true,flight:true},
  adventure:{name:'Aventura',gravity:true,collision:true,damage:true,resources:true,build:false,creativeInventory:false,flight:false},
  spectator:{name:'Espectador',gravity:false,collision:false,damage:false,resources:false,build:false,creativeInventory:false,flight:true},
};
export const MODE_ALIASES:Record<string,GameMode>={survival:'survival',s:'survival',creative:'creative',c:'creative',adventure:'adventure',a:'adventure',spectator:'spectator',sp:'spectator'};
