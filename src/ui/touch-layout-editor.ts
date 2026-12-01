import { TOUCH_CONTROL_IDS,type ControlSettings,type TouchControlId,type TouchLayout,type TouchPlacement } from '../player/controls';
import { applyTouchControl,placeTouchControl,resolveTouchLayout,touchLabel,touchViewport,touchWidgetHTML } from '../player/touch-layout';
import { escapeHTML } from '../utils/math';

/** Edits the same layout consumed by TouchControls; gameplay remains gated by the settings screen. */
export class TouchLayoutEditor {
  readonly element:HTMLDivElement;
  private readonly stage:HTMLDivElement;private readonly inspector:HTMLElement;
  private readonly touch:ControlSettings['touch'];private selected:TouchControlId='primary';private inspectorHidden=false;
  private drag?:{id:TouchControlId;pointer:number;offsetX:number;offsetY:number};
  private readonly resize=()=>{this.drag=undefined;this.layout();};
  constructor(root:HTMLElement,touch:ControlSettings['touch'],private readonly hudScale:number,hotbarPreview:string,private readonly onSave:(layout:TouchLayout)=>void,private readonly onCancel:()=>void){
    this.touch=structuredClone(touch);this.element=document.createElement('div');this.element.className='touch-layout-editor';this.element.style.setProperty('--touch-opacity',String(touch.opacity));this.element.setAttribute('aria-label','Personalizar HUD de toque');
    const widgets=TOUCH_CONTROL_IDS.filter((id):id is Exclude<TouchControlId,'hotbar'>=>id!=='hotbar').map(id=>touchWidgetHTML(id,this.touch,true)).join('');
    const hotbar=hotbarPreview.replace('class="layout-hotbar-preview"','class="layout-hotbar-preview layout-widget" data-layout-control="hotbar"');
    this.element.innerHTML=`<div class="layout-stage">${widgets}${hotbar}</div><div class="layout-toolbar"><div><strong>Personalizar HUD</strong><small>Arraste um controle e ajuste seu tamanho.</small></div><button type="button" data-editor-action="cancel">Cancelar</button><button type="button" data-editor-action="defaults">Restaurar posições</button><button type="button" data-editor-action="save" class="layout-save">Salvar HUD</button></div><section class="layout-inspector"></section><button type="button" class="layout-show-inspector" data-editor-action="inspector">Ocultar ajustes</button>`;
    this.stage=this.element.querySelector('.layout-stage')!;this.inspector=this.element.querySelector('.layout-inspector')!;
    this.stage.addEventListener('pointerdown',e=>this.down(e));this.stage.addEventListener('pointermove',e=>this.move(e));
    const end=(e:PointerEvent)=>{if(this.drag?.pointer===e.pointerId){this.drag=undefined;if(this.stage.hasPointerCapture(e.pointerId))this.stage.releasePointerCapture(e.pointerId);}};
    this.stage.addEventListener('pointerup',end);this.stage.addEventListener('pointercancel',end);this.stage.addEventListener('lostpointercapture',()=>{this.drag=undefined;});
    this.element.addEventListener('click',e=>{e.stopPropagation();this.click(e.target as HTMLElement);});
    this.element.addEventListener('input',e=>{e.stopPropagation();this.change(e.target as HTMLInputElement);});
    this.element.addEventListener('contextmenu',e=>{e.preventDefault();e.stopPropagation();});
    window.addEventListener('resize',this.resize);root.append(this.element);this.layout();this.showInspector();
  }
  dispose():void{window.removeEventListener('resize',this.resize);this.drag=undefined;this.element.remove();}
  cancel():void{this.onCancel();}
  private layout():void{
    const resolved=resolveTouchLayout(this.touch,touchViewport(this.stage),this.hudScale);
    for(const id of TOUCH_CONTROL_IDS){const widget=this.stage.querySelector<HTMLElement>(`[data-layout-control="${id}"]`);if(widget){applyTouchControl(widget,resolved[id],true);widget.classList.toggle('layout-selected',id===this.selected);}}
    this.dimension();
  }
  private placement():TouchPlacement{
    const p=resolveTouchLayout(this.touch,touchViewport(this.stage),this.hudScale)[this.selected];
    return{x:p.x,y:p.y,scale:p.scale,opacity:p.opacity,visible:p.visible};
  }
  private down(e:PointerEvent):void{
    if(e.button!==0)return;
    const widget=(e.target as HTMLElement).closest<HTMLElement>('[data-layout-control]');if(!widget)return;
    e.preventDefault();e.stopPropagation();this.selected=widget.dataset.layoutControl as TouchControlId;
    const r=widget.getBoundingClientRect();this.drag={id:this.selected,pointer:e.pointerId,offsetX:e.clientX-r.left-r.width/2,offsetY:e.clientY-r.top-r.height/2};
    this.stage.setPointerCapture(e.pointerId);this.layout();this.showInspector();
  }
  private move(e:PointerEvent):void{
    const d=this.drag;if(!d||d.pointer!==e.pointerId)return;e.preventDefault();
    const r=this.stage.getBoundingClientRect();
    this.touch.layout[d.id]=placeTouchControl(d.id,e.clientX-r.left-d.offsetX,e.clientY-r.top-d.offsetY,this.touch,touchViewport(this.stage),this.hudScale);this.layout();
  }
  private showInspector():void{
    const p=this.placement(),label=escapeHTML(touchLabel(this.selected,this.touch));
    this.inspector.hidden=this.inspectorHidden;
    this.inspector.innerHTML=`<h3>${label}</h3><label><span>Tamanho <output data-editor-value="scale">${Math.round(p.scale*100)}%</output></span><input type="range" data-editor-option="scale" min="0.6" max="2.2" step="0.05" value="${p.scale}" aria-label="Tamanho de ${label}"/></label><label><span>Opacidade <output data-editor-value="opacity">${Math.round(p.opacity*100)}%</output></span><input type="range" data-editor-option="opacity" min="0.2" max="1" step="0.05" value="${p.opacity}" aria-label="Opacidade de ${label}"/></label><label>Exibir controle<input type="checkbox" data-editor-option="visible" ${p.visible?'checked':''} ${this.selected==='pause'?'disabled':''}/></label><p class="layout-dimension"></p><button type="button" class="layout-reset" data-editor-action="reset-control">Restaurar este controle</button>`;
    this.dimension();
  }
  private dimension():void{
    const output=this.inspector.querySelector<HTMLElement>('.layout-dimension');if(!output)return;
    const p=resolveTouchLayout(this.touch,touchViewport(this.stage),this.hudScale)[this.selected];
    output.textContent=`${Math.round(p.width)} × ${Math.round(p.height)} px · X ${Math.round((p.left+p.width/2)/touchViewport(this.stage).width*100)}% · Y ${Math.round((p.top+p.height/2)/touchViewport(this.stage).height*100)}%`;
  }
  private change(input:HTMLInputElement):void{
    const option=input.dataset.editorOption;if(!option)return;
    const p=this.placement();
    if(option==='scale'||option==='opacity')p[option]=Number(input.value);else if(option==='visible'&&this.selected!=='pause')p.visible=input.checked;
    this.touch.layout[this.selected]=p;this.layout();
    const output=this.inspector.querySelector(`[data-editor-value="${option}"]`);if(output)output.textContent=`${Math.round(Number(input.value)*100)}%`;
  }
  private click(target:HTMLElement):void{
    const action=target.closest<HTMLElement>('[data-editor-action]')?.dataset.editorAction;
    if(action==='cancel')this.onCancel();
    else if(action==='save')this.onSave(structuredClone(this.touch.layout));
    else if(action==='defaults'){this.touch.layout={};this.layout();this.showInspector();}
    else if(action==='reset-control'){delete this.touch.layout[this.selected];this.layout();this.showInspector();}
    else if(action==='inspector'){
      this.inspectorHidden=!this.inspectorHidden;this.inspector.hidden=this.inspectorHidden;
      this.element.querySelector<HTMLElement>('[data-editor-action="inspector"]')!.textContent=this.inspectorHidden?'Mostrar ajustes':'Ocultar ajustes';
    }
  }
}
