export interface FocusRect { left:number;top:number;width:number;height:number }
export function directionalFocus(rects:FocusRect[],current:number,dx:number,dy:number):number {
  const from=rects[current];if(!from)return 0;
  const x=from.left+from.width/2,y=from.top+from.height/2;
  let best=current,score=Infinity;
  for(let i=0;i<rects.length;i++){
    if(i===current)continue;const r=rects[i],vx=r.left+r.width/2-x,vy=r.top+r.height/2-y;
    const along=vx*dx+vy*dy;if(along<4)continue;
    const across=Math.abs(vx*dy-vy*dx);
    const candidate=along+across*3+across*across/Math.max(along,1);
    if(candidate<score){best=i;score=candidate;}
  }
  return best;
}
export class MenuNavigation {
  constructor(readonly root:HTMLElement){}
  elements():HTMLElement[]{
    return[...this.root.querySelectorAll<HTMLElement>('button:not(:disabled),input:not(:disabled):not([type=hidden]),select:not(:disabled),[tabindex="0"]')]
      .filter(el=>el.getClientRects().length>0&&!el.closest('[hidden]'));
  }
  current():HTMLElement|null {
    const focused=document.activeElement as HTMLElement|null;
    return focused&&this.root.contains(focused)?focused:null;
  }
  move(dx:number,dy:number):void {
    const elements=this.elements();if(!elements.length)return;
    let index=elements.indexOf(this.current()!);
    if(index<0){elements[0].focus();return;}
    const current=elements[index];
    if(dx&&current instanceof HTMLInputElement&&current.type==='range'){
      if(dx>0)current.stepUp();else current.stepDown();current.dispatchEvent(new Event('input',{bubbles:true}));return;
    }
    if(dx&&current instanceof HTMLSelectElement){
      current.selectedIndex=Math.max(0,Math.min(current.options.length-1,current.selectedIndex+dx));
      current.dispatchEvent(new Event('input',{bubbles:true}));return;
    }
    index=directionalFocus(elements.map(el=>el.getBoundingClientRect()),index,dx,dy);
    elements[index].focus({preventScroll:true});elements[index].scrollIntoView({block:'nearest',inline:'nearest'});
  }
  confirm():void {
    const current=this.current()??this.elements()[0];if(!current)return;
    current.focus();
    if(current instanceof HTMLButtonElement||current instanceof HTMLInputElement&&['checkbox','radio'].includes(current.type))current.click();
  }
}
