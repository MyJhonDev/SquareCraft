import { clamp } from '../utils/math';

export type PadBinding={type:'button';index:number}|{type:'axis';index:number;direction:1|-1};
export interface PadAxis { index:number;direction:1|-1 }
const button=(index:number):PadBinding=>({type:'button',index});
const axis=(index:number,direction:1|-1):PadBinding=>({type:'axis',index,direction});

export const CONTROL_ACTIONS=[
  {id:'forward',label:'Avançar',short:'Frente',group:'movement',keys:['KeyW'],pad:axis(1,-1)},
  {id:'backward',label:'Recuar',short:'Trás',group:'movement',keys:['KeyS'],pad:axis(1,1)},
  {id:'left',label:'Mover para a esquerda',short:'Esquerda',group:'movement',keys:['KeyA'],pad:axis(0,-1)},
  {id:'right',label:'Mover para a direita',short:'Direita',group:'movement',keys:['KeyD'],pad:axis(0,1)},
  {id:'jump',label:'Pular / subir na água',short:'Pular',group:'movement',keys:['Space'],pad:button(0)},
  {id:'sprint',label:'Correr',short:'Correr',group:'movement',keys:['ShiftLeft','ShiftRight'],pad:button(10)},
  {id:'crouch',label:'Agachar / descer',short:'Agachar',group:'movement',keys:['ControlLeft'],pad:button(11)},
  {id:'dive',label:'Descer na água (alternativa)',short:'Mergulhar',group:'movement',keys:[],pad:null},
  {id:'mine',label:'Minerar (segurar)',short:'Minerar',group:'interaction',keys:['Mouse0'],pad:button(7)},
  {id:'place',label:'Construir / usar',short:'Construir',group:'interaction',keys:['Mouse2'],pad:button(6)},
  {id:'eat',label:'Comer',short:'Comer',group:'interaction',keys:['KeyR'],pad:button(1)},
  {id:'offhand',label:'Trocar mão secundária',short:'Mão',group:'interaction',keys:['KeyF'],pad:button(14)},
  {id:'drop',label:'Soltar item',short:'Soltar',group:'interaction',keys:['KeyQ'],pad:button(13)},
  {id:'inventory',label:'Abrir / fechar mochila',short:'Mochila',group:'system',keys:['KeyE','KeyI'],pad:button(2)},
  {id:'chat',label:'Chat e comandos',short:'Chat',group:'system',keys:['KeyT'],pad:button(15)},
  {id:'pause',label:'Pausar',short:'Menu',group:'system',keys:['Escape'],pad:button(9)},
  {id:'help',label:'Guia de campo',short:'Guia',group:'system',keys:['KeyH'],pad:button(8)},
  {id:'camera',label:'Alternar perspectiva',short:'Câmera',group:'system',keys:['F5'],pad:button(3)},
  {id:'hideHUD',label:'Esconder HUD / screenshot',short:'Sem HUD',group:'system',keys:['F1'],pad:null},
  {id:'save',label:'Salvar progresso',short:'Salvar',group:'system',keys:['F6'],pad:button(12)},
  {id:'debug',label:'Diagnóstico',short:'Debug',group:'system',keys:['F3'],pad:null},
  {id:'fullscreen',label:'Tela cheia',short:'Tela cheia',group:'system',keys:[],pad:null},
  {id:'previousSlot',label:'Slot anterior',short:'Anterior',group:'hotbar',keys:['WheelUp','BracketLeft'],pad:button(4)},
  {id:'nextSlot',label:'Próximo slot',short:'Próximo',group:'hotbar',keys:['WheelDown','BracketRight'],pad:button(5)},
  ...Array.from({length:9},(_,i)=>({id:`slot${i+1}` as SlotAction,label:`Selecionar slot ${i+1}`,short:`Slot ${i+1}`,group:'hotbar' as const,keys:[`Digit${i+1}`],pad:null})),
  {id:'uiUp',label:'Navegar para cima',short:'Acima',group:'navigation',keys:['ArrowUp'],pad:button(12)},
  {id:'uiDown',label:'Navegar para baixo',short:'Abaixo',group:'navigation',keys:['ArrowDown'],pad:button(13)},
  {id:'uiLeft',label:'Navegar para a esquerda',short:'Esquerda',group:'navigation',keys:['ArrowLeft'],pad:button(14)},
  {id:'uiRight',label:'Navegar para a direita',short:'Direita',group:'navigation',keys:['ArrowRight'],pad:button(15)},
  {id:'uiConfirm',label:'Confirmar / mover pilha',short:'Confirmar',group:'navigation',keys:['Enter'],pad:button(0)},
  {id:'uiBack',label:'Voltar / fechar',short:'Voltar',group:'navigation',keys:[],pad:button(1)},
  {id:'uiSplit',label:'Dividir pilha / colocar um',short:'Dividir',group:'navigation',keys:[],pad:button(2)},
  {id:'uiQuick',label:'Transferir pilha / criar várias',short:'Transferir',group:'navigation',keys:[],pad:button(3)},
  {id:'uiPreviousTab',label:'Aba anterior',short:'Aba anterior',group:'navigation',keys:[],pad:button(4)},
  {id:'uiNextTab',label:'Próxima aba',short:'Próxima aba',group:'navigation',keys:[],pad:button(5)},
] as const;
export type SlotAction=`slot${1|2|3|4|5|6|7|8|9}`;
export type ControlAction=typeof CONTROL_ACTIONS[number]['id'];
export type NavigationAction=Extract<ControlAction,`ui${string}`>;
export type InputDevice='keyboard'|'touch'|'gamepad';
export type PadFamily='auto'|'playstation'|'xbox'|'generic';
export const ACTION_BY_ID=new Map<ControlAction,typeof CONTROL_ACTIONS[number]>(CONTROL_ACTIONS.map(a=>[a.id,a]));
export const ACTION_GROUPS=[
  {id:'movement',label:'Movimento'},{id:'interaction',label:'Interação'},
  {id:'system',label:'Expedição e menus'},{id:'hotbar',label:'Barra de acesso rápido'},
  {id:'navigation',label:'Navegação nos menus'},
] as const;
export const TOUCH_BUTTONS=[
  {id:'primary',label:'Ação superior esquerda',action:'mine'},
  {id:'secondary',label:'Ação superior direita',action:'place'},
  {id:'jump',label:'Ação central esquerda',action:'jump'},
  {id:'dive',label:'Ação central direita',action:'crouch'},
  {id:'sprint',label:'Ação inferior esquerda',action:'sprint'},
  {id:'eat',label:'Ação inferior direita',action:'eat'},
  {id:'inventory',label:'Botão da mochila',action:'inventory'},
  {id:'drop',label:'Botão de soltar item',action:'drop'},
  {id:'pause',label:'Botão do menu',action:'pause'},
  {id:'fullscreen',label:'Botão de tela cheia',action:'fullscreen'},
  {id:'chat',label:'Botão de chat',action:'chat'},
  {id:'offhand',label:'Botão da segunda mão',action:'offhand'},
  {id:'camera',label:'Botão de câmera',action:'camera'},
  {id:'hideHUD',label:'Botão sem HUD',action:'hideHUD'},
] as const;
export type TouchButton=typeof TOUCH_BUTTONS[number]['id'];
export const TOUCH_CONTROL_IDS=[...TOUCH_BUTTONS.map(b=>b.id),'joystick','hotbar'] as const;
export type TouchControlId=typeof TOUCH_CONTROL_IDS[number];
export interface TouchPlacement { x:number;y:number;scale:number;opacity:number;visible:boolean }
export type TouchLayout=Partial<Record<TouchControlId,TouchPlacement>>;
export interface ControlSettings {
  keyboard:Record<ControlAction,string[]>;
  invertMouseY:boolean;
  gamepad:{
    enabled:boolean;family:PadFamily;bindings:Record<ControlAction,PadBinding|null>;
    lookX:PadAxis;lookY:PadAxis;deadzone:number;lookDeadzone:number;sensitivity:number;
    invertY:boolean;responseCurve:number;triggerThreshold:number;
  };
  touch:{
    mode:'auto'|'on'|'off';sensitivity:number;buttonScale:number;opacity:number;
    leftHanded:boolean;autoSprint:boolean;joystick:'fixed'|'floating';
    buttons:Record<TouchButton,ControlAction>;
    layout:TouchLayout;
  };
}
export function defaultControls():ControlSettings {
  return{
    keyboard:Object.fromEntries(CONTROL_ACTIONS.map(a=>[a.id,[...a.keys]])) as ControlSettings['keyboard'],
    invertMouseY:false,
    gamepad:{enabled:true,family:'auto',bindings:Object.fromEntries(CONTROL_ACTIONS.map(a=>[a.id,a.pad?{...a.pad}:null])) as ControlSettings['gamepad']['bindings'],
      lookX:{index:2,direction:1},lookY:{index:3,direction:1},deadzone:.18,lookDeadzone:.16,sensitivity:1,invertY:false,responseCurve:1.4,triggerThreshold:.35},
    touch:{mode:'auto',sensitivity:1,buttonScale:1,opacity:.72,leftHanded:false,autoSprint:false,joystick:'fixed',
      buttons:Object.fromEntries(TOUCH_BUTTONS.map(b=>[b.id,b.action])) as ControlSettings['touch']['buttons'],layout:{}},
  };
}
const record=(value:unknown):Record<string,unknown>=>value!==null&&typeof value==='object'&&!Array.isArray(value)?value as Record<string,unknown>:{};
export const bounded=(value:unknown,fallback:number,min:number,max:number):number=>typeof value==='number'&&Number.isFinite(value)?clamp(value,min,max):fallback;
export const flag=(value:unknown,fallback:boolean):boolean=>typeof value==='boolean'?value:fallback;
const axisSetting=(value:unknown,fallback:PadAxis):PadAxis=>{
  const r=record(value);return{index:Math.round(bounded(r.index,fallback.index,0,31)),direction:r.direction===-1?-1:1};
};
export function normalizeControls(value:unknown):ControlSettings {
  const d=defaultControls(),r=record(value),keys=record(r.keyboard),g=record(r.gamepad),t=record(r.touch),bindings=record(g.bindings),buttons=record(t.buttons);
  for(const a of CONTROL_ACTIONS){
    if(Array.isArray(keys[a.id]))d.keyboard[a.id]=(keys[a.id] as unknown[]).filter((key):key is string=>typeof key==='string'&&/^(Key[A-Z]|Digit[0-9]|Numpad[A-Za-z0-9]+|F([1-9]|1[0-9]|2[0-4])|Mouse[0-4]|WheelUp|WheelDown|[A-Za-z][A-Za-z0-9]{1,23})$/.test(key)).slice(0,2);
    const b=bindings[a.id];
    if(b===null)d.gamepad.bindings[a.id]=null;
    else if(b!==undefined){const p=record(b);if((p.type==='button'||p.type==='axis')&&Number.isInteger(p.index)&&Number(p.index)>=0&&Number(p.index)<=63){
      d.gamepad.bindings[a.id]=p.type==='button'?{type:'button',index:Number(p.index)}:{type:'axis',index:Number(p.index),direction:p.direction===-1?-1:1};
    }}
  }
  // Migrate the old shared F/Ctrl defaults once; preserve intentional custom bindings.
  if(keys.camera===undefined&&Array.isArray(keys.save)&&(keys.save as string[]).includes('F5'))d.keyboard.save=d.keyboard.save.map(k=>k==='F5'?'F6':k);
  if(bindings.camera===undefined&&d.gamepad.bindings.debug?.type==='button'&&d.gamepad.bindings.debug.index===3)d.gamepad.bindings.debug=null;
  if(keys.offhand===undefined&&Array.isArray(keys.eat)&&(keys.eat as string[]).includes('KeyF'))d.keyboard.eat=d.keyboard.eat.map(k=>k==='KeyF'?'KeyR':k);
  if(keys.crouch===undefined&&Array.isArray(keys.dive)){
    d.keyboard.crouch=d.keyboard.dive.length?[...d.keyboard.dive]:['ControlLeft'];d.keyboard.dive=[];
    if(bindings.dive&&bindings.crouch===undefined){d.gamepad.bindings.crouch=d.gamepad.bindings.dive;d.gamepad.bindings.dive=null;}
  }
  d.invertMouseY=flag(r.invertMouseY,false);
  d.gamepad={...d.gamepad,enabled:flag(g.enabled,true),family:['auto','playstation','xbox','generic'].includes(String(g.family))?g.family as PadFamily:'auto',
    lookX:axisSetting(g.lookX,d.gamepad.lookX),lookY:axisSetting(g.lookY,d.gamepad.lookY),deadzone:bounded(g.deadzone,.18,.05,.45),
    lookDeadzone:bounded(g.lookDeadzone,.16,.05,.45),sensitivity:bounded(g.sensitivity,1,.2,3),invertY:flag(g.invertY,false),
    responseCurve:bounded(g.responseCurve,1.4,1,2.5),triggerThreshold:bounded(g.triggerThreshold,.35,.1,.9)};
  d.touch={...d.touch,mode:['auto','on','off'].includes(String(t.mode))?t.mode as ControlSettings['touch']['mode']:'auto',
    sensitivity:bounded(t.sensitivity,1,.2,3),buttonScale:bounded(t.buttonScale,1,.75,1.4),opacity:bounded(t.opacity,.72,.25,1),
    leftHanded:flag(t.leftHanded,false),autoSprint:flag(t.autoSprint,false),joystick:t.joystick==='floating'?'floating':'fixed'};
  for(const b of TOUCH_BUTTONS)if(ACTION_BY_ID.has(buttons[b.id] as ControlAction)&&!String(buttons[b.id]).startsWith('ui'))d.touch.buttons[b.id]=buttons[b.id] as ControlAction;
  const layout=record(t.layout);
  for(const id of TOUCH_CONTROL_IDS)if(layout[id]&&typeof layout[id]==='object'){
    const p=record(layout[id]);
    if(typeof p.x!=='number'||!Number.isFinite(p.x)||typeof p.y!=='number'||!Number.isFinite(p.y))continue;
    d.touch.layout[id]={x:clamp(p.x,0,1),y:clamp(p.y,0,1),scale:bounded(p.scale,1,.6,2.2),opacity:bounded(p.opacity,1,.2,1),visible:id==='pause'?true:flag(p.visible,true)};
  }
  return d;
}
export const menuAction=(action:ControlAction):action is NavigationAction=>action.startsWith('ui');
export function assignKey(controls:ControlSettings,action:ControlAction,slot:number,key:string|null):string[] {
  const conflicts:string[]=[];
  if(key)for(const a of CONTROL_ACTIONS)if(a.id!==action&&menuAction(a.id)===menuAction(action)&&controls.keyboard[a.id].includes(key)){
    controls.keyboard[a.id]=controls.keyboard[a.id].filter(k=>k!==key);conflicts.push(a.label);
  }
  const list=controls.keyboard[action];list[slot]=key??'';
  controls.keyboard[action]=Array.from(new Set(list.filter(Boolean))).slice(0,2);
  return conflicts;
}
export const bindingKey=(binding:PadBinding|null):string=>binding?binding.type==='button'?`b${binding.index}`:`a${binding.index}:${binding.direction}`:'';
export function assignPad(controls:ControlSettings,action:ControlAction,binding:PadBinding|null):string[] {
  const conflicts:string[]=[];
  if(binding)for(const a of CONTROL_ACTIONS)if(a.id!==action&&menuAction(a.id)===menuAction(action)&&bindingKey(controls.gamepad.bindings[a.id])===bindingKey(binding)){
    controls.gamepad.bindings[a.id]=null;conflicts.push(a.label);
  }
  controls.gamepad.bindings[action]=binding;return conflicts;
}
export function keyLabel(code:string):string {
  const names:Record<string,string>={Space:'Espaço',Escape:'Esc',ShiftLeft:'Shift E',ShiftRight:'Shift D',ControlLeft:'Ctrl E',ControlRight:'Ctrl D',
    AltLeft:'Alt E',AltRight:'Alt D',Mouse0:'Mouse esquerdo',Mouse1:'Mouse central',Mouse2:'Mouse direito',Mouse3:'Mouse 4',Mouse4:'Mouse 5',
    WheelUp:'Scroll ↑',WheelDown:'Scroll ↓',ArrowUp:'↑',ArrowDown:'↓',ArrowLeft:'←',ArrowRight:'→',BracketLeft:'[',BracketRight:']',Enter:'Enter'};
  return names[code]??code.replace(/^(Key|Digit)/,'').replace('Numpad','Num ');
}
export function padFamily(id:string,preferred:PadFamily='auto'):Exclude<PadFamily,'auto'> {
  if(preferred!=='auto')return preferred;
  return /dualshock|dualsense|playstation|054c|sony/i.test(id)?'playstation':/xbox|xinput|045e|microsoft/i.test(id)?'xbox':'generic';
}
export function padLabel(binding:PadBinding|null,family:Exclude<PadFamily,'auto'>='generic'):string {
  if(!binding)return'Não atribuído';
  if(binding.type==='axis')return`Eixo ${binding.index} ${binding.direction>0?'+':'−'}`;
  const labels=family==='playstation'?['✕','○','□','△','L1','R1','L2','R2','Share / Create','Options','L3','R3','D-pad ↑','D-pad ↓','D-pad ←','D-pad →','PS']:
    family==='xbox'?['A','B','X','Y','LB','RB','LT','RT','View','Menu','LS','RS','D-pad ↑','D-pad ↓','D-pad ←','D-pad →','Xbox']:null;
  return labels?.[binding.index]??`Botão ${binding.index}`;
}
