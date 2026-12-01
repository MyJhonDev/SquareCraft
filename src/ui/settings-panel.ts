import { normalizeSettings,type Settings } from '../persistence/settings';
import { BLOCKS,TEXTURES,textureURL } from '../blocks/registry';
import {
  ACTION_BY_ID,ACTION_GROUPS,CONTROL_ACTIONS,TOUCH_BUTTONS,assignKey,assignPad,defaultControls,
  keyLabel,padFamily,padLabel,type ControlAction,type TouchButton,
} from '../player/controls';
import type { CaptureResult } from '../player/input';
import type { PadStatus } from '../player/gamepad';
import { escapeHTML as h } from '../utils/math';
import audioCatalog from '../content/audio.json';
import { TouchLayoutEditor } from './touch-layout-editor';
import {
  DEFAULT_WATER_SETTINGS,
  WATER_PRESETS,
  WATER_SLIDERS,
  exportWaterConfigJSON,
  normalizeWaterSettings,
  type WaterPreset,
  type WaterSettings,
} from '../rendering/water-shader';
import { WaterPreview, isMobileWaterDevice, type PreviewCameraPreset } from './water-preview';

const TABS=[
  {id:'graphics',label:'Gráficos',detail:'Mundo e desempenho'},
  {id:'water',label:'Água',detail:'Ondas, refração, espuma e cor'},
  {id:'keyboard',label:'Teclado e mouse',detail:'Teclas e câmera'},
  {id:'gamepad',label:'Controle',detail:'Botões e analógicos'},
  {id:'touch',label:'Toque',detail:'HUD e gestos'},
  {id:'interface',label:'Jogabilidade',detail:'HUD e acessibilidade'},
  {id:'audio',label:'Áudio',detail:'Sete canais independentes'},
  {id:'skin',label:'Skin do Steve',detail:'Aplicar skin PNG ao personagem'},
  {id:'textures',label:'Texturas de bloco',detail:'Importar PNGs para blocos'},
] as const;
type Tab=typeof TABS[number]['id'];
interface TextureTarget{key:string;label:string;}
const TEXTURE_TARGETS:TextureTarget[]=(()=>{
  const targets=new Map<string,TextureTarget>();
  for(const block of BLOCKS)for(const[face,key]of Object.entries(block.textures)){
    if(typeof key!=='string')continue;
    const texture=TEXTURES[key];if(!texture||texture.array!=='16x16'||texture.frames.length!==0)continue;
    if(!targets.has(key))targets.set(key,{key,label:`${block.name} · ${face}`});
  }
  return[...targets.values()].sort((a,b)=>a.label.localeCompare(b.label,'pt-BR'));
})();
export interface SettingsPanelHandlers {
  apply:(settings:Settings)=>void;
  capture:(device:'keyboard'|'gamepad',axisOnly:boolean,callback:(result:CaptureResult)=>void)=>void;
  cancelCapture:()=>void;clearCapture:()=>void;
  hotbarPreview:()=>string;
  previewWater?:(water:WaterSettings)=>void;
  textureOverrideKeys?:()=>Iterable<string>;
  importTexture?:(key:string,file:File)=>Promise<void>;
  restoreTexture?:(key:string)=>Promise<void>;
  playerSkinApplied?:()=>boolean;
  importPlayerSkin?:(file:File)=>Promise<void>;
  restorePlayerSkin?:()=>Promise<void>;
}
export class SettingsPanel {
  draft=normalizeSettings({});tab:Tab='graphics';
  private page:'menu'|'detail'='menu';
  private active=false;private captureLabel='';private message='';
  private device='keyboard';
  private pad:PadStatus={id:'',mapping:'',axes:0,buttons:0,available:false};
  private editor?:TouchLayoutEditor;
  private waterPreview?:WaterPreview;
  private exportedWaterJSON='';
  private textureTarget=TEXTURE_TARGETS.some(target=>target.key==='stone')?'stone':TEXTURE_TARGETS[0]?.key??'';
  constructor(readonly root:HTMLElement,readonly handlers:SettingsPanelHandlers){}
  open(settings:Settings):void{this.active=true;this.page='menu';this.draft=normalizeSettings(settings);this.captureLabel='';this.message='';this.exportedWaterJSON='';}
  close():void{this.active=false;this.handlers.cancelCapture();this.editor?.dispose();this.editor=undefined;this.waterPreview?.dispose();this.waterPreview=undefined;}
  setDevice(device:string):void{
    if(this.device===device)return;
    const wasMobile=isMobileWaterDevice(this.device);
    this.device=device;
    const nowMobile=isMobileWaterDevice(this.device);
    if(this.active&&this.page==='detail'&&wasMobile!==nowMobile)this.render();
  }
  setPadStatus(status:PadStatus):void{
    this.pad=status;
    const element=this.root.querySelector<HTMLElement>('#controller-status');if(element)element.textContent=this.padDescription();
  }
  private padDescription():string {
    return this.pad.available?`${this.pad.id} · ${this.pad.buttons} botões · ${this.pad.axes} eixos${this.pad.mapping==='standard'?' · padrão reconhecido':' · mapeamento personalizado'}`:
      'Conecte por Bluetooth ou USB e pressione um botão para detectar.';
  }
  private card(title:string,description:string,body:string,extra=''):string {
    return`<section class="settings-card ${extra}"><header><h3>${title}</h3><p>${description}</p></header>${body}</section>`;
  }
  private slider(path:string,label:string,value:number,min:number,max:number,step:number,suffix=''):string {
    return`<label class="setting"><span>${label}<output data-value-for="${path}">${value}${suffix}</output></span><input type="range" data-option="${path}" data-suffix="${suffix}" min="${min}" max="${max}" step="${step}" value="${value}" aria-label="${label}"/></label>`;
  }
  private check(path:string,label:string,value:boolean,description=''):string {
    return`<div class="setting check-option"><span><span>${label}</span>${description?`<small>${description}</small>`:''}</span><button type="button" class="voxel-option toggle-option" data-toggle-option="${path}" aria-pressed="${value}">${value?'Sim':'Não'}</button></div>`;
  }
  private select(path:string,label:string,value:string|number,options:readonly(readonly[string|number,string])[]):string {
    const values=encodeURIComponent(JSON.stringify(options.map(([key])=>key))),current=options.find(([key])=>String(key)===String(value))?.[1]??String(value);
    return`<div class="setting cycle-setting"><span>${label}</span><button type="button" class="voxel-option cycle-option" data-cycle-option="${path}" data-cycle-values="${values}" aria-label="${label}: ${h(current)}">${h(current)}</button></div>`;
  }
  private bindings(device:'keyboard'|'gamepad',group:string):string {
    const family=padFamily(this.pad.id,this.draft.controls.gamepad.family);
    return`<div class="bindings-list">${CONTROL_ACTIONS.filter(a=>a.group===group).map(a=>{
      const keys=this.draft.controls.keyboard[a.id];
      const buttons=device==='keyboard'?Array.from({length:2},(_,i)=>`<button type="button" class="binding-button ${keys[i]?'':'unassigned'}" data-bind-device="keyboard" data-bind-action="${a.id}" data-bind-slot="${i}" aria-label="Alterar ${a.label}, tecla ${i+1}" ${this.captureLabel?'disabled':''}>${keys[i]?h(keyLabel(keys[i])):'＋'}</button>`).join(''):
        `<button type="button" class="binding-button ${this.draft.controls.gamepad.bindings[a.id]?'':'unassigned'}" data-bind-device="gamepad" data-bind-action="${a.id}" aria-label="Alterar ${a.label}" ${this.captureLabel?'disabled':''}>${h(padLabel(this.draft.controls.gamepad.bindings[a.id],family))}</button>`;
      return`<div class="binding-row"><span>${a.label}</span><div class="binding-buttons">${buttons}<button type="button" class="binding-clear" data-clear-binding="${a.id}" data-clear-device="${device}" aria-label="Limpar ${a.label}" title="Remover atribuição" ${this.captureLabel?'disabled':''}>×</button></div></div>`;
    }).join('')}</div>`;
  }
  render():void {
    if(this.editor)return;
    if(this.page==='menu'){
      this.waterPreview?.unmount();
      this.root.innerHTML=`<section class="panel settings-panel settings-organized settings-home" aria-label="Configurações"><div class="settings-home-title"><span>OPÇÕES</span><h2>Configurações</h2></div><div class="settings-category-grid">${TABS.map(t=>`<button type="button" data-settings-tab="${t.id}"><strong>${t.label}</strong><small>${t.detail}</small></button>`).join('')}</div><div class="panel-footer settings-footer settings-home-footer"><button type="button" data-action="back" class="voxel-footer primary">Concluído</button></div></section>`;return;
    }
    const isWater=this.tab==='water';
    const showPreview=isWater&&!isMobileWaterDevice(this.device);
    if(!showPreview)this.waterPreview?.unmount();
    const body=this.tab==='graphics'?this.graphics():isWater?this.water(showPreview):this.tab==='keyboard'?this.keyboard():this.tab==='gamepad'?this.gamepad():this.tab==='touch'?this.touch():this.tab==='audio'?this.audio():this.tab==='skin'?this.skin():this.tab==='textures'?this.textures():this.interface();
    const current=TABS.find(t=>t.id===this.tab)!;
    const gridClass=isWater?(showPreview?'settings-water-layout':'settings-card-grid settings-water-mobile'):'settings-card-grid';
    this.root.innerHTML=`<section class="panel settings-panel settings-organized settings-detail ${showPreview?'settings-water-mode':''}" aria-label="Configurações"><div class="settings-detail-title"><span>CONFIGURAÇÕES</span><h2>${current.label}</h2><p>${current.detail}</p></div><div class="settings-body"><div class="settings-feedback ${this.captureLabel?'capturing':''}" role="status">${this.captureLabel?`<span>${h(this.captureLabel)}</span><div><button type="button" data-action="capture-clear" data-capture-clear>Apagar</button><button type="button" data-action="capture-cancel" data-capture-cancel>Cancelar · Esc</button></div>`:`<span>${h(this.message||'Clique nas opções para trocar os valores.')}</span>`}</div><div id="settings-content" class="${gridClass}" role="tabpanel" aria-label="${current.label}">${body}</div></div><div class="panel-footer settings-footer"><button type="button" data-action="settings-home" class="voxel-footer" ${this.captureLabel?'disabled':''}>Configurações</button><button type="button" data-action="reset-settings-tab" class="voxel-footer" ${this.captureLabel?'disabled':''}>Restaurar</button><button type="button" data-action="apply-settings" class="voxel-footer primary" ${this.captureLabel?'disabled':''}>Concluído</button></div></section>`;
    if(showPreview){
      const stage=this.root.querySelector<HTMLElement>('#water-preview-stage');
      const fpsEl=this.root.querySelector<HTMLElement>('#water-preview-fps');
      if(stage){
        if(!this.waterPreview)this.waterPreview=new WaterPreview();
        this.waterPreview.mount(stage,this.draft.water,fpsEl);
      }
    }
  }
  private waterSliderHTML(key:Exclude<keyof WaterSettings,'preset'|'deepColor'>):string{
    const spec=WATER_SLIDERS.find(s=>s.key===key)!;
    const val=this.draft.water[key] as number;
    const digits=spec.step<1?2:0;
    const path=`water.${key}`;
    return`<label class="setting water-setting"><span>${spec.label}<output data-value-for="${path}">${val.toFixed(digits)}</output></span><input type="range" data-option="${path}" data-digits="${digits}" min="${spec.min}" max="${spec.max}" step="${spec.step}" value="${val}" aria-label="${spec.label}"/></label>`;
  }
  private water(showPreview:boolean):string{
    const w=this.draft.water;
    const presetLabels:readonly(readonly[Exclude<WaterPreset,'custom'>,string])[]=[
      ['normal','Normal'],
      ['calma','Calma'],
      ['forte','Forte'],
      ['tempestade','Tempestade'],
    ];
    const presetsCard=this.card('Presets','Perfis prontos para trocar o comportamento completo das ondas e da espuma.',
      `<div class="water-pill-group">${presetLabels.map(([id,label])=>`<button type="button" class="voxel-option water-pill ${w.preset===id?'active':''}" data-water-preset="${id}">${label}</button>`).join('')}</div>`);
    const wavesCard=this.card('Ondas e movimento','Geometria iterada das cristas, frequência e propagação das ondas.',
      WATER_SLIDERS.filter(s=>s.group==='waves').map(s=>this.waterSliderHTML(s.key)).join(''));
    const detailCard=this.card('Detalhe, espuma e refração','Oitavas por pixel/malha, espuma na margem/cristas, cáusticas no fundo e refração.',
      WATER_SLIDERS.filter(s=>s.group==='detail').map(s=>this.waterSliderHTML(s.key)).join(''));
    const opticsCard=this.card('Cor, absorção e sol','Absorção óptica RGB por profundidade, cor profunda e elevação do reflexo solar.',
      WATER_SLIDERS.filter(s=>s.group==='optics').map(s=>this.waterSliderHTML(s.key)).join('')+
      `<label class="setting water-color-setting"><span>Cor do fundo<output data-value-for="water.deepColor">${h(w.deepColor)}</output></span><input type="color" data-option="water.deepColor" value="${h(w.deepColor)}" aria-label="Cor do fundo"/></label>`);
    const exportCard=this.card('Exportar','Copie os parâmetros atuais em JSON.',
      `<div class="water-pill-group"><button type="button" class="voxel-option water-pill" data-action="copy-water-config">Copiar config</button></div>`+
      `<textarea id="water-export-json" class="water-export-textarea" readonly ${this.exportedWaterJSON?'':'hidden'} aria-label="Configuração da água em JSON">${h(this.exportedWaterJSON)}</textarea>`);

    if(!showPreview){
      return presetsCard+wavesCard+detailCard+opticsCard+exportCard;
    }

    const autoOn=this.waterPreview?this.waterPreview.autoRotate:true;
    const wireOn=this.waterPreview?this.waterPreview.wireframe:false;
    const centerPreview=`<section class="water-preview-column" aria-label="Preview 3D da água">`+
      `<div class="water-preview-frame">`+
        `<div class="water-preview-topbar"><span>PREVIEW 3D AO VIVO</span><span id="water-preview-fps">-- fps</span></div>`+
        `<div id="water-preview-stage" class="water-preview-stage"></div>`+
        `<div class="water-preview-hint">arraste para girar · scroll para zoom</div>`+
      `</div>`+
      `<div class="settings-card water-camera-card"><header><h3>Câmera e vista</h3><p>Inspecione a água de diferentes ângulos em tempo real.</p></header>`+
        `<div class="water-pill-group">`+
          `<button type="button" class="voxel-option water-pill" data-water-cam="padrao">Padrão</button>`+
          `<button type="button" class="voxel-option water-pill" data-water-cam="rasante">Rasante</button>`+
          `<button type="button" class="voxel-option water-pill" data-water-cam="alta">Alta</button>`+
          `<button type="button" class="voxel-option water-pill ${autoOn?'active':''}" data-water-cam="auto">Girar sozinho</button>`+
          `<button type="button" class="voxel-option water-pill ${wireOn?'active':''}" data-water-cam="wireframe">Malha</button>`+
        `</div>`+
      `</div>`+
    `</section>`;

    return`<div class="water-controls-col">${presetsCard}${wavesCard}</div>${centerPreview}<div class="water-controls-col">${detailCard}${opticsCard}${exportCard}</div>`;
  }
  private syncWaterInputsInPlace():void{
    const w=this.draft.water;
    for(const spec of WATER_SLIDERS){
      const path=`water.${spec.key}`;
      const digits=spec.step<1?2:0;
      const val=w[spec.key] as number;
      const inp=this.root.querySelector<HTMLInputElement>(`input[data-option="${path}"]`);
      if(inp)inp.value=String(val);
      const out=this.root.querySelector<HTMLOutputElement>(`[data-value-for="${path}"]`);
      if(out)out.textContent=val.toFixed(digits);
    }
    const colorInp=this.root.querySelector<HTMLInputElement>('input[data-option="water.deepColor"]');
    if(colorInp)colorInp.value=w.deepColor;
    const colorOut=this.root.querySelector<HTMLOutputElement>('[data-value-for="water.deepColor"]');
    if(colorOut)colorOut.textContent=w.deepColor;
    for(const btn of this.root.querySelectorAll<HTMLElement>('[data-water-preset]')){
      btn.classList.toggle('active',btn.dataset.waterPreset===w.preset);
    }
    this.waterPreview?.sync(w);
    this.handlers.previewWater?.(w);
  }
  private graphics():string {
    const s=this.draft,mobile=isMobileWaterDevice(this.device),distanceMax=mobile?8:64,scaleMax=mobile?1.5:2;
    const fpsOptions=mobile?[[30,'30 FPS'],[60,'60 FPS']]as const:[[0,'Sem limite'],[30,'30 FPS'],[60,'60 FPS'],[120,'120 FPS']]as const;
    const fpsValue=mobile?(s.fpsLimit===30?30:60):s.fpsLimit;
    const distanceNote=mobile
      ?'No celular, a distância efetiva é limitada a 8 chunks para evitar excesso de memória e travamentos.'
      :'A distância é carregada em anéis. Valores acima de 16 chunks exigem bastante memória e são indicados para hardware forte.';
    const fluencyNote=mobile
      ?'No celular, resolução, sombras, partículas e FPS recebem limites de segurança mesmo se os valores salvos forem maiores.'
      :'Escolha o equilíbrio para o seu dispositivo.';
    return this.card('Horizonte',distanceNote,
      this.slider('renderDistance','Distância de visão',Math.min(s.renderDistance,distanceMax),3,distanceMax,1,' chunks')+
      this.select('quality','Qualidade gráfica',s.quality,[['low','Leve'],['medium','Equilibrada'],['high','Detalhada'],['ultra','Realista']])+
      this.check('shadows','Sombras do sol',s.shadows)+
      this.check('smoothLighting','Iluminação suave',s.smoothLighting))+
    this.card('Imagem e fluidez',fluencyNote,
      this.slider('renderScale','Resolução de render',Math.min(s.renderScale,scaleMax),.5,scaleMax,.05,'×')+
      this.slider('fov','Campo de visão',s.fov,55,105,1,'°')+
      this.select('fpsLimit','Limite de quadros',fpsValue,fpsOptions)+
      this.select('particles','Partículas',s.particles,[['all','Todas'],['reduced','Reduzidas'],['off','Desativadas']]));
  }
  private skin():string{
    const custom=this.handlers.playerSkinApplied?.()??false;
    return this.card('Skin PNG do Steve','Use uma skin do Minecraft no modelo 3D do personagem.',
      `<div class="player-skin-status"><strong>${custom?'Skin personalizada ativa':'Skin original ativa'}</strong><span>Steve clássico · braços largos · UV compatível com Minecraft</span></div>`+
      '<label class="texture-setting"><span>Arquivo de skin PNG · 64 × 64</span><input type="file" data-player-skin-file accept="image/png,.png" aria-label="Importar skin PNG do Steve"/></label>'+
      `<button type="button" data-action="restore-player-skin" class="button-secondary" ${custom?'':'disabled'}>Restaurar skin original do Steve</button>`+
      '<p class="settings-note">Aceita PNGs de skin clássica do Steve com exatamente 64 × 64 pixels e até 1 MB. A skin é aplicada ao modelo em terceira pessoa, ao braço em primeira pessoa e à prévia na mochila, e fica salva neste dispositivo — separada dos mundos. O modelo é Steve de braços largos; skins slim podem não encaixar. Selecione um PNG local: não há busca automática nem login do NameMC.</p>');
  }
  private textures():string{
    const target=TEXTURE_TARGETS.find(item=>item.key===this.textureTarget)??TEXTURE_TARGETS[0];
    if(!target)return this.card('Texturas','Nenhuma textura de bloco compatível foi encontrada.','<p class="settings-note">O pacote de texturas não está disponível.</p>');
    this.textureTarget=target.key;
    const custom=new Set(this.handlers.textureOverrideKeys?.()??[]).has(target.key);
    const options=TEXTURE_TARGETS.map(item=>`<option value="${h(item.key)}" ${item.key===target.key?'selected':''}>${h(item.label)} · ${h(item.key)}</option>`).join('');
    return this.card('Textura de bloco em PNG','Importe uma textura quadrada. O PNG é reduzido com vizinho mais próximo para preservar o estilo pixelado.',
      `<label class="texture-setting"><span>Bloco e face</span><select data-texture-target aria-label="Escolher textura">${options}</select></label>`+
      `<label class="texture-setting"><span>Arquivo PNG</span><input type="file" data-texture-file accept="image/png,.png" aria-label="Importar textura PNG"/></label>`+
      `<div class="texture-preview-card"><img src="${h(textureURL(target.key))}" alt="Prévia da textura ${h(target.key)}"/><div><strong>${custom?'Textura personalizada':'Textura original'}</strong><small>${h(target.key)} · 16 × 16 no jogo</small></div></div>`+
      `<button type="button" data-action="restore-texture" class="button-secondary" ${custom?'':'disabled'}>Restaurar textura original</button>`+
      '<p class="settings-note">Aceita PNGs quadrados de 8 a 512 px e até 1 MB. Arquivos são guardados em um IndexedDB separado dos mundos. Use texturas do Minecraft obtidas de uma cópia autorizada do jogo; não há download automático.</p>')+
      this.card('Fontes e compatibilidade','Os blocos já usam as imagens originais incluídas no pacote.',
        '<p class="settings-note">Não encontramos documentação oficial de API pública do NameMC adequada para esta integração. Por isso, não dependemos de scraping: importe um PNG local compatível ou use os assets locais do Minecraft.</p>');
  }
  private audio():string{return Object.keys(audioCatalog.events).length?
    this.card('Mixagem','Cada família usa seu próprio canal e respeita o volume principal.',
      this.slider('volume','Master',this.draft.volume,0,1,.05)+
      this.slider('musicVolume','Música',this.draft.musicVolume,0,1,.05)+
      this.slider('ambientVolume','Ambiente',this.draft.ambientVolume,0,1,.05)+
      this.slider('weatherVolume','Clima',this.draft.weatherVolume,0,1,.05))+
    this.card('Ações','Ajuste mundo, jogador e interface sem desligar as outras camadas.',
      this.slider('blocksVolume','Blocos',this.draft.blocksVolume,0,1,.05)+
      this.slider('playerVolume','Jogador',this.draft.playerVolume,0,1,.05)+
      this.slider('uiVolume','Interface',this.draft.uiVolume,0,1,.05))+
    this.card('Áudio espacial','Sons do mundo usam distância, direção e oclusão por paredes.',
      '<p class="settings-note">Água, lava, fogo, portais e fornalhas são agrupados por região. Interiores abafam chuva e fontes atrás de paredes.</p>'):
    this.card('Som da expedição','O pacote atual não contém áudio.',['Master','Música','Ambiente','Clima','Blocos','Jogador','Interface'].map(label=>`<label class="setting muted"><span>${label}<output>Indisponível</output></span><input type="range" min="0" max="100" value="0" disabled aria-label="${label} indisponível"/></label>`).join(''));}
  private keyboard():string {
    const s=this.draft;
    return this.card('Câmera','O mouse e os outros dispositivos têm sensibilidades independentes.',
      this.slider('sensitivity','Sensibilidade do mouse',s.sensitivity,.2,3,.1,'×')+
      this.check('controls.invertMouseY','Inverter eixo vertical',s.controls.invertMouseY))+
      this.card('Remapear teclas','Clique numa atribuição e pressione a tecla, botão do mouse ou scroll.',
        '<p class="settings-note">Duas alternativas por ação. Esc cancela a captura; Backspace apaga. Conflitos no mesmo contexto são removidos automaticamente.</p>')+
      ACTION_GROUPS.map(g=>this.card(g.label,g.id==='navigation'?'Funcionam quando um menu está aberto.':'Escolha as teclas que ficam confortáveis para você.',this.bindings('keyboard',g.id))).join('');
  }
  private gamepad():string {
    const g=this.draft.controls.gamepad,family=padFamily(this.pad.id,g.family);
    const look=(key:'lookX'|'lookY',label:string)=>`<div class="binding-row"><span>${label}</span><button type="button" class="binding-button" data-look-axis="${key}" ${this.captureLabel?'disabled':''}>Eixo ${g[key].index} ${g[key].direction>0?'+':'−'}</button></div>`;
    return this.card('Seu controle','PS4, PS5, Xbox e controles expostos pelo navegador.',
      `<p id="controller-status" class="controller-status">${h(this.padDescription())}</p>`+
      this.check('controls.gamepad.enabled','Ativar controle',g.enabled)+
      this.select('controls.gamepad.family','Nomes dos botões',g.family,[['auto','Detectar automaticamente'],['playstation','PlayStation'],['xbox','Xbox'],['generic','Numeração genérica']]))+
    this.card('Olhar e precisão','Ajustes separados para mover e olhar.',
      this.slider('controls.gamepad.sensitivity','Velocidade da câmera',g.sensitivity,.2,3,.1,'×')+
      this.slider('controls.gamepad.deadzone','Zona morta de movimento',g.deadzone,.05,.45,.01)+
      this.slider('controls.gamepad.lookDeadzone','Zona morta da câmera',g.lookDeadzone,.05,.45,.01)+
      this.slider('controls.gamepad.responseCurve','Curva de resposta',g.responseCurve,1,2.5,.1,'×')+
      this.check('controls.gamepad.invertY','Inverter eixo vertical',g.invertY))+
    this.card('Analógicos e gatilhos','Mova um analógico ao capturar um eixo.',
      look('lookX','Olhar na horizontal')+look('lookY','Olhar na vertical')+
      this.slider('controls.gamepad.triggerThreshold','Pressão para ativar um botão',g.triggerThreshold,.1,.9,.05)+
      '<p class="settings-note">Para remapear, solte os botões e então pressione o desejado. Eixos também podem executar ações.</p>')+
    this.card('Menus e mochila',`Confirme com ${padLabel(g.bindings.uiConfirm,family)} e volte com ${padLabel(g.bindings.uiBack,family)}.`,
      '<p class="settings-note">Use o direcional ou analógico de movimento para navegar. As atribuições de menus são independentes das ações no mundo. Dividir e transferir funcionam no slot em foco.</p>')+
    ACTION_GROUPS.map(group=>this.card(group.label,group.id==='navigation'?'O controle navega por todas as telas.':'Clique e pressione o botão ou mova o eixo desejado.',this.bindings('gamepad',group.id))).join('');
  }
  private touch():string {
    const t=this.draft.controls.touch;
    return this.card('Jogar com os dedos','Movimento à esquerda e olhar arrastando o cenário.',
      this.select('controls.touch.mode','Exibir controles de toque',t.mode,[['auto','Automático'],['on','Sempre'],['off','Desativado']])+
      this.slider('controls.touch.sensitivity','Sensibilidade ao olhar',t.sensitivity,.2,3,.1,'×')+
      this.check('controls.touch.autoSprint','Correr com o analógico no máximo',t.autoSprint))+
    this.card('HUD de toque','Adapte a posição e a presença dos botões.',
      '<button type="button" data-action="edit-touch-layout" class="button-secondary">Personalizar HUD ↗</button><p class="settings-note">Fundo preto, arraste livre, tamanho e opacidade por controle. Inclui analógico e hotbar.</p>'+
      this.slider('controls.touch.buttonScale','Tamanho dos controles',t.buttonScale,.75,1.4,.05,'×')+
      this.slider('controls.touch.opacity','Opacidade dos controles',t.opacity,.25,1,.05)+
      this.check('controls.touch.leftHanded','Inverter os lados do HUD',t.leftHanded)+
      this.select('controls.touch.joystick','Analógico de movimento',t.joystick,[['fixed','Posição fixa'],['floating','Surge onde você toca']]))+
    this.card('Botões de ação','Escolha o que cada botão executa.',
      TOUCH_BUTTONS.filter(b=>!['inventory','drop','pause','fullscreen','chat','offhand'].includes(b.id)).map(b=>this.touchBinding(b.id,b.label)).join(''))+
    this.card('Atalhos e mochila','Tudo pode ser usado sem teclado.',
      TOUCH_BUTTONS.filter(b=>['inventory','drop','pause','fullscreen','chat','offhand'].includes(b.id)).map(b=>this.touchBinding(b.id,b.label)).join('')+
      '<p class="settings-note">Segure Minerar, Construir ou Pular. Correr alterna ligado/desligado. Na mochila, escolha Mover, Dividir ou Transferir e toque nos slots.</p>');
  }
  private touchBinding(id:TouchButton,label:string):string {
    const actions=CONTROL_ACTIONS.filter(a=>!a.id.startsWith('ui'));
    return this.select(`controls.touch.buttons.${id}`,label,this.draft.controls.touch.buttons[id],actions.map(a=>[a.id,a.label]));
  }
  private interface():string {
    const s=this.draft;
    return this.card('HUD','Informações claras com o cenário livre.',
      this.slider('hudScale','Tamanho da barra de itens',s.hudScale,.8,1.25,.05,'×')+
      this.check('crosshair','Exibir mira',s.crosshair)+this.check('showCoordinates','Mostrar coordenadas',s.showCoordinates,'Exibe X, Y e Z no canto superior esquerdo.')+this.check('showHints','Exibir dicas iniciais',s.showHints))+
      this.card('Perspectiva','F5 alterna primeira pessoa, terceira pessoa e frontal.',
        this.select('cameraMode','Câmera inicial',s.cameraMode,[['first','Primeira pessoa'],['third','Terceira pessoa'],['front','Frontal']])+
        this.slider('cameraDistance','Distância da câmera externa',s.cameraDistance,2,6,.25,' blocos')+
        '<p class="settings-note">F1 esconde a HUD sem pausar. As duas ações podem ser remapeadas.</p>')+
      this.card('Conforto','Reduza movimentos sem alterar a física.',
        this.check('headBob','Balanço da câmera ao andar',s.headBob)+
        this.check('reducedMotion','Reduzir animações',s.reducedMotion,'Desativa o vento e o balanço da câmera.'))+
      this.card('Troca de dispositivo','Use teclado, toque e controle na mesma sessão.',
        '<p class="settings-note">O HUD acompanha o último dispositivo usado. O jogo pausa ao perder o foco ou desconectar o controle ativo.</p>')+
      this.card('Seu progresso','Ajustes e mundos são armazenados localmente.',
        '<p class="settings-note">As configurações sobrevivem ao recarregar a página. Aplicar não altera o inventário, a seed ou as construções.</p>');
  }
  handleClick(target:HTMLElement):boolean {
    if(this.editor)return true;
    const tab=target.closest<HTMLElement>('[data-settings-tab]');
    if(tab){this.tab=tab.dataset.settingsTab as Tab;this.page='detail';this.message='';this.render();return true;}
    const waterPreset=target.closest<HTMLElement>('[data-water-preset]');
    if(waterPreset){
      const key=waterPreset.dataset.waterPreset as Exclude<WaterPreset,'custom'>;
      if(WATER_PRESETS[key]){
        this.draft.water=normalizeWaterSettings({...WATER_PRESETS[key],sunEl:this.draft.water.sunEl,tScale:this.draft.water.tScale,deepColor:this.draft.water.deepColor});
        this.syncWaterInputsInPlace();
        this.message=`Preset "${key}" aplicado. Clique em Concluído para salvar.`;
        const fb=this.root.querySelector<HTMLElement>('.settings-feedback span');
        if(fb&&!this.captureLabel)fb.textContent=this.message;
      }
      return true;
    }
    const waterCam=target.closest<HTMLElement>('[data-water-cam]');
    if(waterCam&&this.waterPreview){
      const mode=waterCam.dataset.waterCam!;
      if(mode==='auto'){
        const on=this.waterPreview.toggleAutoRotate();
        waterCam.classList.toggle('active',on);
      }else if(mode==='wireframe'){
        const on=this.waterPreview.toggleWireframe();
        waterCam.classList.toggle('active',on);
      }else{
        this.waterPreview.setCameraPreset(mode as PreviewCameraPreset);
        const autoBtn=this.root.querySelector<HTMLElement>('[data-water-cam="auto"]');
        autoBtn?.classList.remove('active');
      }
      return true;
    }
    const toggle=target.closest<HTMLElement>('[data-toggle-option]');
    if(toggle){const path=toggle.dataset.toggleOption!,current=this.option(path);this.setOption(path,!current);this.message='Opção alterada. Aplique para salvar.';this.render();return true;}
    const cycle=target.closest<HTMLElement>('[data-cycle-option]');
    if(cycle){const path=cycle.dataset.cycleOption!,values=JSON.parse(decodeURIComponent(cycle.dataset.cycleValues!)) as (string|number)[],current=this.option(path),index=values.findIndex(value=>String(value)===String(current));this.setOption(path,values[(index+1+values.length)%values.length]);this.message='Opção alterada. Aplique para salvar.';this.render();return true;}
    const binding=target.closest<HTMLElement>('[data-bind-device]');
    if(binding){this.captureBinding(binding.dataset.bindDevice as 'keyboard'|'gamepad',binding.dataset.bindAction as ControlAction,Number(binding.dataset.bindSlot??0));return true;}
    const clear=target.closest<HTMLElement>('[data-clear-binding]');
    if(clear){
      const action=clear.dataset.clearBinding as ControlAction;
      if(clear.dataset.clearDevice==='keyboard')this.draft.controls.keyboard[action]=[];else this.draft.controls.gamepad.bindings[action]=null;
      this.message=`${ACTION_BY_ID.get(action)!.label}: atribuição removida.`;this.render();return true;
    }
    const axis=target.closest<HTMLElement>('[data-look-axis]');
    if(axis){this.captureAxis(axis.dataset.lookAxis as 'lookX'|'lookY');return true;}
    const action=target.closest<HTMLElement>('[data-action]')?.dataset.action;
    if(action==='restore-texture'){void this.restoreSelectedTexture();return true;}
    if(action==='restore-player-skin'){void this.restoreSelectedPlayerSkin();return true;}
    if(action==='copy-water-config'){
      this.exportedWaterJSON=exportWaterConfigJSON(this.draft.water);
      const area=this.root.querySelector<HTMLTextAreaElement>('#water-export-json');
      if(area){area.value=this.exportedWaterJSON;area.hidden=false;area.select();}
      try{void navigator?.clipboard?.writeText(this.exportedWaterJSON).catch(()=>{});}catch{/* ignore */}
      this.message='Configuração da água exportada em JSON.';
      const fb=this.root.querySelector<HTMLElement>('.settings-feedback span');
      if(fb&&!this.captureLabel)fb.textContent=this.message;
      return true;
    }
    if(action==='edit-touch-layout'){
      this.editor=new TouchLayoutEditor(this.root,this.draft.controls.touch,this.draft.hudScale,this.handlers.hotbarPreview(),layout=>{
        this.draft.controls.touch.layout=layout;this.editor?.dispose();this.editor=undefined;this.handlers.apply(normalizeSettings(this.draft));
      },()=>{this.editor?.dispose();this.editor=undefined;this.render();});return true;
    }
    if(action==='apply-settings'){this.handlers.apply(normalizeSettings(this.draft));return true;}
    if(action==='settings-home'){this.page='menu';this.message='';this.render();return true;}
    if(action==='reset-settings-tab'){this.reset();return true;}
    if(action==='capture-cancel'){this.handlers.cancelCapture();return true;}
    if(action==='capture-clear'){this.handlers.clearCapture();return true;}
    return false;
  }
  handleInput(target:HTMLInputElement|HTMLSelectElement):boolean {
    const path=target.dataset.option;if(!path)return false;
    const value=target instanceof HTMLInputElement&&target.type==='checkbox'?target.checked:
      target instanceof HTMLInputElement&&target.type==='range'?Number(target.value):path==='fpsLimit'?Number(target.value):target.value;
    this.setOption(path,value);
    if(path.startsWith('water.')){
      if(path!=='water.preset')this.draft.water.preset='custom';
      this.draft.water=normalizeWaterSettings(this.draft.water);
      const output=this.root.querySelector<HTMLOutputElement>(`[data-value-for="${path}"]`);
      if(output){
        const digits=target.dataset.digits;
        output.textContent=typeof value==='number'&&digits!==undefined?value.toFixed(Number(digits)):String(value);
      }
      for(const btn of this.root.querySelectorAll<HTMLElement>('[data-water-preset]'))btn.classList.remove('active');
      this.waterPreview?.sync(this.draft.water);
      this.handlers.previewWater?.(this.draft.water);
      return true;
    }
    const output=this.root.querySelector<HTMLOutputElement>(`[data-value-for="${path}"]`);if(output)output.textContent=String(value)+(target.dataset.suffix??'');
    return true;
  }
  setTextureTarget(key:string):boolean{
    if(!TEXTURE_TARGETS.some(target=>target.key===key))return false;
    this.textureTarget=key;if(this.active&&this.page==='detail'&&this.tab==='textures')this.render();return true;
  }
  async handleTextureFile(input:HTMLInputElement):Promise<void>{
    const file=input.files?.[0];if(!file||!this.active||this.tab!=='textures')return;
    try{
      if(!this.handlers.importTexture)throw new Error('Importação de PNG indisponível.');
      await this.handlers.importTexture(this.textureTarget,file);this.message='Textura PNG aplicada e salva neste dispositivo.';
    }catch(error){this.message=error instanceof Error?error.message:'Falha ao importar PNG.';}
    input.value='';this.render();
  }
  private async restoreSelectedTexture():Promise<void>{
    try{
      if(!this.handlers.restoreTexture)throw new Error('Restauração de textura indisponível.');
      await this.handlers.restoreTexture(this.textureTarget);this.message='Textura original restaurada.';
    }catch(error){this.message=error instanceof Error?error.message:'Falha ao restaurar a textura.';}
    if(this.active&&this.page==='detail'&&this.tab==='textures')this.render();
  }
  async handlePlayerSkinFile(input:HTMLInputElement):Promise<void>{
    const file=input.files?.[0];if(!file||!this.active||this.tab!=='skin')return;
    try{
      if(!this.handlers.importPlayerSkin)throw new Error('Importação de skin indisponível.');
      await this.handlers.importPlayerSkin(file);this.message='Skin aplicada ao Steve e salva neste dispositivo.';
    }catch(error){this.message=error instanceof Error?error.message:'Falha ao importar a skin.';}
    input.value='';this.render();
  }
  private async restoreSelectedPlayerSkin():Promise<void>{
    try{
      if(!this.handlers.restorePlayerSkin)throw new Error('Restauração de skin indisponível.');
      await this.handlers.restorePlayerSkin();this.message='Skin original do Steve restaurada.';
    }catch(error){this.message=error instanceof Error?error.message:'Falha ao restaurar a skin.';}
    if(this.active&&this.page==='detail'&&this.tab==='skin')this.render();
  }
  private option(path:string):unknown{let value:unknown=this.draft;for(const key of path.split('.'))value=(value as Record<string,unknown>)[key];return value;}
  private setOption(path:string,value:unknown):void{const parts=path.split('.');let object=this.draft as unknown as Record<string,unknown>;for(const key of parts.slice(0,-1))object=object[key] as Record<string,unknown>;object[parts.at(-1)!]=value;}
  private captureBinding(device:'keyboard'|'gamepad',action:ControlAction,slot:number):void {
    if(this.captureLabel)return;
    this.captureLabel=`${ACTION_BY_ID.get(action)!.label}: ${device==='keyboard'?'pressione uma tecla, botão do mouse ou scroll.':'solte os botões, depois pressione um botão ou mova um eixo.'}`;
    this.render();
    this.handlers.capture(device,false,result=>{
      if(!this.active)return;
      this.captureLabel='';let conflicts:string[]=[];
      if(result){if(device==='keyboard'&&('key'in result||'clear'in result))conflicts=assignKey(this.draft.controls,action,slot,'key'in result?result.key:null);
        if(device==='gamepad'&&('pad'in result||'clear'in result))conflicts=assignPad(this.draft.controls,action,'pad'in result?result.pad:null);}
      this.message=result?`Atribuição atualizada.${conflicts.length?' Removida de: '+conflicts.join(', ')+'.':''}`:'Captura cancelada.';
      this.render();
    });
  }
  private captureAxis(key:'lookX'|'lookY'):void {
    if(this.captureLabel)return;
    this.captureLabel=key==='lookX'?'Mova o analógico para a direita.':'Mova o analógico para baixo.';
    this.render();this.handlers.capture('gamepad',true,result=>{
      if(!this.active)return;this.captureLabel='';
      if(result&&'pad'in result&&result.pad.type==='axis'){
        const other=key==='lookX'?'lookY':'lookX',old={...this.draft.controls.gamepad[key]};
        if(this.draft.controls.gamepad[other].index===result.pad.index)this.draft.controls.gamepad[other]=old;
        this.draft.controls.gamepad[key]={index:result.pad.index,direction:result.pad.direction};
        this.message='Eixo da câmera atualizado.';
      }else this.message='Captura de eixo cancelada.';
      this.render();
    });
  }
  private reset():void {
    const d=normalizeSettings({}),controls=defaultControls();
    if(this.tab==='graphics')for(const key of ['renderDistance','fov','renderScale','quality','shadows','smoothLighting','particles','fpsLimit'] as const)(this.draft as unknown as Record<string,unknown>)[key]=d[key];
    if(this.tab==='textures'){void this.restoreSelectedTexture();return;}
    if(this.tab==='skin'){void this.restoreSelectedPlayerSkin();return;}
    if(this.tab==='water'){this.draft.water={...DEFAULT_WATER_SETTINGS};this.exportedWaterJSON='';this.handlers.previewWater?.(this.draft.water);}
    if(this.tab==='keyboard'){this.draft.controls.keyboard=controls.keyboard;this.draft.controls.invertMouseY=false;this.draft.sensitivity=1;}
    if(this.tab==='gamepad')this.draft.controls.gamepad=controls.gamepad;
    if(this.tab==='touch')this.draft.controls.touch=controls.touch;
    if(this.tab==='interface')for(const key of ['headBob','hudScale','crosshair','showCoordinates','showHints','reducedMotion'] as const)(this.draft as unknown as Record<string,unknown>)[key]=d[key];
    if(this.tab==='audio')for(const key of ['volume','musicVolume','ambientVolume','weatherVolume','blocksVolume','playerVolume','uiVolume'] as const)(this.draft as unknown as Record<string,unknown>)[key]=d[key];
    this.message='Padrão desta aba restaurado. Aplique para salvar.';this.render();
  }
  cycleTab(direction:number):void {
    if(this.editor)return;
    if(this.captureLabel)return;
    const i=TABS.findIndex(t=>t.id===this.tab);this.tab=TABS[(i+direction+TABS.length)%TABS.length].id;this.message='';this.render();
    this.root.querySelector<HTMLElement>('[data-settings-tab].active')?.focus();
  }
  backToMenu():boolean{if(this.editor||this.page==='menu')return false;this.page='menu';this.captureLabel='';this.handlers.cancelCapture();this.render();return true;}
  cancelLayoutEditor():boolean{if(!this.editor)return false;this.editor.cancel();return true;}
}
