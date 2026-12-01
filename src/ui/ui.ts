import { B,RECIPES,itemInfo } from '../blocks/registry';
import { CREATIVE_GROUPS,creativePaletteItems } from '../inventory/creative-catalog';
import { DragDistributor,readSlot } from '../inventory/drag-distribute';
import type { Inventory,Stack } from '../inventory/inventory';
import type { Player } from '../player/player';
import type { WorldSave,Stats } from '../persistence/store';
import type { Settings } from '../persistence/settings';
import { canCraft,matchRecipe,recipeFitsGrid } from '../crafting/crafting';
import { ChatPanel } from './chat';
import { escapeHTML as h } from '../utils/math';
import { ACTION_BY_ID,CONTROL_ACTIONS,keyLabel,padFamily,padLabel,type InputDevice,type NavigationAction } from '../player/controls';
import type { CaptureResult } from '../player/input';
import type { PadStatus } from '../player/gamepad';
import { SettingsPanel } from './settings-panel';
import { MenuNavigation } from './menu-navigation';
import { smeltingRecipe,type ContainerData } from '../containers/containers';
import { applyHUDTheme,armorMeterHTML,loadHUDAssets,meterHTML,updateArmorMeter,updateMeter } from './hud-assets';
import { itemIconHTML } from './item-icons';
import { InventoryAvatarPreview } from './avatar-preview';
import { mountMultiplayerPanel } from '../multiplayer/page';
import type { MultiplayerClient } from '../multiplayer/client';
import { canAffordTrade,profileForVillager } from '../entities/villager-trades';
import { CREATIVE_PALETTE_MIN_ROWS,creativePaletteRows,creativeScrollbarMetrics,creativeScrollTopFromDrag,creativeScrollTopFromPointer } from './creative-scroll';

const BASE=import.meta.env?.BASE_URL??'/';
const ARMOR_SILHOUETTES=[
  `${BASE}assets/original/textures/item/empty_armor_slot_helmet.png`,
  `${BASE}assets/original/textures/item/empty_armor_slot_chestplate.png`,
  `${BASE}assets/original/textures/item/empty_armor_slot_leggings.png`,
  `${BASE}assets/original/textures/item/empty_armor_slot_boots.png`,
];
const SHIELD_SILHOUETTE=`${BASE}assets/original/textures/item/empty_armor_slot_shield.png`;
const FURNACE_LIT_SPRITE=`url("${BASE}assets/original/textures/gui/sprites/container/furnace/lit_progress.png")`;
const FURNACE_BURN_SPRITE=`url("${BASE}assets/original/textures/gui/sprites/container/furnace/burn_progress.png")`;
const PIXEL_ARROW_SVG='<svg viewBox="0 0 22 15" aria-hidden="true"><path fill="currentColor" d="M0 6h14V1h2v1h2v1h2v2h2v5h-2v2h-2v1h-2v1h-2V9H0z"/></svg>';
const RECIPE_BOOK_ICON=`${BASE}assets/original/textures/gui/sprites/toast/recipe_book.png`;

export function shouldDismissInventoryOverlay(screen:Screen,pointerDownScreen:Screen|null):boolean{
  return['inventory','container','trading'].includes(screen)&&(pointerDownScreen===null||pointerDownScreen===screen);
}

const CREATIVE_TAB_ICONS:Record<string,number>={
  building:B.bricks,
  decoration:B.blueWool,
  nature:B.grass,
  food:B.bookshelf,
};
const CREATIVE_TAB_TEXTURES:Record<string,string>={
  utility:`${BASE}assets/original/textures/item/oak_sign.png`,
  combat:`${BASE}assets/original/textures/item/redstone.png`,
};
const CREATIVE_SEARCH_ICON=`${BASE}assets/original/textures/item/compass_00.png`;
const CREATIVE_GUI_BASE=`${BASE}assets/original/textures/gui/container/creative_inventory/`;
const CREATIVE_GUI_SPRITES=`${BASE}assets/original/textures/gui/sprites/container/creative_inventory/`;

export type Screen='boot'|'title'|'multiplayer'|'worlds'|'create'|'loading'|'playing'|'chat'|'pause'|'inventory'|'container'|'trading'|'settings'|'help'|'dead'|'error';
export type InventoryLayout='creative'|'workbench'|'survival';
export function inventoryLayoutFor(creative:boolean,craftingSize:2|3):InventoryLayout{
  if(craftingSize===3)return'workbench';
  return creative?'creative':'survival';
}
export interface UIHandlers {
  play:(id?:string)=>void;multiplayer:()=>void;multiplayerJoin:(client:MultiplayerClient)=>Promise<void>;create:(name:string,seed:string,mode:'survival'|'creative')=>void;
  resume:()=>void;save:()=>void;quit:()=>void;respawn:()=>void;openSettings:()=>void;back:()=>void;
  settings:(settings:Settings)=>void;previewWater?:(water:Settings['water'])=>void;
  textureOverrideKeys?:()=>Iterable<string>;importTexture?:(key:string,file:File)=>Promise<void>;restoreTexture?:(key:string)=>Promise<void>;
  playerSkinApplied?:()=>boolean;importPlayerSkin?:(file:File)=>Promise<void>;restorePlayerSkin?:()=>Promise<void>;
  inventoryClick:(index:number,right:boolean,quick:boolean)=>void;
  inventoryMutated?:()=>void;
  craft:(key:string,many:boolean)=>void;creative:(id:number)=>void;select:(index:number)=>void;
  trade?:(tradeId:string)=>void;
  dropCursor:()=>void;help:()=>void;deleteWorld:(id:string)=>void;exportWorld:()=>void;
  screen:(screen:Screen)=>void;
  captureBinding:(device:'keyboard'|'gamepad',axisOnly:boolean,callback:(result:CaptureResult)=>void)=>void;
  cancelCapture:()=>void;clearCapture:()=>void;
  chat:(line:string)=>void;closeChat:()=>void;craftResult:(many:boolean)=>void;
}

interface PointerSlotGesture {
  pointerId:number;
  button:0|2;
  startSlot:number;
  startX:number;
  startY:number;
  hadInitialCursor:boolean;
  pickedUpDuringMove:boolean;
  distributor:DragDistributor|null;
}
interface CreativeScrollbarDrag {pointerId:number;startY:number;startScrollTop:number;}

export class GameUI {
  screen:Screen='boot';inventory?:Inventory;player?:Player;settings!:Settings;worlds:WorldSave[]=[];
  meta?:{name:string;seed:string;mode:string};stats?:Stats;error='';
  private hudRevision=-1;private recipeFilter='';private paletteFilter='';private tab='craft';private toastTimer?:ReturnType<typeof setTimeout>;
  private readonly hud:HTMLElement;private readonly overlay:HTMLElement;private readonly toastEl:HTMLElement;
  readonly settingsPanel:SettingsPanel;readonly navigation:MenuNavigation;
  device:InputDevice='keyboard';
  private padStatus:PadStatus={id:'',mapping:'',axes:0,buttons:0,available:false};
  private inventoryOperation:'move'|'split'|'quick'='move';private manyCraft=false;
  private pointerDownScreen:Screen|null=null;private recipeBookOpen=false;
  readonly chat:ChatPanel;private paletteCategory='all';
  readonly avatarPreview=new InventoryAvatarPreview();craftingSize:2|3=2;
  hudHidden=false;
  networked=false;
  container?:ContainerData;
  partnerContainer?:ContainerData;
  containerBlockId?:number;
  villagerKey?:string;
  selectedTradeIndex=0;
  openTrading(villagerKey:string):void{
    this.villagerKey=villagerKey;
    this.selectedTradeIndex=0;
    this.show('trading');
  }
  toggleHUD():void{this.hudHidden=!this.hudHidden;this.root.classList.toggle('screenshot-mode',this.hudHidden);}
  private gesture:PointerSlotGesture|null=null;
  private creativeScrollbarDrag:CreativeScrollbarDrag|null=null;
  private suppressClick=false;
  private suppressContext=false;

