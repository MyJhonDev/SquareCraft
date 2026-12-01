import { CONTROL_ACTIONS,menuAction,type ControlAction,type ControlSettings,type PadBinding } from './controls';

export interface PadSnapshot {
  index:number;id:string;connected:boolean;mapping:string;
  axes:readonly number[];buttons:readonly {value:number;pressed:boolean}[];
}
export interface PadStatus { id:string;mapping:string;buttons:number;axes:number;available:boolean }
export function deadzoneAxis(value:number,deadzone:number):number {
  if(!Number.isFinite(value)||Math.abs(value)<=deadzone)return 0;
  return Math.sign(value)*Math.min(1,(Math.abs(value)-deadzone)/(1-deadzone));
}
export function radialStick(x:number,y:number,deadzone:number,curve=1):{x:number;y:number} {
  const magnitude=Math.hypot(x,y);if(!Number.isFinite(magnitude)||magnitude<=deadzone)return{x:0,y:0};
  const scaled=Math.pow(Math.min(1,(magnitude-deadzone)/(1-deadzone)),curve);
  return{x:x/magnitude*scaled,y:y/magnitude*scaled};
}
export function readPadBinding(pad:PadSnapshot,binding:PadBinding|null,deadzone:number,threshold:number):number {
  if(!binding)return 0;
  if(binding.type==='button'){const b=pad.buttons[binding.index];return b&&b.value>=threshold?1:0;}
  return Math.max(0,deadzoneAxis((pad.axes[binding.index]??0)*binding.direction,deadzone));
}
export class GamepadDriver {
  status:PadStatus={id:'',mapping:'',buttons:0,axes:0,available:false};
  current:PadSnapshot|null=null;
  private lastAxes:number[]=[];private lastButtons:boolean[]=[];
  private mutedButtons=new Set<number>();private mutedAxes=new Set<number>();
  suppressHeld():void {
    const pad=this.current;if(!pad)return;
    pad.buttons.forEach((b,i)=>{if(b.pressed||b.value>.1)this.mutedButtons.add(i);});
    pad.axes.forEach((a,i)=>{if(Math.abs(a)>.18)this.mutedAxes.add(i);});
  }
  poll(pads:readonly(PadSnapshot|null)[],settings:ControlSettings['gamepad'],playing:boolean,dt:number):{
    values:Map<ControlAction,number>;look:{x:number;y:number};activity:boolean;changed:boolean;disconnected:boolean
  }{
    const connected=pads.filter((p):p is PadSnapshot=>!!p&&p.connected);
    let pad=connected.find(p=>p.index===this.current?.index)??connected[0]??null;
    const eager=connected.find(p=>p!==pad&&p.buttons.some(b=>b.value>.5));
    if(eager&&!pad?.buttons.some(b=>b.value>.5))pad=eager;
    const changed=pad?.id!==this.current?.id||pad?.index!==this.current?.index;
    const disconnected=!!this.current&&!pad;
    // Connecting a controller establishes its baseline; a resting stick is not input intent.
    if(changed){this.lastAxes=pad?[...pad.axes]:[];this.lastButtons=[];this.mutedAxes.clear();this.mutedButtons.clear();}
    this.current=pad;
    this.status={id:pad?.id??'',mapping:pad?.mapping??'',buttons:pad?.buttons.length??0,axes:pad?.axes.length??0,available:!!pad};
    const values=new Map<ControlAction,number>(),look={x:0,y:0};
    if(!pad)return{values,look,activity:false,changed,disconnected};
    const buttonDown=pad.buttons.map(b=>b.value>=settings.triggerThreshold);
    const activity=buttonDown.some((down,i)=>down&&!this.lastButtons[i])||
      pad.axes.some((a,i)=>Math.abs(a)>settings.deadzone&&Math.abs(a-(this.lastAxes[i]??0))>.07);
    this.lastButtons=buttonDown;this.lastAxes=[...pad.axes];
    for(const i of this.mutedButtons)if(!buttonDown[i])this.mutedButtons.delete(i);
    for(const i of this.mutedAxes)if(Math.abs(pad.axes[i]??0)<settings.deadzone)this.mutedAxes.delete(i);
    if(!settings.enabled)return{values,look,activity:false,changed,disconnected};
    const read=(binding:PadBinding|null):number=>{
      if(binding&&(binding.type==='button'?this.mutedButtons.has(binding.index):this.mutedAxes.has(binding.index)))return 0;
      return readPadBinding(pad!,binding,settings.deadzone,settings.triggerThreshold);
    };
    for(const a of CONTROL_ACTIONS)if(menuAction(a.id)!==playing||!playing&&a.id==='pause'){
      const value=read(settings.bindings[a.id]);
      values.set(a.id,['forward','backward','left','right'].includes(a.id)?value:value>=settings.triggerThreshold?1:0);
    }
    if(!playing){
      for(const [nav,move]of[['uiUp','forward'],['uiDown','backward'],['uiLeft','left'],['uiRight','right']] as const)
        values.set(nav,Math.max(values.get(nav)??0,read(settings.bindings[move])>.5?1:0));
    }else{
      const x=this.mutedAxes.has(settings.lookX.index)?0:(pad.axes[settings.lookX.index]??0)*settings.lookX.direction;
      const y=this.mutedAxes.has(settings.lookY.index)?0:(pad.axes[settings.lookY.index]??0)*settings.lookY.direction;
      const stick=radialStick(x,y,settings.lookDeadzone,settings.responseCurve);
      // dt keeps turning independent of rendering frequency.
      const rate=220*Math.PI/180/.0022*settings.sensitivity*Math.min(dt,.06);
      look.x=stick.x*rate;look.y=stick.y*rate*(settings.invertY?-1:1);
    }
    return{values,look,activity,changed,disconnected};
  }
}
