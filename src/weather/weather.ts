import { hash3,seedHash } from '../utils/math';
export interface WeatherState {raining:boolean;remaining:number;intensity:number;event:number;}
export class Weather {
  readonly state:WeatherState={raining:false,remaining:600,intensity:0,event:0};private seed:number;
  constructor(seed:string,saved?:WeatherState){this.seed=seedHash(seed)^0x5128a90;this.state.remaining=this.interval();if(saved){this.state.raining=saved.raining===true;this.state.remaining=Math.max(1,saved.remaining||600);this.state.intensity=Math.max(0,Math.min(1,saved.intensity||0));this.state.event=Math.max(0,saved.event||0);}}
  private random():number{return hash3(this.state.event,23,17,this.seed);}
  private interval():number{return 900+this.random()*1800;}
  set(state:'clear'|'rain'):void{this.state.event++;this.state.raining=state==='rain';this.state.remaining=this.state.raining?300+this.random()*600:this.interval();}
  update(dt:number):void{
    this.state.remaining-=dt;if(this.state.remaining<=0)this.set(this.state.raining?'clear':'rain');
    const target=this.state.raining?1:0,amount=dt/18;
    this.state.intensity+=Math.max(-amount,Math.min(amount,target-this.state.intensity));
  }
  serialize():WeatherState{return{...this.state};}
}