  constructor(readonly root:HTMLElement,readonly handlers:UIHandlers){
    applyHUDTheme(root);
    root.style.setProperty('--mc-lit-sprite',FURNACE_LIT_SPRITE);
    root.style.setProperty('--mc-burn-sprite',FURNACE_BURN_SPRITE);
    root.style.setProperty('--mc-recipe-book',`url("${RECIPE_BOOK_ICON}")`);
    root.innerHTML='<div id="hud" hidden></div><div id="screen"></div><div id="toast" role="status"></div><div id="cursor-stack" hidden></div><div id="damage-flash"></div><pre id="debug" hidden></pre>';
    this.hud=root.querySelector('#hud')!;this.overlay=root.querySelector('#screen')!;this.toastEl=root.querySelector('#toast')!;
    this.settingsPanel=new SettingsPanel(this.overlay,{apply:handlers.settings,capture:handlers.captureBinding,cancelCapture:handlers.cancelCapture,clearCapture:handlers.clearCapture,hotbarPreview:()=>this.hotbarHTML(true),previewWater:handlers.previewWater,textureOverrideKeys:handlers.textureOverrideKeys,importTexture:handlers.importTexture,restoreTexture:handlers.restoreTexture,playerSkinApplied:handlers.playerSkinApplied,importPlayerSkin:handlers.importPlayerSkin,restorePlayerSkin:handlers.restorePlayerSkin});
    this.navigation=new MenuNavigation(this.overlay);
    this.chat=new ChatPanel(root,handlers.chat,handlers.closeChat);
    const water=document.createElement('div');water.id='underwater';water.setAttribute('aria-hidden','true');root.append(water);

    // A use/click can open a menu between pointerdown and the browser's synthetic
    // click. Remember the screen at pointerdown so that same gesture cannot
    // immediately be mistaken for an intentional click-outside dismissal.
    document.addEventListener('pointerdown',()=>{this.pointerDownScreen=this.screen;},{capture:true});
    root.addEventListener('click',e=>this.handleClick(e));
    root.addEventListener('contextmenu',e=>{
      if(['inventory','container','trading'].includes(this.screen)&&((e.target as HTMLElement).closest('.inventory-classic, .container-panel')||this.suppressContext)){
        e.preventDefault();
        if(this.suppressContext){this.suppressContext=false;return;}
        const slot=(e.target as HTMLElement).closest<HTMLElement>('[data-slot]');
        if(slot)handlers.inventoryClick(Number(slot.dataset.slot),true,(e as MouseEvent).shiftKey);
      }
    });
    root.addEventListener('input',e=>this.handleInput(e));
    root.addEventListener('change',e=>{
      const target=e.target as HTMLInputElement;
      if(target.matches('[data-texture-target]')){this.settingsPanel.setTextureTarget(target.value);return;}
      if(target.matches('[data-texture-file]')){void this.settingsPanel.handleTextureFile(target);return;}
      if(target.matches('[data-player-skin-file]'))void this.settingsPanel.handlePlayerSkinFile(target);
    });
    root.addEventListener('submit',e=>{e.preventDefault();const form=e.target as HTMLFormElement;if(form.id==='create-form'){const data=new FormData(form);handlers.create(String(data.get('name')||'Minha fronteira').trim(),String(data.get('seed')||'').trim(),data.get('mode') as 'survival'|'creative');}});
    document.addEventListener('mousemove',e=>{
      const cursor=root.querySelector<HTMLElement>('#cursor-stack')!;
      cursor.style.left=`${e.clientX-18}px`;cursor.style.top=`${e.clientY-18}px`;
      if(this.screen==='inventory'&&!this.inventory?.creative)this.avatarPreview.lookAtPointer(e.clientX,e.clientY);
    });

    root.addEventListener('pointerdown',e=>this.onPointerDown(e));
    root.addEventListener('pointermove',e=>this.onPointerMove(e));
    root.addEventListener('pointerup',e=>this.onPointerUp(e));
    root.addEventListener('pointercancel',()=>this.cancelGesture());
    root.addEventListener('scroll',e=>this.onCreativeScroll(e),true);
    root.addEventListener('pointerdown',e=>this.onCreativeScrollbarPointerDown(e));
    root.addEventListener('pointermove',e=>this.onCreativeScrollbarPointerMove(e));
    root.addEventListener('pointerup',e=>this.onCreativeScrollbarPointerUp(e));
    root.addEventListener('pointercancel',e=>this.onCreativeScrollbarPointerUp(e));
    root.addEventListener('keydown',e=>this.onCreativeScrollbarKeyDown(e));
  }

  private slotContext(){
    return{inventory:this.inventory!,container:this.screen==='container'?this.container:undefined,partnerContainer:this.screen==='container'?this.partnerContainer:undefined};
  }

  private creativeScrollElements():{scroller:HTMLElement;groove:HTMLElement;thumb:HTMLElement}|null{
    const scroller=this.overlay.querySelector<HTMLElement>('.creative-grid-scroll');
    const groove=this.overlay.querySelector<HTMLElement>('.creative-scroll-groove');
    const thumb=groove?.querySelector<HTMLElement>('.creative-scroll-thumb');
    return scroller&&groove&&thumb?{scroller,groove,thumb}:null;
  }
  private syncCreativeScrollbar():void{
    const elements=this.creativeScrollElements();if(!elements)return;
    const {scroller,groove,thumb}=elements,trackHeight=groove.clientHeight;
    const metrics=creativeScrollbarMetrics(scroller.scrollTop,scroller.clientHeight,scroller.scrollHeight,trackHeight);
    thumb.style.height=`${metrics.thumbHeight}px`;
    thumb.style.top=`${metrics.thumbTop}px`;
    groove.setAttribute('aria-valuenow',String(Math.round(metrics.progress*100)));
    groove.setAttribute('aria-disabled',String(metrics.maxScrollTop===0));
    groove.classList.toggle('disabled',metrics.maxScrollTop===0);
  }
  private onCreativeScroll(event:Event):void{
    const target=event.target;
    if(target instanceof HTMLElement&&target.classList.contains('creative-grid-scroll'))this.syncCreativeScrollbar();
  }
  private onCreativeScrollbarPointerDown(event:PointerEvent):void{
    if(this.screen!=='inventory'||!this.inventory?.creative||event.button!==0)return;
    const target=event.target as HTMLElement,groove=target.closest<HTMLElement>('.creative-scroll-groove');
    if(!groove)return;
    const elements=this.creativeScrollElements();if(!elements)return;
    const {scroller}=elements,rect=groove.getBoundingClientRect();
    const metrics=creativeScrollbarMetrics(scroller.scrollTop,scroller.clientHeight,scroller.scrollHeight,rect.height);
    if(!metrics.maxScrollTop)return;
    event.preventDefault();
    if(target.closest('.creative-scroll-thumb')){
      this.creativeScrollbarDrag={pointerId:event.pointerId,startY:event.clientY,startScrollTop:scroller.scrollTop};
      try{groove.setPointerCapture(event.pointerId);}catch{/* Pointer capture is optional in older browsers. */}
      return;
    }
    scroller.scrollTop=creativeScrollTopFromPointer(event.clientY,rect.top,metrics);
    this.syncCreativeScrollbar();
  }
  private onCreativeScrollbarPointerMove(event:PointerEvent):void{
    const drag=this.creativeScrollbarDrag;if(!drag||drag.pointerId!==event.pointerId)return;
    const elements=this.creativeScrollElements();if(!elements)return;
    const {scroller,groove}=elements,metrics=creativeScrollbarMetrics(scroller.scrollTop,scroller.clientHeight,scroller.scrollHeight,groove.clientHeight);
    scroller.scrollTop=creativeScrollTopFromDrag(event.clientY-drag.startY,drag.startScrollTop,metrics);
    this.syncCreativeScrollbar();
  }
  private onCreativeScrollbarPointerUp(event:PointerEvent):void{
    const drag=this.creativeScrollbarDrag;if(!drag||drag.pointerId!==event.pointerId)return;
    const groove=this.creativeScrollElements()?.groove;
    try{if(groove?.hasPointerCapture(event.pointerId))groove.releasePointerCapture(event.pointerId);}catch{/* Ignore a pointer already released by the browser. */}
    this.creativeScrollbarDrag=null;
  }
  private onCreativeScrollbarKeyDown(event:KeyboardEvent):void{
    const target=event.target as HTMLElement,groove=target.closest<HTMLElement>('.creative-scroll-groove');
    if(!groove)return;
    const scroller=this.overlay.querySelector<HTMLElement>('.creative-grid-scroll');if(!scroller)return;
    const row=this.overlay.querySelector<HTMLElement>('.creative-palette-row')?.offsetHeight||scroller.clientHeight/CREATIVE_PALETTE_MIN_ROWS;
    let next:number|undefined;
    if(event.key==='ArrowUp')next=scroller.scrollTop-row;
    else if(event.key==='ArrowDown')next=scroller.scrollTop+row;
    else if(event.key==='PageUp')next=scroller.scrollTop-scroller.clientHeight;
    else if(event.key==='PageDown')next=scroller.scrollTop+scroller.clientHeight;
    else if(event.key==='Home')next=0;
    else if(event.key==='End')next=scroller.scrollHeight;
    if(next===undefined)return;
    event.preventDefault();scroller.scrollTop=next;this.syncCreativeScrollbar();
  }

