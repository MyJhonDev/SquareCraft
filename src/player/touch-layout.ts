import { ACTION_BY_ID,TOUCH_BUTTONS,TOUCH_CONTROL_IDS,type ControlSettings,type TouchControlId,type TouchPlacement } from './controls';
import { clamp } from '../utils/math';

export interface TouchViewport { width:number;height:number;top?:number;right?:number;bottom?:number;left?:number }
export interface ResolvedTouchControl extends TouchPlacement { left:number;top:number;width:number;height:number;pixel:number }
export type ResolvedTouchLayout=Record<TouchControlId,ResolvedTouchControl>;
const tools=['inventory','chat','camera','hideHUD','offhand','drop','fullscreen','pause'] as const;
const actions=['primary','secondary','jump','dive','sprint','eat'] as const;

export function touchLabel(id:TouchControlId,touch:ControlSettings['touch']):string{
  return id==='joystick'?'Mover':id==='hotbar'?'Barra de itens':ACTION_BY_ID.get(touch.buttons[id])!.short;
}
export function touchSize(id:TouchControlId,v:TouchViewport,touch:ControlSettings['touch'],hudScale:number):{width:number;height:number}{
  const portrait=v.width<v.height;
  if(id==='hotbar'){
    const pixel=Math.max(.01,Math.min((v.height<=500?3.15:3.7)*hudScale,(v.width-48-(v.left??0)-(v.right??0))/182));
    return{width:182*pixel,height:22*pixel};
  }
  if(id==='joystick')return{width:132*touch.buttonScale,height:132*touch.buttonScale};
  if(tools.includes(id as typeof tools[number]))return{width:Math.min(58,(v.width-(v.left??0)-(v.right??0)-40)/(portrait?4:8))*touch.buttonScale,height:42*touch.buttonScale};
  return{width:(portrait?56:60)*touch.buttonScale,height:54*touch.buttonScale};
}
function defaultPlacement(id:TouchControlId,v:TouchViewport,touch:ControlSettings['touch'],hudScale:number):TouchPlacement{
  const size=touchSize(id,v,touch,hudScale),left=v.left??0,right=v.right??0,bottom=v.bottom??0,top=v.top??0;
  let x=v.width/2,y=v.height-12-bottom-size.height/2;
  if(id==='joystick'){x=left+22+size.width/2;y=v.height-bottom-(v.width<v.height?143:110);}
  else if(id!=='hotbar'){
    const toolIndex=tools.indexOf(id as typeof tools[number]);
    if(toolIndex>=0){
      const columns=v.width<v.height?4:8,row=Math.floor(toolIndex/columns),column=toolIndex%columns;
      x=v.width-right-12-(columns-column-.5)*(size.width+5)+2.5;y=top+14+size.height/2+row*(size.height+6);
    }else{
      const i=actions.indexOf(id as typeof actions[number]),row=Math.floor(i/2),column=i%2;
      x=v.width-right-17-size.width/2-(1-column)*(size.width+8);
      y=v.height-bottom-(v.width<v.height?245:236)+row*(size.height+8);
    }
  }
  return{x:x/v.width,y:y/v.height,scale:1,opacity:1,visible:true};
}
/** Coordinates are normalized centers. Mirroring and viewport fitting never overwrite saved choices. */
export function resolveTouchLayout(touch:ControlSettings['touch'],v:TouchViewport,hudScale=1):ResolvedTouchLayout{
  const result={} as ResolvedTouchLayout;
  for(const id of TOUCH_CONTROL_IDS){
    const p=touch.layout[id]??defaultPlacement(id,v,touch,hudScale),size=touchSize(id,v,touch,hudScale);
    let scale=p.scale;
    const limitX=Math.max(1,v.width-(v.left??0)-(v.right??0)-16),limitY=Math.max(1,v.height-(v.top??0)-(v.bottom??0)-16);
    scale=Math.min(scale,limitX/(size.width*(id==='hotbar'?211/182:1)),limitY/(size.height*(id==='hotbar'?46/22:1)));
    const width=size.width*scale,height=size.height*scale,pixel=id==='hotbar'?width/182:0;
    const loX=(v.left??0)+8+width/2+(id==='hotbar'?pixel*29:0),hiX=v.width-(v.right??0)-8-width/2;
    const loY=(v.top??0)+8+height/2+(id==='hotbar'?pixel*24:0),hiY=v.height-(v.bottom??0)-8-height/2;
    const centerX=clamp((touch.leftHanded?1-p.x:p.x)*v.width,loX,Math.max(loX,hiX)),centerY=clamp(p.y*v.height,loY,Math.max(loY,hiY));
    result[id]={...p,visible:id==='pause'||p.visible,left:centerX-width/2,top:centerY-height/2,width,height,pixel};
  }
  return result;
}
export function placeTouchControl(id:TouchControlId,x:number,y:number,touch:ControlSettings['touch'],v:TouchViewport,hudScale=1):TouchPlacement{
  const current=touch.layout[id]??defaultPlacement(id,v,touch,hudScale);
  const next={...current,x:clamp(touch.leftHanded?1-x/v.width:x/v.width,0,1),y:clamp(y/v.height,0,1)};
  const fitted=resolveTouchLayout({...touch,layout:{...touch.layout,[id]:next}},v,hudScale)[id];
  return{...next,x:touch.leftHanded?1-(fitted.left+fitted.width/2)/v.width:(fitted.left+fitted.width/2)/v.width,y:(fitted.top+fitted.height/2)/v.height};
}
export function touchViewport(element:HTMLElement):TouchViewport{
  const r=element.getBoundingClientRect(),style=getComputedStyle(element);
  const inset=(side:string)=>parseFloat(style.getPropertyValue(`padding-${side}`))||parseFloat(style.getPropertyValue(`--safe-${side}`))||0;
  return{width:Math.max(1,r.width),height:Math.max(1,r.height),left:inset('left'),right:inset('right'),top:inset('top'),bottom:inset('bottom')};
}
export function touchWidgetHTML(id:Exclude<TouchControlId,'hotbar'>,touch:ControlSettings['touch'],editor=false):string{
  if(id==='joystick')return`<div class="touch-move-zone${editor?' layout-widget':''}" ${editor?'data-layout-control="joystick"':'aria-label="Arraste para caminhar"'}><div class="touch-stick"><div class="touch-stick-knob"></div><span>MOVER</span></div></div>`;
  const label=touchLabel(id,touch),isTool=TOUCH_BUTTONS.find(b=>b.id===id)?.action!==undefined&&tools.includes(id as typeof tools[number]);
  return`<button type="button" class="touch-button touch-${id}${isTool?' touch-tool':''}${editor?' layout-widget':''}" ${editor?`data-layout-control="${id}"`:`data-touch="${id}"`} aria-label="${label}"><span>${label}</span></button>`;
}
export function applyTouchControl(element:HTMLElement,resolved:ResolvedTouchControl,editor=false):void{
  element.style.left=`${resolved.left}px`;element.style.top=`${resolved.top}px`;element.style.width=`${resolved.width}px`;element.style.height=`${resolved.height}px`;
  element.style.setProperty('--control-opacity',String(resolved.opacity));element.style.setProperty('--control-font',`${clamp(resolved.height*.18,9,18)}px`);
  if(resolved.pixel)element.style.setProperty('--hud-pixel',`${resolved.pixel}px`);
  element.hidden=!resolved.visible&&!editor;element.classList.toggle('layout-disabled',!resolved.visible);
}
