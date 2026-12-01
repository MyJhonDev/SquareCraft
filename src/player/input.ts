import { ControlState } from './control-state';
import { CONTROL_ACTIONS,menuAction,type InputDevice,type NavigationAction,type PadBinding } from './controls';
import { GamepadDriver,type PadSnapshot,type PadStatus } from './gamepad';
import type { Settings } from '../persistence/settings';
import { LookSession } from './look-session';

export type Action='inventory'|'chat'|'offhand'|'pause'|'debug'|'save'|'help'|'drop'|'eat'|'fullscreen'|'camera'|'hideHUD';
export type CaptureResult={key:string}|{pad:PadBinding}|{clear:true}|null;
type Capture={device:'keyboard'|'gamepad';axisOnly:boolean;callback:(value:CaptureResult)=>void;ready:boolean;baseline:number[]};
export class Input extends ControlState {
  locked=false;playing=false;
  device:InputDevice;
  readonly gamepad=new GamepadDriver();
  readonly coarse=typeof matchMedia==='function'&&matchMedia('(pointer: coarse)').matches;
  onLook:(dx:number,dy:number)=>void=()=>{};
  onAction:(action:Action)=>void=()=>{};
  onSelect:(slot:number)=>void=()=>{};
  onScroll:(delta:number)=>void=()=>{};
  onPlace:()=>void=()=>{};
  onLock:(locked:boolean)=>void=()=>{};
  onDevice:(device:InputDevice)=>void=()=>{};
  onNavigate:(action:NavigationAction)=>void=()=>{};
  onGamepadStatus:(status:PadStatus)=>void=()=>{};
  private capture:Capture|null=null;
  private settings:Settings;
  private placeClock=0;private repeatClock=0;private repeatAction:NavigationAction|null=null;
  private mutedKeys=new Set<string>();
  private readonly mouseSession=new LookSession();
  private readonly listeners=new AbortController();
  private focus=true;private requestSerial=0;private lockRequest:Promise<boolean>|null=null;
  constructor(readonly canvas:HTMLCanvasElement,settings:Settings){
    super(settings.controls);this.settings=settings;this.device=this.coarse||settings.controls.touch.mode==='on'?'touch':'keyboard';
    const on=(target:EventTarget,type:string,listener:EventListener,options:AddEventListenerOptions|boolean={})=>target.addEventListener(type,listener,{...(typeof options==='boolean'?{capture:options}:options),signal:this.listeners.signal});
    on(document,'pointerlockchange',()=>{
      this.locked=document.pointerLockElement===canvas;
      this.resetLook();
      if(!this.locked&&this.device==='keyboard')this.clear();
      this.onLock(this.locked);
    });
    on(document,'pointerlockerror',()=>{this.locked=false;this.resetLook();if(this.device==='keyboard')this.onLock(false);});
    on(document,'mousemove',event=>{
      const e=event as MouseEvent;
      if(document.pointerLockElement===canvas&&this.device==='keyboard'&&this.mouseSession.accepts(e.movementX,e.movementY,e.timeStamp))this.look(e.movementX,e.movementY,'keyboard');
    });
    document.addEventListener('keydown',e=>this.keyDown(e),{capture:true,signal:this.listeners.signal});
    document.addEventListener('keyup',e=>{this.mutedKeys.delete(e.code);this.key(e.code,false);},{signal:this.listeners.signal});
    document.addEventListener('pointerdown',e=>{
      if(e.pointerType==='touch')return;
      if(this.capture?.device==='keyboard'){
        if((e.target as HTMLElement).closest('[data-capture-cancel],[data-capture-clear]'))return;
        e.preventDefault();e.stopImmediatePropagation();this.finishCapture({key:`Mouse${e.button}`});return;
      }
      if(e.target!==canvas||!this.playing)return;
      this.useDevice('keyboard');
      if(!this.locked){void this.lock();return;}
      e.preventDefault();this.key(`Mouse${e.button}`,true);
    },{capture:true,signal:this.listeners.signal});
    document.addEventListener('pointerup',e=>{if(e.pointerType!=='touch')this.key(`Mouse${e.button}`,false);},{signal:this.listeners.signal});
    document.addEventListener('pointercancel',e=>{
      if(e.pointerType!=='touch')for(const key of [...this.keys])if(key.startsWith('Mouse'))this.key(key,false);
    },{signal:this.listeners.signal});
    canvas.addEventListener('contextmenu',e=>e.preventDefault(),{signal:this.listeners.signal});
    document.addEventListener('wheel',e=>{
      const key=e.deltaY<0?'WheelUp':'WheelDown';
      if(this.capture?.device==='keyboard'){e.preventDefault();this.finishCapture({key});return;}
      if(!this.active)return;this.useDevice('keyboard');
      for(const a of CONTROL_ACTIONS)if(this.controls.keyboard[a.id].includes(key)){e.preventDefault();this.pulse(a.id);}
    },{passive:false,signal:this.listeners.signal});
    // Losing browser focus is not an Escape press. Browsers may briefly drop
    // focus or Pointer Lock while handling fullscreen/network UI, so only clear
    // held input here and let an explicit pause binding open the menu.
    const leave=()=>{this.focus=false;this.requestSerial++;this.resetLook();this.clear();this.gamepad.suppressHeld();if(this.locked)document.exitPointerLock();};
    on(window,'blur',leave);
    on(window,'focus',()=>{this.focus=true;this.resetLook();});
    on(document,'visibilitychange',()=>{if(document.hidden)leave();else{this.focus=true;this.resetLook();}});
    window.addEventListener('gamepaddisconnected',()=>{this.clear();if(this.playing&&this.device==='gamepad')this.onAction('pause');},{signal:this.listeners.signal});
  }
  get active():boolean{return this.playing&&this.focus&&!document.hidden&&(this.device!=='keyboard'||this.locked);}
  private resetLook():void{this.mouseSession.transition(this.playing&&this.locked&&this.focus&&!document.hidden,performance.now());}
  dispose():void{this.unlock();this.listeners.abort();}
  get capturing():boolean{return!!this.capture;}
  configure(settings:Settings):void{
    this.settings=settings;this.controls=settings.controls;this.clear();this.gamepad.suppressHeld();
    if(settings.controls.touch.mode==='on')this.useDevice('touch');
    else if(!settings.controls.gamepad.enabled&&this.device==='gamepad')this.useDevice(this.coarse?'touch':'keyboard');
  }
  useDevice(device:InputDevice):void {
    if(this.device===device)return;
    this.device=device;if(device!=='keyboard'&&this.locked)document.exitPointerLock();
    this.clear();if(device!=='gamepad')this.gamepad.suppressHeld();this.resetLook();
    this.onDevice(device);
  }
  setPlaying(playing:boolean):void {
    if(this.playing===playing)return;
    this.playing=playing;this.clear();this.gamepad.suppressHeld();
    this.resetLook();
    this.placeClock=0;this.repeatClock=0;this.repeatAction=null;
  }
  look(dx:number,dy:number,source:InputDevice):void {
    if(!this.active||source!==this.device||!Number.isFinite(dx)||!Number.isFinite(dy))return;
    const sensitivity=source==='keyboard'?this.settings.sensitivity:source==='touch'?this.controls.touch.sensitivity:1;
    const inverted=source==='keyboard'&&this.controls.invertMouseY;
    this.onLook(dx*sensitivity,dy*sensitivity*(inverted?-1:1));
  }
  async lock():Promise<boolean>{
    if(this.device!=='keyboard')return true;
    if(document.pointerLockElement===this.canvas)return true;
    if(this.lockRequest)return this.lockRequest;
    const serial=++this.requestSerial;
    this.lockRequest=(async()=>{
      try{
        const acquired=await new Promise<boolean>(resolve=>{
          let settled=false;
          const finish=(value:boolean)=>{if(settled)return;settled=true;clearTimeout(timer);document.removeEventListener('pointerlockchange',changed);document.removeEventListener('pointerlockerror',failed);resolve(value);};
          const changed=()=>finish(document.pointerLockElement===this.canvas),failed=()=>finish(false),timer=setTimeout(()=>finish(document.pointerLockElement===this.canvas),900);
          document.addEventListener('pointerlockchange',changed);document.addEventListener('pointerlockerror',failed);
          try{
            const request=(this.canvas.requestPointerLock as unknown as()=>void|Promise<void>).call(this.canvas);
            if(request&&typeof(request as Promise<void>).then==='function')void(request as Promise<void>).then(()=>{if(document.pointerLockElement===this.canvas)finish(true);}).catch(failed);
            if(document.pointerLockElement===this.canvas)finish(true);
          }catch{finish(false);}
        });
        if(serial!==this.requestSerial){if(document.pointerLockElement===this.canvas)document.exitPointerLock();return false;}
        if(!acquired&&this.playing)this.onLock(false);return acquired;
      }
      finally{this.lockRequest=null;}
    })();return this.lockRequest;
  }
  unlock():void{this.requestSerial++;this.setPlaying(false);this.clear();this.resetLook();if(document.pointerLockElement===this.canvas)document.exitPointerLock();}
  private editable(target:EventTarget|null):boolean {
    const el=target as HTMLElement|null;
    return!!el&&typeof el.matches==='function'&&(el.matches('input,select,textarea')||el.isContentEditable);
  }
  private keyDown(e:KeyboardEvent):void {
    if(this.capture){
      if(e.code==='Escape'){e.preventDefault();e.stopImmediatePropagation();this.finishCapture(null);return;}
      if(this.capture.device==='keyboard'){
        e.preventDefault();e.stopImmediatePropagation();
        if(!e.repeat){this.mutedKeys.add(e.code);this.finishCapture(e.code==='Backspace'?{clear:true}:{key:e.code});}return;
      }return;
    }
    if(e.code==='F5'||e.code==='F1')e.preventDefault();
    // Handle Escape synchronously: Pointer Lock exits on the same keypress and
    // pointerlockchange clears the queued key before the next simulation tick.
    if(e.code==='Escape'){e.preventDefault();if(!e.repeat)this.onAction('pause');return;}
    if(this.editable(e.target))return;
    if(this.mutedKeys.has(e.code))return;
    const globals=['inventory','pause','save','help','debug','fullscreen'];
    const matched=CONTROL_ACTIONS.some(a=>this.controls.keyboard[a.id].includes(e.code)&&(this.playing?!menuAction(a.id):menuAction(a.id)||globals.includes(a.id)));
    if(!matched)return;e.preventDefault();this.useDevice('keyboard');
    if(this.playing&&!this.locked&&!['inventory','chat','pause'].some(a=>this.controls.keyboard[a as 'inventory'].includes(e.code)))void this.lock();
    if(!e.repeat)this.key(e.code,true);
  }
  beginCapture(device:'keyboard'|'gamepad',axisOnly:boolean,callback:(value:CaptureResult)=>void):void {
    this.cancelCapture();this.clear();
    this.capture={device,axisOnly,callback,ready:false,baseline:[...(this.gamepad.current?.axes??[])]};
  }
  cancelCapture():void{if(this.capture)this.finishCapture(null);}
  clearCapture():void{if(this.capture)this.finishCapture({clear:true});}
  private finishCapture(value:CaptureResult):void {
    const capture=this.capture;this.capture=null;this.clear();this.gamepad.suppressHeld();capture?.callback(value);
  }
  private capturePad(pad:PadSnapshot|null):void {
    const capture=this.capture;if(!capture||capture.device!=='gamepad'||!pad)return;
    if(!capture.ready){if(pad.buttons.every(b=>b.value<.2)){capture.ready=true;capture.baseline=[...pad.axes];}return;}
    if(!capture.axisOnly){const index=pad.buttons.findIndex(b=>b.value>=.65);if(index>=0){this.finishCapture({pad:{type:'button',index}});return;}}
    pad.axes.forEach((a,i)=>{if(Math.abs(a)<.35)capture.baseline[i]=a;});
    const index=pad.axes.findIndex((a,i)=>Math.abs(a)>.65&&Math.abs(a-(capture.baseline[i]??0))>.65);
    if(index>=0)this.finishCapture({pad:{type:'axis',index,direction:(pad.axes[index]??0)>0?1:-1}});
  }
  tick(dt:number):void {
    this.mouseSession.frame();
    let pads:readonly(PadSnapshot|null)[]=[];
    try{pads=typeof navigator.getGamepads==='function'?navigator.getGamepads():[];}catch{pads=[];}
    const sample=this.gamepad.poll(pads,this.controls.gamepad,this.playing,dt);
    if(sample.changed)this.onGamepadStatus(this.gamepad.status);
    if(sample.disconnected&&this.playing&&this.device==='gamepad'){this.clear();this.onAction('pause');}
    if(sample.activity)this.useDevice('gamepad');
    if(this.capture){this.capturePad(this.gamepad.current);this.takePressed();return;}
    this.setPad(sample.values);this.refresh();
    if(this.active&&this.device==='gamepad')this.look(sample.look.x,sample.look.y,'gamepad');
    const pressed=this.takePressed();
    for(const action of pressed){
      if(menuAction(action)){if(!this.playing)this.onNavigate(action);continue;}
      if(!this.playing&&!['inventory','pause','save','help','debug','fullscreen'].includes(action))continue;
      if(action==='previousSlot'){this.onScroll(-1);continue;}
      if(action==='nextSlot'){this.onScroll(1);continue;}
      if(action.startsWith('slot')){this.onSelect(Number(action.slice(4))-1);continue;}
      if(action==='place'){if(this.active){this.onPlace();this.placeClock=.24;}continue;}
      if(['inventory','chat','offhand','pause','debug','save','help','drop','eat','fullscreen','camera','hideHUD'].includes(action))this.onAction(action as Action);
    }
    if(this.active&&this.held('place')){this.placeClock-=dt;if(this.placeClock<=0){this.onPlace();this.placeClock=.24;}}else this.placeClock=0;
    if(!this.playing){
      const direction=(['uiUp','uiDown','uiLeft','uiRight'] as const).find(a=>this.held(a))??null;
      if(direction!==this.repeatAction){this.repeatAction=direction;this.repeatClock=.38;}
      else if(direction){this.repeatClock-=dt;if(this.repeatClock<=0){this.onNavigate(direction);this.repeatClock=.12;}}
    }
  }
}
