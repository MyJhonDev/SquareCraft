import { TOUCH_CONTROL_IDS,type ControlAction,type TouchButton,type TouchControlId } from '../player/controls';
import type { Input } from '../player/input';
import type { Settings } from '../persistence/settings';
import { applyTouchControl,resolveTouchLayout,touchViewport,touchWidgetHTML } from '../player/touch-layout';

export function joystickVector(dx:number,dy:number,radius:number):{x:number;y:number;knobX:number;knobY:number} {
  const length=Math.hypot(dx,dy),scale=length>radius?radius/length:1;
  const knobX=dx*scale,knobY=dy*scale;
  const magnitude=Math.min(1,length/radius),deadzone=.08;
  if(magnitude<=deadzone)return{x:0,y:0,knobX,knobY};
  const value=(magnitude-deadzone)/(1-deadzone),unit=length||1;
  return{x:dx/unit*value,y:-dy/unit*value,knobX,knobY};
}
export function touchControlsVisible(mode:Settings['controls']['touch']['mode'],playing:boolean,device:'keyboard'|'touch'|'gamepad'):boolean{return playing&&(mode==='on'||mode==='auto'&&device==='touch');}
type Finger={kind:'move'|'look'|'button';x:number;y:number;action?:ControlAction;element:HTMLElement};
export class TouchControls {
  readonly element:HTMLDivElement;
  private fingers=new Map<number,Finger>();
  private center={x:0,y:0};
  private settings:Settings;private sprint=false;
  constructor(readonly root:HTMLElement,readonly input:Input,settings:Settings){
    this.settings=settings;this.element=document.createElement('div');this.element.id='touch-controls';root.append(this.element);
    this.element.addEventListener('pointerdown',e=>this.down(e));
    this.element.addEventListener('pointermove',e=>this.move(e));
    this.element.addEventListener('pointerup',e=>this.release(e.pointerId));
    this.element.addEventListener('pointercancel',e=>this.release(e.pointerId));
    this.element.addEventListener('lostpointercapture',e=>this.release(e.pointerId));
    input.canvas.addEventListener('pointerdown',e=>this.lookDown(e));
    input.canvas.addEventListener('pointermove',e=>this.move(e));
    input.canvas.addEventListener('pointerup',e=>this.release(e.pointerId));
    input.canvas.addEventListener('pointercancel',e=>this.release(e.pointerId));
    input.canvas.addEventListener('lostpointercapture',e=>this.release(e.pointerId));
    window.addEventListener('blur',()=>this.clear());
    window.addEventListener('resize',()=>{this.clear();this.layout();});
    document.addEventListener('visibilitychange',()=>{if(document.hidden)this.clear();});
    this.configure(settings);
  }
  configure(settings:Settings):void {
    this.clear();this.settings=settings;
    const t=settings.controls.touch;
    this.element.style.setProperty('--touch-scale',String(t.buttonScale));
    this.element.style.setProperty('--touch-opacity',String(t.opacity));
    this.element.classList.toggle('floating-stick',t.joystick==='floating');
    this.element.innerHTML=TOUCH_CONTROL_IDS.filter((id):id is Exclude<TouchControlId,'hotbar'>=>id!=='hotbar').map(id=>touchWidgetHTML(id,t)).join('');
    this.layout();
    this.updateVisibility();
  }
  private layout():void{
    const layout=resolveTouchLayout(this.settings.controls.touch,touchViewport(this.root),this.settings.hudScale);
    for(const id of TOUCH_CONTROL_IDS){
      if(id==='hotbar')continue;
      const element=this.element.querySelector<HTMLElement>(id==='joystick'?'.touch-move-zone':`[data-touch="${id}"]`);if(element)applyTouchControl(element,layout[id]);
    }
    const bar=layout.hotbar;
    this.root.style.setProperty('--mobile-hotbar-x',`${bar.left}px`);this.root.style.setProperty('--mobile-hotbar-y',`${bar.top}px`);
    this.root.style.setProperty('--mobile-hotbar-pixel',`${bar.pixel}px`);this.root.style.setProperty('--mobile-hotbar-opacity',String(bar.opacity));
    this.root.classList.toggle('touch-hotbar-hidden',!bar.visible);
  }
  updateVisibility():void {
    const mode=this.settings.controls.touch.mode;
    const visible=touchControlsVisible(mode,this.input.playing,this.input.device);
    if(!visible&&!this.element.hidden)this.clear();
    this.element.hidden=!visible;
    this.root.classList.toggle('has-touch-layout',visible);
    if(visible)this.layout();
  }
  clear():void {
    for(const finger of this.fingers.values()){
      if(finger.action)this.input.setTouch(finger.action,false);
      finger.element.classList.remove('pressed');
      try{if(finger.element.hasPointerCapture)for(const id of this.fingers.keys())if(finger.element.hasPointerCapture(id))finger.element.releasePointerCapture(id);}catch{}
    }
    this.fingers.clear();this.sprint=false;this.input.setTouch('sprint',false);this.input.setTouchMove(0,0);
    const knob=this.element.querySelector<HTMLElement>('.touch-stick-knob');if(knob)knob.style.transform='';
    this.element.querySelector('.touch-stick')?.classList.remove('in-use');
    const stick=this.element.querySelector<HTMLElement>('.touch-stick');if(stick){stick.style.left='';stick.style.top='';stick.style.bottom='';}
    this.element.querySelectorAll('.latched').forEach(el=>el.classList.remove('latched'));
  }
  private capture(e:PointerEvent,element:HTMLElement,finger:Finger):void {
    e.preventDefault();this.input.useDevice('touch');this.fingers.set(e.pointerId,finger);
    try{element.setPointerCapture(e.pointerId);}catch{}
  }
  private down(e:PointerEvent):void {
    if(!this.input.playing||this.element.hidden)return;
    const target=e.target as HTMLElement,button=target.closest<HTMLElement>('[data-touch]');
    if(button){
      const action=this.settings.controls.touch.buttons[button.dataset.touch as TouchButton];
      this.capture(e,button,{kind:'button',action,x:e.clientX,y:e.clientY,element:button});
      button.classList.add('pressed');
      if(action==='sprint'){this.sprint=!this.sprint;this.input.setTouch(action,this.sprint);button.classList.toggle('latched',this.sprint);}
      else this.input.setTouch(action,true);
      return;
    }
    const zone=target.closest<HTMLElement>('.touch-move-zone');
    if(!zone||[...this.fingers.values()].some(f=>f.kind==='move'))return;
    const stick=this.element.querySelector<HTMLElement>('.touch-stick')!,rect=stick.getBoundingClientRect();
    if(this.settings.controls.touch.joystick==='floating'){
      const box=zone.getBoundingClientRect();stick.style.left=`${e.clientX-box.left}px`;stick.style.top=`${e.clientY-box.top}px`;stick.style.bottom='auto';
      this.center={x:e.clientX,y:e.clientY};
    }else this.center={x:rect.left+rect.width/2,y:rect.top+rect.height/2};
    stick.classList.add('in-use');this.capture(e,zone,{kind:'move',x:e.clientX,y:e.clientY,element:zone});this.move(e);
  }
  private lookDown(e:PointerEvent):void {
    if(e.pointerType!=='touch'||!this.input.playing||this.settings.controls.touch.mode==='off'||[...this.fingers.values()].some(f=>f.kind==='look'))return;
    this.capture(e,this.input.canvas,{kind:'look',x:e.clientX,y:e.clientY,element:this.input.canvas});
  }
  private move(e:PointerEvent):void {
    const finger=this.fingers.get(e.pointerId);if(!finger||!this.input.playing)return;e.preventDefault();
    if(finger.kind==='look'){
      this.input.look(e.clientX-finger.x,e.clientY-finger.y,'touch');finger.x=e.clientX;finger.y=e.clientY;
    }else if(finger.kind==='move'){
      const stick=this.element.querySelector<HTMLElement>('.touch-stick')!,radius=Math.max(1,stick.getBoundingClientRect().width*.45),vector=joystickVector(e.clientX-this.center.x,e.clientY-this.center.y,radius);
      this.input.setTouchMove(vector.x,vector.y);
      const knob=this.element.querySelector<HTMLElement>('.touch-stick-knob')!;knob.style.transform=`translate(${vector.knobX}px,${vector.knobY}px)`;
      if(this.settings.controls.touch.autoSprint)this.input.setTouch('sprint',vector.y>.84||this.sprint);
    }
  }
  private release(id:number):void {
    const finger=this.fingers.get(id);if(!finger)return;this.fingers.delete(id);
    if(finger.kind==='move'){
      this.input.setTouchMove(0,0);this.element.querySelector('.touch-stick')?.classList.remove('in-use');
      const stick=this.element.querySelector<HTMLElement>('.touch-stick');if(stick){stick.style.left='';stick.style.top='';stick.style.bottom='';}
      const knob=this.element.querySelector<HTMLElement>('.touch-stick-knob');if(knob)knob.style.transform='';
      this.input.setTouch('sprint',this.sprint);
    }else if(finger.kind==='button'&&finger.action){
      finger.element.classList.remove('pressed');
      if(finger.action!=='sprint'&&![...this.fingers.values()].some(f=>f.action===finger.action))this.input.setTouch(finger.action,false);
    }
  }
}
