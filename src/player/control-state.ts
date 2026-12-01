import { CONTROL_ACTIONS,defaultControls,type ControlAction,type ControlSettings } from './controls';

/** Device-independent values: analog movement keeps its magnitude, menus consume edges. */
export class ControlState {
  readonly keys=new Set<string>();
  controls:ControlSettings;
  private touch=new Map<ControlAction,number>();
  private pad=new Map<ControlAction,number>();
  private previous=new Map<ControlAction,boolean>();
  private pressed=new Set<ControlAction>();
  private jumpPressed=false;
  private touchX=0;private touchY=0;
  constructor(controls=defaultControls()){this.controls=controls;}
  value(action:ControlAction):number {
    const keyboard=this.controls.keyboard[action].some(key=>this.keys.has(key))?1:0;
    return Math.max(keyboard,this.touch.get(action)??0,this.pad.get(action)??0);
  }
  held(action:ControlAction):boolean{return this.value(action)>.001;}
  get mining():boolean{return this.held('mine');}
  get movement():{x:number;y:number}{
    let x=this.value('right')-this.value('left')+this.touchX,y=this.value('forward')-this.value('backward')+this.touchY;
    const length=Math.max(1,Math.hypot(x,y));x/=length;y/=length;return{x,y};
  }
  setTouchMove(x:number,y:number):void{this.touchX=x;this.touchY=y;}
  setTouch(action:ControlAction,down:boolean):void{this.touch.set(action,down?1:0);this.refresh();}
  setPad(values:ReadonlyMap<ControlAction,number>):void{this.pad=new Map(values);this.refresh();}
  key(code:string,down:boolean):void{if(down)this.keys.add(code);else this.keys.delete(code);this.refresh();}
  pulse(action:ControlAction):void{this.pressed.add(action);if(action==='jump')this.jumpPressed=true;}
  refresh():void {
    for(const action of CONTROL_ACTIONS){
      const down=this.held(action.id);
      if(down&&!this.previous.get(action.id))this.pulse(action.id);
      this.previous.set(action.id,down);
    }
  }
  takePressed():ControlAction[]{const result=[...this.pressed];this.pressed.clear();return result;}
  consumeJump():boolean{const result=this.jumpPressed;this.jumpPressed=false;return result;}
  clear():void{this.keys.clear();this.touch.clear();this.pad.clear();this.previous.clear();this.pressed.clear();this.jumpPressed=false;this.touchX=this.touchY=0;}
}
export interface PlayerInput { readonly movement:{x:number;y:number};held:(action:ControlAction)=>boolean;consumeJump:()=>boolean }