  private syncCursorPosition(clientX:number,clientY:number):void{
    const cursor=this.root.querySelector<HTMLElement>('#cursor-stack')!;
    cursor.style.left=`${clientX-18}px`;cursor.style.top=`${clientY-18}px`;
  }

  private syncSlotsInPlace():void{
    const inv=this.inventory;if(!inv)return;
    const ctx=this.slotContext();
    for(const el of this.overlay.querySelectorAll<HTMLElement>('[data-slot]')){
      const idx=Number(el.dataset.slot),stack=readSlot(ctx,idx);
      const sil=idx===36?SHIELD_SILHOUETTE:(idx>=46&&idx<50?ARMOR_SILHOUETTES[idx-46]:undefined);
      const html=this.stackHTML(stack,undefined,sil);
      if(el.innerHTML!==html)el.innerHTML=html;
      el.title=stack?itemInfo(stack.id).name:'';
    }
    this.avatarPreview.syncArmor(inv.armor);
    const craftBtn=this.overlay.querySelector<HTMLButtonElement>('[data-action="craft-result"]');
    if(craftBtn){
      const match=matchRecipe(inv.crafting),res=match?{id:match.recipe.output.item,count:match.recipe.output.amount}:null;
      craftBtn.disabled=!res;craftBtn.title=res?itemInfo(res.id).name:'';craftBtn.innerHTML=this.stackHTML(res);
    }
    this.renderCursor();
  }

  private highlightVisited(visited:number[]):void{
    const set=new Set(visited);
    for(const el of this.overlay.querySelectorAll<HTMLElement>('[data-slot]')){
      el.classList.toggle('drag-distribute',set.has(Number(el.dataset.slot)));
    }
  }

  private notifyInventoryMutated():void{
    if(this.handlers.inventoryMutated)this.handlers.inventoryMutated();
    else this.refreshInventory();
  }

  private onPointerDown(e:PointerEvent):void{
    if(!['inventory','container','trading'].includes(this.screen)||!this.inventory)return;
    this.syncCursorPosition(e.clientX,e.clientY);
    if(e.shiftKey||(e.button!==0&&e.button!==2))return;
    const slot=(e.target as HTMLElement).closest<HTMLElement>('[data-slot]');
    if(!slot)return;
    const slotIndex=Number(slot.dataset.slot);
    const ctx=this.slotContext();
    const hasCursor=!!this.inventory.cursor;
    const hasSlotItem=!!readSlot(ctx,slotIndex);
    if(!hasCursor&&!hasSlotItem)return;

    let distributor:DragDistributor|null=null;
    if(hasCursor){
      distributor=new DragDistributor(ctx,e.button===2?'single':'even');
      if(e.button===2){
        // M2 with held stack immediately places 1 item into the first compatible slot and continues across dragged slots.
        if(distributor.visit(slotIndex,true)){
          this.syncSlotsInPlace();
          this.highlightVisited(distributor.visited);
        }
      }else{
        // M1 with held stack waits for a second slot before splitting evenly so single-click still drops/swaps full stack.
        distributor.visit(slotIndex,false);
      }
    }
    this.gesture={
      pointerId:e.pointerId,
      button:e.button as 0|2,
      startSlot:slotIndex,
      startX:e.clientX,
      startY:e.clientY,
      hadInitialCursor:hasCursor,
      pickedUpDuringMove:false,
      distributor,
    };
  }

  private onPointerMove(e:PointerEvent):void{
    const g=this.gesture;
    if(!g||g.pointerId!==e.pointerId||!this.inventory)return;
    this.syncCursorPosition(e.clientX,e.clientY);
    if(this.screen==='inventory'&&!this.inventory.creative)this.avatarPreview.lookAtPointer(e.clientX,e.clientY);

    const moved=Math.hypot(e.clientX-g.startX,e.clientY-g.startY);
    const hovered=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-slot]');
    const hoveredSlot=hovered?Number(hovered.dataset.slot):-1;

    if(!g.hadInitialCursor&&!g.pickedUpDuringMove&&moved>6){
      g.pickedUpDuringMove=true;
      if(!this.root.hasPointerCapture(e.pointerId)){try{this.root.setPointerCapture(e.pointerId);}catch{/* synthetic */}}
      this.handlers.inventoryClick(g.startSlot,g.button===2,false);
      this.root.classList.add('dragging');
      if(this.inventory.cursor){
        g.distributor=new DragDistributor(this.slotContext(),g.button===2?'single':'even');
        if(hoveredSlot>=0&&hoveredSlot!==g.startSlot&&g.distributor.visit(hoveredSlot,true)){
          this.syncSlotsInPlace();
          this.highlightVisited(g.distributor.visited);
        }
      }
      return;
    }

