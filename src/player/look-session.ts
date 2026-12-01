/** Pointer movement belongs to one focused, locked gameplay session. */
export class LookSession {
  private ready=false;
  private active=false;
  private since=0;
  transition(active:boolean,now:number):void {
    this.active=active;this.ready=false;this.since=now;
  }
  frame():void {this.ready=this.active;}
  accepts(dx:number,dy:number,timestamp:number):boolean {
    return this.active&&this.ready&&timestamp>=this.since&&Number.isFinite(dx)&&Number.isFinite(dy)&&(dx!==0||dy!==0);
  }
}