    if(g.distributor&&hoveredSlot>=0){
      if(!this.root.hasPointerCapture(e.pointerId)&&hoveredSlot!==g.startSlot){
        try{this.root.setPointerCapture(e.pointerId);}catch{/* synthetic */}
        this.root.classList.add('dragging');
      }
      const shouldApply=g.button===2||g.pickedUpDuringMove||g.distributor.visited.length>=1&&hoveredSlot!==g.startSlot;
      if(g.distributor.visit(hoveredSlot,shouldApply)){
        this.syncSlotsInPlace();
        this.highlightVisited(g.distributor.visited);
      }
    }
  }

  private onPointerUp(e:PointerEvent):void{
    const g=this.gesture;
    if(!g||g.pointerId!==e.pointerId)return;
    this.gesture=null;
    this.root.classList.remove('dragging');
    if(this.root.hasPointerCapture(e.pointerId)){try{this.root.releasePointerCapture(e.pointerId);}catch{/* synthetic */}}
    this.highlightVisited([]);

    const endSlotEl=document.elementFromPoint(e.clientX,e.clientY)?.closest<HTMLElement>('[data-slot]');
    const endSlot=endSlotEl?Number(endSlotEl.dataset.slot):-1;

    if(g.button===2){
      if(g.distributor?.applied){
        e.preventDefault();
        this.suppressContext=true;
        this.notifyInventoryMutated();
        queueMicrotask(()=>{this.suppressContext=false;});
      }else if(g.pickedUpDuringMove){
        e.preventDefault();
        this.suppressContext=true;
        if(endSlot>=0&&endSlot!==g.startSlot)this.handlers.inventoryClick(endSlot,true,false);
        queueMicrotask(()=>{this.suppressContext=false;});
      }else if(g.hadInitialCursor&&endSlot===g.startSlot){
        e.preventDefault();
        this.suppressContext=true;
        this.handlers.inventoryClick(g.startSlot,true,false);
        queueMicrotask(()=>{this.suppressContext=false;});
      }
      return;
    }

    // Left button (button === 0)
    if(g.distributor?.applied){
      e.preventDefault();
      this.suppressClick=true;
      this.notifyInventoryMutated();
      queueMicrotask(()=>{this.suppressClick=false;});
      return;
    }
    if(g.pickedUpDuringMove){
      e.preventDefault();
      this.suppressClick=true;
      if(endSlot>=0&&endSlot!==g.startSlot)this.handlers.inventoryClick(endSlot,false,false);
      queueMicrotask(()=>{this.suppressClick=false;});
    }
  }

  private cancelGesture():void{
    if(this.gesture?.distributor?.applied){
      this.gesture.distributor.cancel();
      this.refreshInventory();
    }
    this.gesture=null;
    this.root.classList.remove('dragging');
    this.highlightVisited([]);
  }

  show(screen:Screen):void{
    if(this.gesture)this.cancelGesture();
    if(this.screen==='chat'&&screen!=='chat')this.chat.close();
    if(screen==='inventory'&&this.screen!=='inventory')this.recipeBookOpen=false;
    if(screen==='inventory'&&this.screen!=='inventory'&&this.inventory?.creative)this.tab='palette';
    if(this.screen==='settings'&&screen!=='settings')this.settingsPanel.close();
    if(screen==='settings'&&this.screen!=='settings')this.settingsPanel.open(this.settings);
    this.screen=screen;this.render();this.handlers.screen(screen);
    if(screen==='chat')this.chat.open();this.chat.setVisible(!!this.player&&!['title','loading','error','boot'].includes(screen));
  }
  configure(settings:Settings):void{
    this.settings=settings;this.root.style.setProperty('--hud-scale',String(settings.hudScale));
    this.root.classList.toggle('no-crosshair',!settings.crosshair);this.root.classList.toggle('show-coordinates',settings.showCoordinates);this.root.classList.toggle('reduced-motion',settings.reducedMotion);
    this.hudRevision=-1;
  }
  async loadAssets():Promise<void>{await Promise.all([loadHUDAssets(),this.avatarPreview.load()]);}
  setCraftingSize(size:2|3):void{this.craftingSize=size;}
  setDevice(device:InputDevice):void{this.device=device;this.root.dataset.input=device;this.settingsPanel.setDevice(device);this.hudRevision=-1;if(this.player)this.renderHUD();}
  setPadStatus(status:PadStatus):void{this.padStatus=status;this.settingsPanel.setPadStatus(status);this.hudRevision=-1;if(this.player)this.renderHUD();}
  private bindingLabel(action:typeof CONTROL_ACTIONS[number]['id']):string{
    if(this.device==='touch')return ACTION_BY_ID.get(action)!.short;
    if(this.device==='gamepad')return padLabel(this.settings.controls.gamepad.bindings[action],padFamily(this.padStatus.id,this.settings.controls.gamepad.family));
    return this.settings.controls.keyboard[action].map(keyLabel).join(' / ')||'Não atribuído';
  }
  private button(action:string,label:string,cls='',extra=''):string{return`<button class="${cls}" data-action="${action}" ${extra}>${label}</button>`;}
  private header(title:string,eyebrow:string,subtitle=''):string{return`<div class="panel-heading"><span class="eyebrow">${eyebrow}</span><h2>${title}</h2>${subtitle?`<p>${subtitle}</p>`:''}</div>`;}
  private render():void{
    if(!['inventory','container','trading'].includes(this.screen))this.root.querySelector<HTMLElement>('#cursor-stack')!.hidden=true;
    // Hide the in-world HUD while inventory, chest, or pause menus are open (authentic Minecraft behavior).
    this.hud.hidden=!this.player||!['playing','chat'].includes(this.screen);
    this.overlay.className=`screen screen-${this.screen}`;
    if(this.screen==='playing'||this.screen==='chat'){this.overlay.innerHTML='';this.hudRevision=-1;this.renderHUD();return;}
    if(this.screen==='boot'||this.screen==='loading'){
      this.overlay.innerHTML=`<div class="loading-panel"><div class="wordmark small">FRONTEIRA</div><span class="eyebrow">${this.screen==='boot'?'PREPARANDO SUA EXPEDIÇÃO':'UM NOVO HORIZONTE'}</span><h2 id="load-title">${this.screen==='boot'?'Carregando texturas':'Preparando o mundo'}</h2><p id="load-detail">Cada caminho começa com o primeiro bloco.</p><div class="progress-track"><i id="load-progress"></i></div><span id="load-percent">0%</span></div>`;return;
    }
    if(this.screen==='title'){
      this.overlay.innerHTML=`<div class="menu-top"><span class="brand"><i>F</i> FRONTEIRA</span><span class="edition">EXPLORAÇÃO · CONSTRUÇÃO · SOBREVIVÊNCIA</span></div><main class="title-content"><div class="title-kicker"><i></i> SEU PRÓXIMO HORIZONTE</div><h1 class="wordmark">FRONTEIRA</h1><p class="title-tagline">Um mundo para chamar de seu.</p><p class="title-description">Das primeiras pegadas ao seu primeiro abrigo.<br>Explore, crie e deixe sua marca.</p><div class="title-actions">${this.button('multiplayer','<span><strong>Multiplayer</strong><small>Criar ou entrar em uma sala</small></span><span class="arrow">↗</span>','button-primary')}${this.button('create','<span>Criar mundo</span><span>＋</span>','button-secondary')}${this.button('worlds',`<span>Meus mundos</span><span class="badge">${this.worlds.length}</span>`,'button-secondary')}<div class="menu-links">${this.button('settings','Configurações')}${this.button('help','Guia de campo')}</div></div></main><div class="menu-bottom"><span>FEITO DE POSSIBILIDADES.</span><span class="preview-label"><i></i> UM MUNDO VIVO, BLOCO A BLOCO</span><span>VERSÃO 1.0 · LOCAL</span></div>`;return;
    }
    if(this.screen==='multiplayer'){mountMultiplayerPanel(this.overlay,{back:()=>this.handlers.back(),join:client=>this.handlers.multiplayerJoin(client)});return;}
    if(this.screen==='create'){
      this.overlay.innerHTML=`<section class="panel create-panel">${this.header('Comece sua fronteira','CRIAR MUNDO','Uma seed, infinitos caminhos para explorar.')}<form id="create-form"><label>Nome do mundo<input name="name" value="Minha fronteira" maxlength="48" required autocomplete="off" /></label><label>Seed <span class="optional">opcional</span><input name="seed" placeholder="Uma palavra, um número, uma história…" maxlength="80" autocomplete="off" /></label><div class="mode-choices"><label><input type="radio" name="mode" value="survival" checked/><span><strong>Sobrevivência</strong><small>Comece sem itens, colete e crie.<br>Seu progresso fica salvo.</small></span></label><label><input type="radio" name="mode" value="creative"/><span><strong>Criativo</strong><small>Catálogo completo de materiais.<br>Construção sem consumo.</small></span></label></div><div class="panel-footer">${this.button('back','Voltar','button-text')}<button type="submit" class="button-primary">Criar e explorar <span>↗</span></button></div></form></section>`;return;
    }
    if(this.screen==='worlds'){
      this.overlay.innerHTML=`<section class="panel worlds-panel">${this.header('Seus horizontes','MEUS MUNDOS','O progresso fica salvo neste navegador.')}<div class="world-list">${this.worlds.length?this.worlds.map(w=>`<div class="world-card"><div class="world-stamp">${w.mode==='survival'?'S':'C'}</div><div><strong>${h(w.name)}</strong><small>${w.mode==='survival'?'Sobrevivência':'Criativo'} · ${new Date(w.updatedAt).toLocaleDateString('pt-BR')}<br>Seed: ${h(w.seed)} · ${w.edits.length} alterações</small></div>${this.button('load-world','Explorar ↗','button-small',`data-id="${w.id}"`) }${this.button('delete-world','×','delete-world',`data-id="${w.id}" aria-label="Excluir ${h(w.name)}"`)}</div>`).join(''):'<div class="empty-state">Seu primeiro mundo ainda está por descobrir.</div>'}</div><div class="panel-footer">${this.button('back','Voltar','button-text')}${this.button('create','Criar mundo ＋','button-primary')}</div></section>`;return;
    }
    if(this.screen==='pause'){
      this.overlay.innerHTML=`<section class="panel pause-panel">${this.header('Uma pausa no caminho',this.networked?'CONECTADO AO SERVIDOR':'EXPEDIÇÃO PAUSADA',h(this.meta?.name??''))}<div class="pause-actions">${this.button('resume','Continuar explorando ↗','button-primary')}${this.button('save',this.networked?'Sincronizar agora':'Salvar progresso','button-secondary')}${this.button('settings','Configurações','button-secondary')}${this.button('help','Guia de campo','button-secondary')}${this.button('toggle-hud',this.hudHidden?'Restaurar HUD':'Esconder HUD para capturas','button-text')}${this.networked?'':this.button('export','Exportar mundo','button-text')}${this.button('quit',this.networked?'Sair do servidor':'Salvar e voltar ao início','button-text')}</div><div class="pause-stats"><span><strong>${this.stats?.broken??0}</strong> blocos coletados</span><span><strong>${this.stats?.placed??0}</strong> blocos construídos</span></div></section>`;return;
    }
    if(this.screen==='settings'){this.renderSettings();return;}
    if(this.screen==='help'){
      const controls=CONTROL_ACTIONS.filter(a=>['jump','sprint','dive','mine','place','inventory','eat','drop','pause','save','help','previousSlot','nextSlot'].includes(a.id));
      this.overlay.innerHTML=`<section class="panel help-panel">${this.header('Guia de campo','PARA O PRÓXIMO HORIZONTE','O básico para transformar esse lugar no seu mundo.')}<div class="guide-copy"><p><b>Comece pequeno.</b> Recolha madeira e pedra, abra a mochila e transforme os recursos em tábuas, ferramentas e tochas.</p><p><b>Encontre seu lugar.</b> Construa um abrigo antes da noite. Tochas iluminam cavernas; folhas soltam maçãs (5%) ou o bloco com tesoura.</p><p><b>Cuide da expedição.</b> Coma, nade segurando Pular e fique atento à altura, ao fôlego e à lava. Seu inventário é mantido ao renascer.</p><p><b>Portas.</b> Faça 3 portas com 6 tábuas na bancada e encontre a receita no livro; no Criativo, elas estão em Construção ou na busca “porta”.</p></div><div class="controls-grid"><div><kbd>${this.device==='touch'?'Analógico de toque':this.device==='gamepad'?'Analógico esquerdo':h(['forward','left','backward','right'].map(a=>this.bindingLabel(a as 'forward')).join(' · '))}</kbd><span>Mover</span></div><div><kbd>${this.device==='touch'?'Arrastar cenário':this.device==='gamepad'?'Analógico da câmera':'Mouse'}</kbd><span>Olhar</span></div>${controls.map(a=>`<div><kbd>${h(this.bindingLabel(a.id))}</kbd><span>${a.label}</span></div>`).join('')}</div><div class="panel-footer">${this.button('back','Entendi, vamos explorar','button-primary')}</div></section>`;return;
    }
    if(this.screen==='inventory'){this.renderInventory();return;}
    if(this.screen==='container'){this.renderContainer();return;}
    if(this.screen==='trading'){this.renderTrading();return;}
    if(this.screen==='dead'){
      this.overlay.innerHTML=`<section class="panel death-panel">${this.header('Todo caminho recomeça','FIM DA EXPEDIÇÃO','Seu mundo e seu inventário continuam aqui.')}<p>Você retorna ao ponto inicial com vida e energia restauradas.</p>${this.button('respawn','Voltar ao mundo ↗','button-primary')}${this.button('quit','Salvar e voltar ao início','button-text')}</section>`;return;
    }
    this.overlay.innerHTML=`<section class="panel error-panel">${this.header('Não foi possível continuar','FRONTEIRA')}<p>${h(this.error)}</p><p>Recarregue a página depois de verificar a aceleração gráfica e os arquivos do projeto.</p></section>`;
  }
  private renderSettings():void{
    this.settingsPanel.render();
  }
  private renderContainer():void{
    const c=this.container,inv=this.inventory;if(!c||!inv)return;
    const slot=(s:Stack|null,i:number)=>`<button class="slot" data-slot="${i}" title="${s?h(itemInfo(s.id).name):''}">${this.stackHTML(s)}</button>`;
    const invRows=`<div class="classic-mc-subtitle">Inventário</div><div class="inventory-grid classic-grid bag-grid" aria-label="Inventário">${inv.slots.slice(9).map((s,i)=>slot(s,9+i)).join('')}</div><div class="inventory-grid classic-grid hotbar-inventory-grid" aria-label="Barra rápida">${inv.slots.slice(0,9).map((s,i)=>slot(s,i)).join('')}</div>`;
    if(c.kind==='furnace'){
      const recipe=c.slots[0]?smeltingRecipe(c.slots[0].id):undefined;
      const cookRatio=recipe?Math.max(0,Math.min(1,c.progress/recipe.cookTime)):0;
      const fuelRatio=c.fuelDuration?Math.max(0,Math.min(1,c.burn/c.fuelDuration)):0;
      this.overlay.innerHTML=`<section class="panel container-panel inventory-classic furnace-panel"><div class="classic-mc-title">Fornalha</div><div class="furnace-mc-layout"><div class="furnace-mc-left">${slot(c.slots[0],100)}<div class="furnace-flame-box" style="--fuel-ratio:${fuelRatio}"><i class="furnace-flame-fill"></i><progress id="fuel-progress" class="furnace-sr-progress" max="1" value="${fuelRatio}"></progress></div>${slot(c.slots[1],101)}</div><div class="furnace-arrow-box" style="--cook-ratio:${cookRatio}"><i class="furnace-arrow-bg"></i><span class="furnace-arrow-fill"><i></i></span><progress id="cook-progress" class="furnace-sr-progress" max="1" value="${cookRatio}"></progress></div><div class="workbench-result-box">${slot(c.slots[2],102)}</div></div>${invRows}</section>`;
    }else{
      const partner=this.partnerContainer;
      const isBarrel=this.containerBlockId===B.barrel;
      const title=partner?'Baú grande':isBarrel?'Barril':'Baú';
      const upperSlots=partner?[...c.slots.map((s,i)=>slot(s,100+i)),...partner.slots.map((s,i)=>slot(s,100+c.slots.length+i))].join(''):c.slots.map((s,i)=>slot(s,100+i)).join('');
      this.overlay.innerHTML=`<section class="panel container-panel inventory-classic ${partner?'large-chest-panel':''}"><div class="classic-mc-title">${title}</div><div class="inventory-grid classic-grid" aria-label="${title}">${upperSlots}</div>${invRows}</section>`;
    }
    this.renderCursor();
  }
  updateContainerProgress():void{
    const c=this.container;if(this.screen!=='container'||!c)return;
    const recipe=c.slots[0]?smeltingRecipe(c.slots[0].id):undefined;
    const cookRatio=recipe?Math.max(0,Math.min(1,c.progress/recipe.cookTime)):0;
    const fuelRatio=c.fuelDuration?Math.max(0,Math.min(1,c.burn/c.fuelDuration)):0;
    const cook=this.overlay.querySelector<HTMLProgressElement>('#cook-progress'),fuel=this.overlay.querySelector<HTMLProgressElement>('#fuel-progress');
    if(cook)cook.value=cookRatio;if(fuel)fuel.value=fuelRatio;
    this.overlay.querySelector<HTMLElement>('.furnace-arrow-box')?.style.setProperty('--cook-ratio',String(cookRatio));
    this.overlay.querySelector<HTMLElement>('.furnace-flame-box')?.style.setProperty('--fuel-ratio',String(fuelRatio));
  }
  private stackHTML(stack:Stack|null,key?:number,silhouette?:string):string{
    if(!stack){
      if(silhouette)return`<img class="slot-silhouette" src="${silhouette}" alt="" aria-hidden="true"/>`;
      return key!==undefined?`<span class="slot-key">${key+1}</span>`:'';
    }
    const info=itemInfo(stack.id),maxDur=info.tool?.durability??info.armor?.durability;
    const durability=stack.durability!==undefined&&maxDur?Math.max(0,stack.durability/maxDur):undefined;
    return`${key!==undefined?`<span class="slot-key">${key+1}</span>`:''}${itemIconHTML(stack.id)}${stack.count>1?`<span class="slot-count">${stack.count}</span>`:''}${durability!==undefined?`<i class="durability" style="--durability:${durability*100}%;--durability-hue:${durability*120}"></i>`:''}`;
  }
  private renderTrading():void{
    const inv=this.inventory;if(!inv)return;
    const profile=profileForVillager(this.villagerKey??'villager');
    const selected=profile.trades[Math.min(this.selectedTradeIndex,profile.trades.length-1)]??profile.trades[0];
    const affordable=selected?canAffordTrade(inv,selected):false;
    const slot=(s:Stack|null,i:number)=>`<button class="slot" data-slot="${i}" title="${s?h(itemInfo(s.id).name):''}">${this.stackHTML(s)}</button>`;
    const offerIcon=(id:number,count:number)=>`<span class="villager-offer-item" title="${h(itemInfo(id).name)}">${itemIconHTML(id)}${count>1?`<span class="slot-count">${count}</span>`:''}</span>`;
    this.overlay.innerHTML=`<section class="panel container-panel inventory-classic villager-panel"><div class="villager-offers-pane"><div class="classic-mc-title">Trocas</div><div class="villager-offer-list">${profile.trades.map((t,idx)=>{const ok=canAffordTrade(inv,t);return`<button class="villager-offer-btn ${idx===this.selectedTradeIndex?'active':''} ${ok?'':'locked'}" data-trade-select="${idx}" data-trade-id="${t.id}">${offerIcon(t.costItem,t.costCount)}<span class="villager-offer-arrow">${PIXEL_ARROW_SVG}</span>${offerIcon(t.resultItem,t.resultCount)}</button>`;}).join('')}</div></div><div class="villager-main-pane"><div class="classic-mc-title">${h(profile.profession)}</div><div class="villager-trade-stage"><div class="slot" title="${selected?h(itemInfo(selected.costItem).name):''}">${selected?this.stackHTML({id:selected.costItem,count:selected.costCount}):''}</div><span class="craft-arrow">${PIXEL_ARROW_SVG}</span><div class="workbench-result-box"><button class="slot craft-result" data-action="execute-trade" data-trade-id="${selected?.id??''}" title="${selected?h(itemInfo(selected.resultItem).name):''}" ${affordable?'':'disabled'}>${selected?this.stackHTML({id:selected.resultItem,count:selected.resultCount}):''}</button></div></div><div class="classic-mc-subtitle">Inventário</div><div class="inventory-grid classic-grid bag-grid" aria-label="Inventário">${inv.slots.slice(9).map((s,i)=>slot(s,9+i)).join('')}</div><div class="inventory-grid classic-grid hotbar-inventory-grid" aria-label="Barra rápida">${inv.slots.slice(0,9).map((s,i)=>slot(s,i)).join('')}</div></div></section>`;
    this.renderCursor();
  }
  private renderInventory():void{
    const inv=this.inventory!;
    const slots=(start:number,end:number)=>Array.from({length:end-start},(_,j)=>{const i=start+j;return`<button class="slot" data-slot="${i}" title="${inv.slots[i]?h(itemInfo(inv.slots[i]!.id).name):''}">${this.stackHTML(inv.slots[i])}</button>`;}).join('');
    const match=matchRecipe(inv.crafting),result=match?{id:match.recipe.output.item,count:match.recipe.output.amount}:null;
    const armor=['Capacete','Peitoral','Calças','Botas'];
    const layout=inventoryLayoutFor(inv.creative,this.craftingSize);
    if(layout==='creative'){
      const creativeTabHTML=(id:string,name:string,index:number)=>{
        const icon=id==='all'
          ?`<img class="creative-tab-texture" src="${CREATIVE_SEARCH_ICON}" alt="" draggable="false"/>`
          :CREATIVE_TAB_TEXTURES[id]
            ?`<img class="creative-tab-texture" src="${CREATIVE_TAB_TEXTURES[id]}" alt="" draggable="false"/>`
            :itemIconHTML(CREATIVE_TAB_ICONS[id]??B.grass);
        const normal=`${CREATIVE_GUI_SPRITES}tab_top_unselected_${index}.png`;
        const selected=`${CREATIVE_GUI_SPRITES}tab_top_selected_${index}.png`;
        return`<button class="creative-mc-tab ${this.paletteCategory===id?'active':''}" data-palette-category="${id}" aria-label="${h(name)}" aria-pressed="${this.paletteCategory===id}" title="${h(name)}" style='--tab-normal:url("${normal}");--tab-active:url("${selected}")'>${icon}</button>`;
      };
      const topTabs=`<nav class="creative-mc-top-tabs" aria-label="Categorias">${CREATIVE_GROUPS.map((group,index)=>creativeTabHTML(group.id,group.name,index+1)).join('')}</nav>`;
      const selectedSearch=this.paletteCategory==='all';
      const activeTabName=selectedSearch?'Buscar':CREATIVE_GROUPS.find(group=>group.id===this.paletteCategory)?.name??'Buscar';
      const panelTexture=selectedSearch?'tab_item_search.png':'tab_items.png';
      this.overlay.innerHTML=`<div class="creative-tabbed-shell">${topTabs}<section class="panel inventory-panel inventory-classic creative-inventory ${selectedSearch?'creative-search-panel':'creative-category-panel'}" style='--creative-background:url("${CREATIVE_GUI_BASE}${panelTexture}");--creative-scroller:url("${CREATIVE_GUI_SPRITES}scroller.png")'><div class="creative-header-row"><div class="classic-mc-title">${h(activeTabName)}</div><input class="creative-search-input" data-search="palette" aria-label="Buscar em todo o catálogo" placeholder="Buscar itens..." value="${h(this.paletteFilter)}" ${selectedSearch?'':'hidden'}/></div><div class="creative-scroll-groove" role="scrollbar" aria-label="Rolagem do catálogo" aria-orientation="vertical" aria-controls="creative-grid-scroll" aria-valuemin="0" aria-valuemax="100" aria-valuenow="0" tabindex="0"><i class="creative-scroll-thumb"></i></div>${this.paletteHTML()}<div class="inventory-grid classic-grid hotbar-inventory-grid creative-hotbar-grid" aria-label="Barra rápida">${slots(0,9)}</div></section></div>`;
    }else if(layout==='workbench'){
      const craftIndices=[0,1,2,3,4,5,6,7,8];
      this.overlay.innerHTML=`<section class="panel inventory-panel inventory-classic survival-inventory workbench-inventory ${inv.creative?'creative-workbench':''}" data-crafting-size="3"><div class="workbench-upper"><div class="workbench-title-row"><div class="classic-mc-title">Bancada de trabalho</div>${this.recipeBookToggleHTML()}</div><div class="workbench-row"><div class="craft-inputs craft-3">${craftIndices.map(i=>`<button class="slot" data-slot="${37+i}" title="${inv.crafting[i]?h(itemInfo(inv.crafting[i]!.id).name):''}">${this.stackHTML(inv.crafting[i])}</button>`).join('')}</div><span class="craft-arrow">${PIXEL_ARROW_SVG}</span><div class="workbench-result-box"><button class="slot craft-result" data-action="craft-result" title="${result?h(itemInfo(result.id).name):''}" ${result?'':'disabled'}>${this.stackHTML(result)}</button></div></div>${this.recipeBookPanelHTML()}</div><div class="classic-mc-subtitle">Inventário</div><div class="inventory-grid classic-grid bag-grid" aria-label="Inventário principal">${slots(9,36)}</div><div class="inventory-grid classic-grid hotbar-inventory-grid" aria-label="Barra rápida">${slots(0,9)}</div></section>`;
    }else{
      const craftIndices=[0,1,3,4];
      this.overlay.innerHTML=`<section class="panel inventory-panel inventory-classic survival-inventory"><div class="survival-inventory-upper"><div class="equipment-classic"><div class="armor-column">${armor.map((label,i)=>`<button class="slot armor-slot" data-slot="${46+i}" aria-label="${label}" title="${inv.armor[i]?h(itemInfo(inv.armor[i]!.id).name):label}">${this.stackHTML(inv.armor[i],undefined,ARMOR_SILHOUETTES[i])}</button>`).join('')}</div><div class="avatar-preview-host"></div><div class="offhand-classic"><button class="slot" data-slot="36" title="${inv.offhand?h(itemInfo(inv.offhand.id).name):''}">${this.stackHTML(inv.offhand,undefined,SHIELD_SILHOUETTE)}</button></div></div><div class="crafting-classic"><div class="classic-mc-title">Fabricação</div><div class="crafting-area"><div class="craft-inputs craft-2">${craftIndices.map(i=>`<button class="slot" data-slot="${37+i}" title="${inv.crafting[i]?h(itemInfo(inv.crafting[i]!.id).name):''}">${this.stackHTML(inv.crafting[i])}</button>`).join('')}</div><span class="craft-arrow">${PIXEL_ARROW_SVG}</span><button class="slot craft-result" data-action="craft-result" title="${result?h(itemInfo(result.id).name):''}" ${result?'':'disabled'}>${this.stackHTML(result)}</button></div></div></div><div class="inventory-grid classic-grid bag-grid" aria-label="Inventário principal">${slots(9,36)}</div><div class="inventory-grid classic-grid hotbar-inventory-grid" aria-label="Barra rápida">${slots(0,9)}</div></section>`;
      this.avatarPreview.syncArmor(inv.armor);
      const host=this.overlay.querySelector<HTMLElement>('.avatar-preview-host');if(host)this.avatarPreview.mount(host,this.player?.crouching??false);
    }
    this.syncCreativeScrollbar();
    this.renderCursor();this.hudRevision=-1;this.renderHUD();
  }
  private recipeBookToggleHTML():string{
    return`<button type="button" class="recipe-book-toggle${this.recipeBookOpen?' active':''}" data-action="recipe-book" aria-label="Livro de receitas" title="Livro de receitas" aria-expanded="${this.recipeBookOpen}"><span aria-hidden="true"></span></button>`;
  }
  private recipeBookPanelHTML():string{
    return`<div class="recipe-book${this.recipeBookOpen?'':' recipe-book-hidden'}" aria-label="Livro de receitas">${this.recipesHTML()}</div>`;
  }
  private recipesHTML():string{
    const filter=this.recipeFilter.toLocaleLowerCase('pt-BR');
    const recipes=RECIPES.filter(r=>recipeFitsGrid(r,this.craftingSize)&&(itemInfo(r.output.item).name.toLocaleLowerCase('pt-BR').includes(filter)||r.name.toLocaleLowerCase('pt-BR').includes(filter)));
    return`<div class="recipe-list">${recipes.map(r=>{const available=canCraft(this.inventory!,r),ingredients=r.ingredients.map(i=>`${itemInfo(i.item).name} ×${i.amount}`).join(' · ');return`<button class="recipe ${available?'available':''}" data-recipe="${r.key}" ${available?'':'disabled'}>${itemIconHTML(r.output.item)}<span><strong>${h(itemInfo(r.output.item).name)} <em>×${r.output.amount}</em></strong><small>${h(ingredients)}</small></span></button>`;}).join('')}</div>`;
  }
  private paletteHTML():string{
    const items=creativePaletteItems(this.paletteCategory,this.paletteFilter);
    const rows=creativePaletteRows(items);
    const emptyMessage=this.paletteCategory==='all'&&!this.paletteFilter.trim()
      ?'<strong>Buscar itens</strong><span>Digite para filtrar blocos e materiais de todas as categorias.</span>'
      :'<strong>Nenhum item encontrado</strong><span>Tente outro nome ou parte do nome.</span>';
    const content=items.length
      ?`<div class="palette-grid">${rows.map(row=>`<div class="creative-palette-row">${row.map(item=>item?`<button class="slot" data-creative="${item.id}" title="${h(item.name)}">${itemIconHTML(item.id)}</button>`:'<span class="slot" aria-hidden="true"></span>').join('')}</div>`).join('')}</div>`
      :`<div class="creative-empty-message" role="status">${emptyMessage}</div>`;
    return`<div id="creative-grid-scroll" class="creative-grid-scroll" tabindex="0" aria-label="Catálogo de blocos e itens">${content}</div>`;
  }
  refreshTextureIcons():void{this.hudRevision=-1;if(this.player)this.renderHUD();if(this.screen==='inventory')this.refreshInventory();}
  refreshInventory():void{
    if(this.screen==='container'){this.renderContainer();return;}
    if(this.screen==='trading'){this.renderTrading();return;}
    if(this.screen!=='inventory')return;
    const scroll=this.overlay.querySelector('.recipe-list, .creative-grid-scroll')?.scrollTop??0,focused=this.navigation.current();
    const identity=focused?['data-slot','data-recipe','data-creative','data-inventory-operation','data-action'].find(a=>focused.hasAttribute(a)):undefined;
    const value=identity?focused!.getAttribute(identity):null;
    this.renderInventory();const list=this.overlay.querySelector<HTMLElement>('.recipe-list, .creative-grid-scroll');if(list)list.scrollTop=scroll;
    this.syncCreativeScrollbar();
    if(identity&&value!==null)this.overlay.querySelector<HTMLElement>(`[${identity}="${CSS.escape(value)}"]`)?.focus({preventScroll:true});
  }
  private renderCursor():void{const element=this.root.querySelector<HTMLElement>('#cursor-stack')!;element.hidden=!this.inventory?.cursor;element.innerHTML=this.inventory?.cursor?this.stackHTML(this.inventory.cursor):'';}
  private hotbarHTML(preview=false):string{
    const inv=this.inventory,player=this.player,armorPts=inv?.armorPoints?.()??0;
    const status=player?.mode==='spectator'?'<span class="creative-label">ESPECTADOR · VOO LIVRE</span>':inv?.creative?'<span class="creative-label">CRIATIVO · MATERIAIS ILIMITADOS</span>':`<div id="armor-bar" ${armorPts<=0?'hidden':''}>${armorMeterHTML(armorPts)}</div><div class="survival-row">${meterHTML('health',player?.health??20)}${meterHTML('hunger',player?.hunger??20)}</div><div id="breath-bar" ${!player||player.breath>=20?'hidden':''}>${meterHTML('breath',player?.breath??20)}</div>`;
    return`<div class="${preview?'layout-hotbar-preview':'bottom-hud'}${armorPts>0&&!inv?.creative&&player?.mode!=='spectator'?' has-armor':''}">${!preview?`<div class="selected-name">${inv?.current?h(itemInfo(inv.current.id).name):''}</div>`:''}${status}<div class="hotbar" aria-label="Barra de itens">${Array.from({length:9},(_,i)=>`<button class="slot ${i===(inv?.selected??0)?'selected':''}" ${preview?'tabindex="-1"':`data-hotbar="${i}"`} title="${inv?.slots[i]?h(itemInfo(inv.slots[i]!.id).name):''}">${this.stackHTML(inv?.slots[i]??null,i)}</button>`).join('')}</div>${inv?.offhand?`<div class="hud-offhand"><div class="slot" title="${h(itemInfo(inv.offhand.id).name)}">${this.stackHTML(inv.offhand)}</div></div>`:''}</div>`;
  }
  private renderHUD():void{
    const inv=this.inventory;if(!inv||!this.player)return;
    if(inv.revision===this.hudRevision)return;this.hudRevision=inv.revision;
    this.hud.innerHTML=`<div class="hud-location"><span class="location-mark">F</span><span><strong>${h(this.meta?.name??'Fronteira')}</strong><small id="biome-name">Explorando</small><small id="coordinates" class="hud-coordinates" ${this.settings.showCoordinates?'':'hidden'}>XYZ 0 / 0 / 0</small></span></div><div class="hud-clock"><span id="clock-label">08:30 · Dia 1</span><small id="save-label">Progresso local</small></div><div id="crosshair"></div><div class="target-info"><span id="target-name"></span><div id="mining-track" hidden><i></i></div></div>${this.hotbarHTML()}<div class="hud-corner left"><kbd>E</kbd> Mochila <span>·</span> <kbd>H</kbd> Guia</div><div class="hud-corner right"><kbd>F3</kbd> Diagnóstico</div><div id="first-hint"><strong>Seu primeiro abrigo começa aqui.</strong><span>Segure o clique esquerdo para coletar. Clique direito para construir.</span></div>`;
    const corner=this.hud.querySelector<HTMLElement>('.hud-corner.left')!;
    corner.innerHTML=`<kbd>${h(this.bindingLabel('inventory'))}</kbd> Mochila <span>·</span> <kbd>${h(this.bindingLabel('help'))}</kbd> Guia`;
    this.hud.querySelector<HTMLElement>('.hud-corner.right')!.innerHTML=`<kbd>${h(this.bindingLabel('debug'))}</kbd> Diagnóstico`;
    const hint=this.hud.querySelector<HTMLElement>('#first-hint span')!;
    hint.textContent=this.device==='touch'?'Arraste o cenário para olhar. Segure Minerar para coletar e Construir para colocar.':
      `Segure ${this.bindingLabel('mine')} para coletar. Use ${this.bindingLabel('place')} para construir.`;
  }
  updateHUD(biome:string,time:number,hitName:string,mining:number,seconds:number):void{
    this.renderHUD();if(this.hud.hidden||!this.player)return;
    this.setText('biome-name',biome);
    const coordinates=this.hud.querySelector<HTMLElement>('#coordinates');if(coordinates){coordinates.hidden=!this.settings.showCoordinates;if(this.settings.showCoordinates)coordinates.textContent=`XYZ ${Math.floor(this.player.position.x)} / ${Math.floor(this.player.position.y)} / ${Math.floor(this.player.position.z)}`;}
    const hour=Math.floor(time*24)%24,minute=Math.floor(time*24*60)%60;this.setText('clock-label',`${String(hour).padStart(2,'0')}:${String(minute).padStart(2,'0')} · Dia ${Math.floor(seconds/1200)+1}`);
    this.setText('target-name',this.screen==='playing'?hitName:'');
    const track=this.root.querySelector<HTMLElement>('#mining-track');if(track){track.hidden=mining<=0;(track.firstElementChild as HTMLElement).style.width=`${Math.min(1,mining)*100}%`;}
    updateMeter(this.hud,'health',this.player.health);updateMeter(this.hud,'hunger',this.player.hunger);updateMeter(this.hud,'breath',this.player.breath);
    const armorPts=this.inventory?.armorPoints?.()??0;
    updateArmorMeter(this.hud,armorPts);
    const armorBar=this.hud.querySelector<HTMLElement>('#armor-bar');if(armorBar)armorBar.hidden=armorPts<=0;
    const breath=this.hud.querySelector<HTMLElement>('#breath-bar');if(breath)breath.hidden=this.player.breath>=20;
    const hint=this.root.querySelector<HTMLElement>('#first-hint');if(hint)hint.hidden=!this.settings.showHints||seconds>16||this.screen!=='playing';
  }
  setText(id:string,value:string):void{const element=this.root.querySelector(`#${id}`);if(element&&element.textContent!==value)element.textContent=value;}
  progress(value:number,title:string,detail:string):void{this.setText('load-title',title);this.setText('load-detail',detail);this.setText('load-percent',`${Math.round(value*100)}%`);const bar=this.root.querySelector<HTMLElement>('#load-progress');if(bar)bar.style.width=`${value*100}%`;}
  toast(message:string):void{this.toastEl.textContent=message;this.toastEl.classList.add('visible');if(this.toastTimer)clearTimeout(this.toastTimer);this.toastTimer=setTimeout(()=>this.toastEl.classList.remove('visible'),3000);}
  damage():void{const el=this.root.querySelector<HTMLElement>('#damage-flash')!;el.classList.remove('hit');void el.offsetWidth;el.classList.add('hit');}
  debug(text:string,visible:boolean):void{const element=this.root.querySelector<HTMLElement>('#debug')!;element.hidden=!visible;if(visible)element.textContent=text;}
  private handleClick(event:MouseEvent):void{
    const pointerDownScreen=this.pointerDownScreen;this.pointerDownScreen=null;
    if(this.suppressClick){this.suppressClick=false;return;}
    const target=event.target as HTMLElement;
    if(target===this.overlay&&['inventory','container','trading'].includes(this.screen)){
      if(!shouldDismissInventoryOverlay(this.screen,pointerDownScreen))return;
      if(this.inventory?.cursor)this.handlers.dropCursor();
      else this.handlers.resume();
      return;
    }
    const tradeSelect=target.closest<HTMLElement>('[data-trade-select]');
    if(tradeSelect&&this.screen==='trading'){
      const idx=Number(tradeSelect.dataset.tradeSelect);
      if(this.selectedTradeIndex===idx&&tradeSelect.dataset.tradeId){
        this.handlers.trade?.(tradeSelect.dataset.tradeId);
      }else{
        this.selectedTradeIndex=idx;
        this.renderTrading();
      }
      return;
    }
    const category=target.closest<HTMLElement>('[data-palette-category]');if(category){this.paletteCategory=category.dataset.paletteCategory!;this.paletteFilter='';this.renderInventory();const list=this.overlay.querySelector<HTMLElement>('.creative-grid-scroll');if(list)list.scrollTop=0;if(this.paletteCategory==='all')this.overlay.querySelector<HTMLInputElement>('[data-search="palette"]')?.focus();this.syncCreativeScrollbar();return;}
    if(this.screen==='settings'&&this.settingsPanel.handleClick(target))return;
    const operation=target.closest<HTMLElement>('[data-inventory-operation]');if(operation){this.inventoryOperation=operation.dataset.inventoryOperation as typeof this.inventoryOperation;this.refreshInventory();return;}
    const slot=target.closest<HTMLElement>('[data-slot]');if(slot&&['inventory','container','trading'].includes(this.screen)){this.handlers.inventoryClick(Number(slot.dataset.slot),this.inventoryOperation==='split',event.shiftKey||this.inventoryOperation==='quick');return;}
    const hotbar=target.closest<HTMLElement>('[data-hotbar]');if(hotbar){this.handlers.select(Number(hotbar.dataset.hotbar));return;}
    const recipe=target.closest<HTMLElement>('[data-recipe]');if(recipe){this.handlers.craft(recipe.dataset.recipe!,event.shiftKey||this.manyCraft);return;}
    const creative=target.closest<HTMLElement>('[data-creative]');if(creative){this.handlers.creative(Number(creative.dataset.creative));return;}
    const button=target.closest<HTMLElement>('[data-action]');if(!button)return;
    const action=button.dataset.action;
    switch(action){
      case'multiplayer':this.handlers.multiplayer();break;
      case'create':this.show('create');break;case'worlds':this.show('worlds');break;
      case'load-world':this.handlers.play(button.dataset.id);break;
      case'delete-world':this.handlers.deleteWorld(button.dataset.id!);break;
      case'resume':this.handlers.resume();break;case'save':this.handlers.save();break;case'quit':this.handlers.quit();break;
      case'respawn':this.handlers.respawn();break;case'settings':this.handlers.openSettings();break;case'back':this.handlers.back();break;
      case'help':this.handlers.help();break;case'export':this.handlers.exportWorld();break;
      case'recipe-book':this.recipeBookOpen=!this.recipeBookOpen;this.renderInventory();break;
      case'craft-many':this.manyCraft=!this.manyCraft;this.refreshInventory();break;
      case'craft-result':this.handlers.craftResult(event.shiftKey||this.manyCraft);break;
      case'execute-trade':if(button.dataset.tradeId)this.handlers.trade?.(button.dataset.tradeId);break;
      case'toggle-hud':this.toggleHUD();this.render();break;
      case'tab-craft':this.tab='craft';this.renderInventory();break;case'tab-palette':this.tab='palette';this.renderInventory();break;
      case'drop-cursor':this.handlers.dropCursor();break;
    }
  }
  private handleInput(event:Event):void{
    const input=event.target as HTMLInputElement;
    if(this.screen==='settings'&&this.settingsPanel.handleInput(input))return;
    if(input.dataset.setting){const output=this.root.querySelector(`#value-${input.dataset.setting}`);if(output)output.textContent=input.value+(input.dataset.setting==='renderDistance'?' chunks':input.dataset.setting==='fov'?'°':'×');}
    if(input.dataset.search){
      const position=input.selectionStart,selector=input.dataset.search==='recipes'?'.recipe-list':'.creative-grid-scroll',scroll=this.overlay.querySelector<HTMLElement>(selector)?.scrollTop??0;
      if(input.dataset.search==='recipes')this.recipeFilter=input.value;else{this.paletteFilter=input.value;if(this.paletteFilter.trim())this.paletteCategory='all';}
      this.renderInventory();const next=this.overlay.querySelector<HTMLInputElement>(`[data-search="${input.dataset.search}"]`);next?.focus();next?.setSelectionRange(position,position);const list=this.overlay.querySelector<HTMLElement>(selector);if(list)list.scrollTop=scroll;this.syncCreativeScrollbar();
    }
  }
  navigate(action:NavigationAction):void{
    if(['boot','loading','playing','chat','error'].includes(this.screen))return;
    if(action==='uiBack'){
      if(['inventory','container','trading','pause'].includes(this.screen))this.handlers.resume();
      else if(this.screen==='settings'&&this.settingsPanel.backToMenu())return;
      else if(['settings','help','create','worlds','multiplayer'].includes(this.screen))this.handlers.back();
      return;
    }
    if(action==='uiPreviousTab'||action==='uiNextTab'){
      const direction=action==='uiNextTab'?1:-1;
      if(this.screen==='settings')this.settingsPanel.cycleTab(direction);
      if(this.screen==='inventory'&&this.inventory?.creative){const i=CREATIVE_GROUPS.findIndex(g=>g.id===this.paletteCategory);this.paletteCategory=CREATIVE_GROUPS[(i+direction+CREATIVE_GROUPS.length)%CREATIVE_GROUPS.length].id;this.renderInventory();}
      return;
    }
    if(action==='uiSplit'||action==='uiQuick'){
      const target=this.navigation.current(),slot=target?.closest<HTMLElement>('[data-slot]'),recipe=target?.closest<HTMLElement>('[data-recipe]');
      if(slot&&['inventory','container'].includes(this.screen))this.handlers.inventoryClick(Number(slot.dataset.slot),action==='uiSplit',action==='uiQuick');
      if(recipe&&action==='uiQuick')this.handlers.craft(recipe.dataset.recipe!,true);
      return;
    }
    if(action==='uiConfirm'){this.navigation.confirm();return;}
    const directions={uiUp:[0,-1],uiDown:[0,1],uiLeft:[-1,0],uiRight:[1,0]} as const;
    if(action in directions){const [x,y]=directions[action as keyof typeof directions];this.navigation.move(x,y);}
  }
}
